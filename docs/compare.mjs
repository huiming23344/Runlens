// Run from an isolated directory containing the three builds. See benchmark.md.
import { writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const load = createRequire(resolve('compare.cjs'))
const rows = []
function push(type, payload) {
  rows.push({ timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, rows.length)).toISOString(), type, payload })
}
function event(type, data) {
  push('event_msg', { type, turn_id: 't1', ...data })
}
function item(type, id, data) {
  event('item_completed', { item: { type, id, status: 'completed', ...data } })
}
const id = '00000000-0000-4000-8000-000000000001'
const source = process.argv.includes('--child')
  ? { subagent: { thread_spawn: { parent_thread_id: '00000000-0000-4000-8000-000000000002', depth: 1 } } }
  : 'cli'
push('session_meta', { id, cwd: 'orchard', model: 'synthetic', source })
event('task_started')
event('user_message', { message: 'Fix the pear counter' })
push('response_item', {
  type: 'message',
  role: 'user',
  content: [{ type: 'input_text', text: 'Fix the pear counter' }],
})
push('response_item', {
  type: 'function_call',
  name: 'exec_command',
  call_id: 'test1',
  arguments: '{"cmd":"npm test"}',
})
push('response_item', {
  type: 'function_call_output',
  call_id: 'test1',
  output: 'Process exited with code 1\nOutput:\nExpected 2',
})
push('response_item', {
  type: 'custom_tool_call',
  name: 'exec',
  call_id: 'wrapper',
  input: 'await tools.exec_command({cmd:"ls"}); await tools.web__run({search_query:[{q:"pear"}]})',
})
push('response_item', { type: 'custom_tool_call_output', call_id: 'wrapper', output: 'ok' })
function change(n) {
  return { 'pear.js': { type: 'update', unified_diff: '@@ -1 +1 @@\n-' + (n - 1) + '\n+' + n + '\n' } }
}
event('patch_apply_end', { call_id: 'p1', success: true, changes: change(1) })
item('FileChange', 'p1', { changes: change(1) })
item('FileChange', 'p2', { changes: change(2) })
item('CommandExecution', 'test2', { command: 'npm test', exit_code: 0, aggregated_output: 'passed' })
item('McpToolCall', 'docs', {
  server: 'books',
  tool: 'find',
  arguments: { q: 'pear' },
  result: { content: [] },
})
const usage = {
  input_tokens: 100,
  output_tokens: 20,
  cached_input_tokens: 40,
  reasoning_output_tokens: 5,
  total_tokens: 120,
}
event('token_count', { info: { last_token_usage: usage, total_token_usage: usage } })
event('agent_message', { message: 'Tests passed.' })
push('response_item', {
  type: 'message',
  role: 'assistant',
  content: [{ type: 'output_text', text: 'Tests passed.' }],
})
event('task_complete', { last_agent_message: 'Tests passed.' })

const file = 'rollout-2026-01-01T00-00-' + (source === 'cli' ? '01' : '02') + '-' + id + '.jsonl'
await writeFile(file, rows.map((row) => JSON.stringify(row)).join('\n') + '\n', { flag: 'wx' })
if (process.argv.includes('--fixture-only')) process.exit(0)
const { parseCodexSession } = load('./trail.cjs')
const { readCodexFileChangeEvent, CodexFileChangeEventDeduper } = load('./changes.cjs')
const { parseCodexLineToEvent } = load('./session-observer/shared/observer-core.js')
const deduper = new CodexFileChangeEventDeduper()
const changes = rows.map((row) => readCodexFileChangeEvent(row)).filter(Boolean)
const context = { sourceFile: file }
const observer = rows.map((row) => parseCodexLineToEvent(row, context))
const results = {
  trail: await parseCodexSession(file, 'orchard'),
  viewerAgent: load('./agent.cjs').extractCodexAgentMetadata(source),
  viewer: await load('./viewer.cjs').buildChatSessionModel(file, {
    includeDetails: true,
    turnTimelineMode: 'basic',
  }),
  history: changes.filter((event) => !deduper.shouldSuppress(event)),
  observer,
}
if (process.argv[2] && !process.argv[2].startsWith('--')) {
  const { parseSession } = await import(pathToFileURL(resolve(process.argv[2])))
  results.runlens = await parseSession(file)
}
console.log(JSON.stringify(results, null, 2))
if (results.runlens) {
  const { turns, parentId } = results.runlens
  assert.equal(turns.length, 1)
  const [{ tokens, steps }] = turns
  assert.equal(tokens, 120)
  assert.equal(steps.length, 7)
  assert.deepEqual(
    steps.flatMap((s) => s.changes ?? []).map((c) => c.diff),
    [change(1)['pear.js'].unified_diff, change(2)['pear.js'].unified_diff],
  )
  assert.equal(steps.find((s) => s.id === 'test1')?.status, 'error')
  assert.equal(steps.find((s) => s.id === 'test2')?.retryOf, 'test1')
  assert.equal(steps.filter((s) => s.category === 'mcp').length, 1)
  assert.deepEqual(
    steps.filter((s) => s.inferred && s.group === 'wrapper').map((s) => s.category),
    ['command', 'web'],
  )
  if (source !== 'cli') assert.equal(parentId, source.subagent.thread_spawn.parent_thread_id)
}
