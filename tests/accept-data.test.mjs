// Independent acceptance fixtures, written without any recorded session data.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { createParser, parseLines } from '../server/parser.mjs'
import { database, scanner } from '../server/indexer.mjs'

const log = (type, payload) => ({ type, payload })
const event = (type, data = {}) => log('event_msg', { type, ...data })
const response = (type, data) => log('response_item', { type, ...data })
const item = (type, id, data, extra) => event('item_completed', { item: { type, id, ...data }, ...extra })
const usage = (n) => event('token_count', { info: { total_token_usage: { total_tokens: n } } })
const records = (...rows) =>
  [
    log('session_meta', { id: 'synthetic', cwd: 'shop' }),
    event('task_started', { turn_id: 'A' }),
    event('user_message', { message: '测试 🧪' }),
    ...rows,
  ].map((r, i) => ({ timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(), ...r }))
const run = (...rows) => parseLines(records(...rows))
const call = (call_id, name, args) =>
  response('function_call', { call_id, name, arguments: JSON.stringify(args) })
const result = (call_id, output) => response('function_call_output', { call_id, output })

test('structured child reports supersede speculative exec operations, including delayed reports', async () => {
  const outer = response('custom_tool_call', {
    name: 'exec',
    call_id: 'pack',
    input: 'await tools.exec_command({"cmd":"ls"}); await tools.mcp__docs__search({"q":"sku"})',
  })
  const output = response('custom_tool_call_output', { call_id: 'pack', output: 'done' })
  const cmd = item('CommandExecution', 'cmd', { command: 'ls', exit_code: 0 }, { parent_call_id: 'pack' })
  const mcp = item(
    'McpToolCall',
    'query',
    { server: 'docs', tool: 'search', arguments: { q: 'sku' }, result: { text: 'ok' } },
    { parent_call_id: 'pack' },
  )
  for (const rows of [
    [outer, cmd, mcp, output],
    [outer, output, cmd, mcp],
  ]) {
    const { steps } = (await run(...rows)).turns[0]
    assert.deepEqual(
      steps.map((s) => s.id),
      ['cmd', 'query'],
    )
    assert.ok(steps.every((s) => s.group === 'pack' && !s.inferred))
  }
})

test('completed item with missing fields preserves original arguments and the recorded failure', async () => {
  const { steps } = (
    await run(
      call('cmd', 'exec_command', { cmd: 'npm test', workdir: 'store' }),
      result('cmd', 'Process exited with code 1\nOne assertion failed'),
      item('CommandExecution', 'cmd', { status: 'failed' }),
    )
  ).turns[0]
  assert.equal(steps.length, 1)
  assert.match(steps[0].input, /npm test/)
  assert.match(steps[0].output, /One assertion failed/)
  assert.equal(steps[0].status, 'error')
})

test('a late turn completion cannot complete a different task', async () => {
  const { turns } = await run(
    usage(120),
    usage(120),
    event('task_started', { turn_id: 'B' }),
    event('user_message', { message: '第二轮' }),
    event('task_complete', { turn_id: 'A', last_agent_message: '第一轮结束' }),
    usage(135),
  )
  assert.equal(turns.length, 2)
  assert.deepEqual(
    turns.map((t) => t.tokens),
    [120, 15],
  )
  assert.equal(turns[1].status, 'running')
  assert.ok(!turns[1].answer)
})

test('completion without start or duration does not invent a measured zero', async () => {
  const { steps } = (await run(item('CommandExecution', 'cmd', { command: 'ls', exit_code: 0 }))).turns[0]
  assert.equal(steps[0].end, undefined)
})

test('scanner is lossless across split records, no final newline, malformed input and duplicate file reports', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'runlens-accept-'))
  const file = join(root, 'sample.jsonl')
  const db = database(':memory:')
  t.after(async () => {
    db.close()
    await rm(root, { recursive: true, force: true })
  })
  const scan = scanner(db, root, createParser, (msg) => assert.ok(!msg.error))
  const read = () => JSON.parse(gunzipSync(db.prepare('SELECT detail FROM sessions').get().detail))
  const rows = records(
    ...['one', 'two'].flatMap((id, i) => {
      const entry = item('FileChange', id, {
        status: 'completed',
        changes: [{ path: 'src/sku.ts', kind: { type: 'update' }, diff: '@@\n-' + i + '\n+' + (i + 1) }],
      })
      return [entry, entry]
    }),
    event('task_complete', { turn_id: 'A' }),
  ).map((r) => JSON.stringify(r))
  rows.splice(3, 0, '{bad record')
  const data = Buffer.from(rows.join('\n'))
  const split = data.indexOf('🧪') + 2
  await writeFile(file, data.subarray(0, split))
  await scan()
  await appendFile(file, data.subarray(split))
  await scan()
  const session = read()
  assert.ok(session.warnings.length)
  assert.equal(session.turns[0].prompt, '测试 🧪')
  assert.equal(session.turns[0].tokens, undefined)
  assert.deepEqual(
    session.turns[0].steps.map((x) => x.changes[0].diff),
    ['@@\n-0\n+1', '@@\n-1\n+2'],
  )
  assert.deepEqual(await readFile(file), data)
  await appendFile(file, '\n' + JSON.stringify(event('task_started', { turn_id: 'B' })) + '\n')
  await scan()
  assert.deepEqual(
    read().turns.map((t) => t.id),
    ['A', 'B'],
  )
})

test('replacing the session header in place must not attach new records to a previous session', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'runlens-accept-'))
  const file = join(root, 'rewrite.jsonl')
  const db = database(':memory:')
  t.after(async () => {
    db.close()
    await rm(root, { recursive: true, force: true })
  })
  const scan = scanner(db, root, createParser, (msg) => assert.ok(!msg.error))
  const ids = () =>
    db
      .prepare('SELECT id FROM sessions')
      .all()
      .map((row) => row.id)
  const initial =
    records(event('agent_message', { message: 'x'.repeat(1000) }))
      .map((r) => JSON.stringify(r))
      .join('\n') + '\n'
  await writeFile(file, initial)
  await scan()
  assert.deepEqual(ids(), ['synthetic'])
  await writeFile(
    file,
    initial.replace('synthetic', 'recreated') +
      JSON.stringify(event('task_complete', { turn_id: 'A' })) +
      '\n',
  )
  await scan()
  assert.deepEqual(ids(), ['recreated'])
})

test('explicit success beats quoted error text in command output', async () => {
  const { steps } = (
    await run(
      call('report', 'exec_command', { cmd: 'cat failures.txt' }),
      result('report', 'Process exited with code 0\nOutput:\nError: a historical error\nfailed checks: 0'),
      call('again', 'exec_command', { cmd: 'cat failures.txt' }),
      result('again', 'Process exited with code 0\nOutput:\n'),
    )
  ).turns[0]
  assert.equal(steps[0].status, 'success')
  assert.equal(steps[1].retryOf, undefined)
})

test('a closed exec wrapper does not absorb subsequent independent operations', async () => {
  const { steps } = (
    await run(
      response('custom_tool_call', {
        name: 'exec',
        call_id: 'outer',
        input: 'await tools.exec_command({"cmd":"ls"})',
      }),
      item('CommandExecution', 'inner', { command: 'ls', exit_code: 0 }, { parent_call_id: 'outer' }),
      response('custom_tool_call_output', { call_id: 'outer', output: 'done' }),
      item('FileChange', 'independent', { changes: [{ path: 'page.ts', diff: '+ok' }] }),
    )
  ).turns[0]
  assert.equal(steps[0].group, 'outer')
  assert.equal(steps[1].group, undefined)
})

test('legacy command result metadata determines exit status', async () => {
  const { steps } = (
    await run(
      call('cmd', 'shell', { command: ['npm', 'test'] }),
      result(
        'cmd',
        JSON.stringify({ output: 'No matches', metadata: { exit_code: 1, duration_seconds: 1.2 } }),
      ),
    )
  ).turns[0]
  assert.equal(steps[0].status, 'error')
})
