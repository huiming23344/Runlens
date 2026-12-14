// Synthetic Claude Code transcripts only. No commands, server requests or user data.
// Run from the project root. See source-comparison.md for isolated peer builds.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { createClaudeParser } from '../server/conversations.mjs'

const [out, bundles, observerRoot] = process.argv.slice(2)
if (!out || Boolean(bundles) !== Boolean(observerRoot))
  throw Error('Usage: node docs/source-fixtures.mjs NEW_DIRECTORY [BUNDLES OBSERVER_ROOT]')
await mkdir(out)
const load = createRequire(import.meta.url)
const observer = observerRoot && load(resolve(observerRoot, 'shared/observer-core.js'))
const trail = bundles && load(resolve(bundles, 'claude.cjs'))

const project = 'orchard'
const fileName = 'pear.js'
const sessionId = '00000000-0000-4000-8000-000000000042'
const agents = ['reviewer', 'tester']
const model = 'fictional-model'
const round = (value) => (Number.isFinite(value) ? Number(value.toFixed(6)) : null)

function transcript(variant, agentId) {
  const rows = []
  let promptId = 'prompt-a'
  function append(type, fields) {
    const uuid = 'row-' + rows.length
    const timestamp = new Date(Date.UTC(2026, 0, 1, 0, 0, rows.length)).toISOString()
    rows.push({
      type,
      timestamp,
      sessionId,
      uuid,
      cwd: project,
      promptId,
      parentUuid: rows.at(-1)?.uuid ?? null,
      agentId,
      isSidechain: Boolean(agentId),
      ...fields,
    })
  }
  function user(text) {
    append('user', { message: { role: 'user', content: text } })
  }
  function assistant(id, content, isTool = false, partial = false) {
    const usage = {
      input_tokens: 60,
      cache_read_input_tokens: 30,
      cache_creation_input_tokens: 10,
      output_tokens: partial ? 8 : 20,
    }
    const withUsage = id !== 'summary' && !(variant === 'partial' && id === 'msg-check')
    const priced = variant === 'cost' || (variant === 'cost-partial' && id !== 'msg-check')
    append('assistant', {
      requestId: 'request-' + id,
      costUSD: priced && withUsage ? (partial ? 0.004 : 0.01) : undefined,
      message: {
        id,
        role: 'assistant',
        model,
        content,
        usage: withUsage ? usage : undefined,
        stop_reason: partial ? null : isTool ? 'tool_use' : 'end_turn',
      },
    })
  }
  function call(id, name, input, text, failed = false, extra = {}) {
    assistant('msg-' + id, [{ type: 'tool_use', id, name, input }], true)
    const result = { type: 'tool_result', tool_use_id: id, content: text, is_error: failed }
    append('user', {
      message: { role: 'user', content: [result] },
      sourceToolAssistantUUID: rows.at(-1).uuid,
      toolUseResult: { stdout: text, exitCode: failed ? 1 : 0, ...extra },
    })
  }
  if (variant === 'delegation') {
    if (agentId) {
      user('Inspect the counter as ' + agentId)
      assistant('final', [{ type: 'text', text: 'Checked by ' + agentId }])
    } else {
      user('Delegate two checks')
      for (const agent of agents) {
        call('ask-' + agent, 'Agent', { description: agent }, 'Checked by ' + agent, false, {
          agentId: agent,
          sessionId,
        })
      }
      assistant('final', [{ type: 'text', text: 'Both checks finished.' }])
    }
    return rows
  }
  user('Fix the pear counter')
  call('check', 'Bash', { command: 'npm test' }, 'Expected 2', true)
  for (const n of [1, 2]) {
    const args = { file_path: fileName, old_string: String(n - 1), new_string: String(n) }
    call('edit-' + n, 'Edit', args, 'Updated ' + fileName)
  }
  call('lookup', 'mcp__books__find', { query: 'pear' }, 'Two pears')
  call('recheck', 'Bash', { command: 'npm test' }, 'Passed')
  if (variant === 'snapshot' || variant === 'cost')
    assistant('final', [{ type: 'text', text: 'Tests' }], false, true)
  assistant('final', [{ type: 'text', text: 'Tests passed.' }])
  if (variant === 'duplicate' || variant === 'cost') rows.push(rows.at(-1))
  promptId = 'prompt-b'
  user('What changed?')
  assistant('summary', [{ type: 'text', text: 'The counter is now 2.' }])
  return rows
}

function verify(session, variant) {
  const { turns } = session
  const [first, second] = turns
  assert.equal(turns.length, 2)
  assert.equal(second.tokens, undefined)
  assert.equal(second.costUsd, undefined)
  if (variant !== 'partial') {
    assert.equal(first.tokens, 720)
    assert.equal(first.usage.input, 600)
    assert.equal(first.usage.output, 120)
    assert.equal(first.usage.cached, 180)
    assert.equal(first.usage.cacheWrite, 60)
  } else {
    assert.equal(first.tokens, undefined)
  }
  assert.equal(round(first.costUsd), variant === 'cost' ? 0.06 : variant === 'cost-partial' ? 0.05 : null)
  assert.equal(Boolean(first.costPartial), variant === 'cost-partial')
  assert.deepEqual(
    turns.map((t) => t.answer),
    ['Tests passed.', 'The counter is now 2.'],
  )
  const steps = first.steps.filter((s) => s.category !== 'message')
  assert.deepEqual(
    steps.map((s) => s.category),
    ['command', 'file', 'file', 'mcp', 'command'],
  )
  assert.deepEqual(
    steps.map((s) => s.status),
    ['error', 'success', 'success', 'success', 'success'],
  )
  assert.equal(steps[4].retryOf, steps[0].id)
  assert.ok(steps.every((s) => s.input && s.output))
  assert.match(steps[3].output, /Two pears/)
  const changes = steps.flatMap((s) => s.changes ?? [])
  assert.deepEqual(
    changes.map((c) => c.path),
    [fileName, fileName],
  )
  assert.match(changes[0].diff, /-0\n[+]1/)
  assert.match(changes[1].diff, /-1\n[+]2/)
  return {
    turns: turns.length,
    tokens: turns.map((t) => t.tokens ?? null),
    usage: first.usage,
    costUsd: round(first.costUsd),
    costPartial: Boolean(first.costPartial),
    calls: steps.length,
    errors: steps.filter((s) => s.status === 'error').length,
    retries: steps.filter((s) => s.retryOf).length,
    diffs: changes.map((c) => c.diff),
  }
}

async function inspectTrail(file) {
  const { session, messages, activities, errors } = await trail.parseClaudeSession(file, project)
  const calls = activities.filter((a) => a.type === 'tool_call')
  return {
    id: session.id,
    parentId: session.parentSessionId,
    prompts: session.metrics.userMessageCount,
    tokens: session.metrics.totalTokens,
    costUsd: round(session.sourceCostUsd),
    calls: calls.length,
    status: calls.map((a) => a.status),
    linked: calls.filter((a) => a.resultEvents?.length).length,
    results: messages.filter((m) => m.role === 'tool_result').length,
    malformed: errors.length,
  }
}

function observe(file, lines) {
  const ctx = { sourceFile: file }
  const events = lines
    .flatMap((line) => observer.parseClaudeCodeLineToEvent(JSON.parse(line), ctx))
    .filter(Boolean)
  function sum(get) {
    const values = events.map(get).filter(Number.isFinite)
    return values.length ? values.reduce((n, v) => n + v, 0) : null
  }
  const results = events.filter((e) => e.callType === 'Tool_Result')
  const calls = events.filter((e) => e.callType === 'Tool_Call')
  const callIds = new Set(calls.map((e) => e.callId).filter(Boolean))
  return {
    id: events[0].sessionId,
    parentId: events[0].parentSessionId,
    prompts: events.filter((e) => ['User', 'Prompt'].includes(e.callType)).length,
    tokens: sum((e) => e.tokenUsage?.total),
    cache: sum((e) => e.tokenUsage?.cachedInput),
    costUsd: round(sum((e) => e.recordedCostUsd)),
    calls: calls.length,
    results: results.length,
    linkedIds: results.filter((e) => callIds.has(e.callId)).length,
    withErrorFlag: results.filter((e) => typeof e.isError === 'boolean').length,
    failureText: results.some((e) => e.content.includes('Expected 2')),
  }
}

async function sample(variant, agentId) {
  const root = join(out, variant, project)
  const dir = agentId ? join(root, sessionId, 'subagents') : root
  await mkdir(dir, { recursive: true })
  const file = join(dir, (agentId ? 'agent-' + agentId : sessionId) + '.jsonl')
  const lines = transcript(variant, agentId).map((row) => JSON.stringify(row))
  await writeFile(file, lines.join('\n') + '\n', { flag: 'wx' })
  const parser = createClaudeParser(file)
  for (const line of lines) parser.feed(line)
  const result = { session: parser.session, rows: lines.length }
  if (trail) result.trail = await inspectTrail(file)
  if (observer) result.observer = observe(file, lines)
  return result
}

for (const variant of ['base', 'duplicate', 'snapshot', 'partial', 'cost', 'cost-partial']) {
  const { session, rows, trail, observer } = await sample(variant)
  console.log(JSON.stringify({ variant, rows, runlens: verify(session, variant), trail, observer }))
}

const family = [await sample('delegation')]
for (const agent of agents) family.push(await sample('delegation', agent))
function relation([parent, ...children]) {
  return {
    distinctIds: new Set([parent, ...children].map((s) => s.id)).size,
    parentsLinked: children.filter((s) => s.parentId === parent.id).length,
    tokens: [parent, ...children].map((s) => (s.turns ? s.turns[0].tokens : s.tokens)),
  }
}
const runlens = relation(family.map((s) => s.session))
assert.deepEqual(runlens, { distinctIds: 3, parentsLinked: 2, tokens: [360, 120, 120] })
assert.deepEqual(
  family[0].session.turns[0].steps.map((s) => s.agentId),
  family.slice(1).map((s) => s.session.id),
)
console.log(
  JSON.stringify({
    variant: 'delegation',
    runlens,
    trail: trail && relation(family.map((s) => s.trail)),
    observer: observer && {
      ...relation(family.map((s) => s.observer)),
      cache: family.map((s) => s.observer.cache),
    },
  }),
)
