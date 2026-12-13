import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { zstdCompressSync } from 'node:zlib'
import { start } from '../server/index.mjs'
import { parseLines } from '../server/parser.mjs'
import { activityRows } from '../server/activity.mjs'
import { filterActivity, initial } from '../src/filters.ts'

const base = Date.UTC(2026, 5, 12)
const line = (second, type, payload) =>
  JSON.stringify({ timestamp: base + second * 1000, type, payload }) + '\n'
const event = (at, type, values) => line(at, 'event_msg', { type, ...values })
const item = (at, type, id, values) => event(at, 'item_completed', { item: { type, id, ...values } })
const usage = (input_tokens, output_tokens) => ({
  input_tokens,
  output_tokens,
  total_tokens: input_tokens + output_tokens,
  cached_input_tokens: 40,
  reasoning_output_tokens: 5,
})
const header = (id, cwd = 'studio/store') =>
  line(0, 'session_meta', { id, cwd }) + event(1, 'task_started', { turn_id: 'inspect' })
const firstBill = line(2, 'token_usage_record', {
  turn_id: 'inspect',
  response_id: 'alpha',
  usage: usage(100, 20),
})
const nextTurn =
  event(50, 'task_complete', { turn_id: 'inspect' }) + event(51, 'task_started', { turn_id: 'verify' })

test('a modern billed turn counts towards a later legacy thread total', async () => {
  const source =
    header('hybrid') +
    firstBill +
    firstBill +
    nextTurn +
    event(52, 'token_count', { info: { total_token_usage: usage(110, 22) } })
  const session = await parseLines(source.split('\n'))
  const [b, a] = activityRows(session)
  assert.deepEqual([a.tokens, b.tokens], [120, 12])
  assert.deepEqual(b.usage, { input: 10, output: 2, cached: 0, reasoning: 0 })
})

test('activity reads all 600 sessions, resolves archive/live pairs, isolates project aliases and refreshes on SSE', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'runlens-accept-'))
  let app, reader
  try {
    const root = join(dir, 'sessions')
    await mkdir(root)
    const path = (i) => join(root, i + '.jsonl')
    for (let i = 0; i < 600; i += 25) {
      await Promise.all(
        Array.from({ length: 25 }, (_, j) => {
          const n = i + j
          const data =
            header('run-' + n, n === 599 ? 'another/store' : 'studio/store') +
            event(2, 'user_message', { message: 'Check ' + n }) +
            (n === 0 ? firstBill : '') +
            (n === 599
              ? item(6, 'FileChange', 'other', { changes: [{ path: 'cart.ts', diff: '+omitted' }] })
              : '') +
            event(n === 0 ? 6 : 10, 'task_complete', { turn_id: 'inspect' })
          return writeFile(path(n), data)
        }),
      )
    }
    // The archive is the older version of the same session.
    await writeFile(
      path(0) + '.zst',
      zstdCompressSync(Buffer.from(header('run-0') + event(2, 'user_message', { message: 'old-archive' }))),
    )
    app = await start({ root, port: 0, cache: join(dir, 'cache') })
    const read = async (route) => {
      const response = await fetch(app.url + route)
      assert.equal(response.status, 200)
      return response.json()
    }
    let list
    const until = Date.now() + 15000
    do {
      await wait(60)
      list = await read('/api/sessions?limit=500')
    } while (list.indexed !== 601 && Date.now() < until)
    assert.equal(list.indexed, 601)
    assert.equal(list.total, 600)
    assert.equal(list.sessions.length, 500)
    assert.ok(!list.sessions.some((s) => s.id === 'run-0'))
    const before = (await read('/api/activity')).rows
    assert.equal(before.length, 600)
    const a = before.find((r) => r.sessionId === 'run-0')
    const b = before.find((r) => r.sessionId === 'run-599')
    assert.equal(a.prompt, 'Check 0')
    assert.equal(a.project, b.project)
    assert.notEqual(a.projectId, b.projectId)
    assert.equal(a.tokens, 120)
    assert.deepEqual(a.usage, { input: 100, output: 20, cached: 40, reasoning: 5 })
    assert.equal(b.tokens, undefined)
    const stream = await fetch(app.url + '/api/events', { signal: AbortSignal.timeout(5000) })
    reader = stream.body.getReader()
    const duplicate = item(60, 'CommandExecution', 'fail', {
      command: 'unit-check',
      exit_code: 1,
      duration_ms: 72,
      output: 'omitted',
    })
    const changes = [
      { path: 'cart.ts', diff: '+omitted' },
      { path: 'cart.ts', diff: '-omitted' },
    ]
    await appendFile(
      path(0),
      [
        event(51, 'task_started', { turn_id: 'verify' }),
        duplicate,
        duplicate,
        item(61, 'FileChange', 'no', { status: 'failed', changes }),
        item(62, 'FileChange', 'fix', { changes }),
        item(63, 'CommandExecution', 'pass', { command: 'unit-check', exit_code: 0, duration_ms: 48 }),
        item(64, 'McpToolCall', 'fallback', {
          server: 'library',
          tool: 'read',
          arguments: { internal: 'omitted' },
          result: { isError: true },
        }),
        event(66, 'task_complete', { turn_id: 'verify' }),
      ].join(''),
    )
    let rows
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const { done, value } = await reader.read()
      assert.equal(done, false)
      buffer += decoder.decode(value, { stream: true })
      if (!buffer.includes('data: update')) continue
      buffer = ''
      rows = (await read('/api/activity')).rows
      if (rows.length === 601) break
    }
    assert.doesNotMatch(JSON.stringify(rows), /omitted|studio\/store|another\/store|old-archive/)
    assert.equal(rows.filter((r) => r.sessionId === 'run-0').length, 2)
    const [row] = filterActivity(rows, { ...initial, project: a.projectId, condition: 'changes' }, base)
    assert.equal(row.sessionId, 'run-0')
    assert.equal(row.turnId, 'verify')
    assert.deepEqual(row.files, [{ path: 'cart.ts', changes: 1, ids: ['fix'], last: 'fix' }])
    assert.equal(
      filterActivity(rows, { ...initial, project: a.projectId, condition: 'changes' }, base).length,
      1,
    )
    const command = row.tools.find((t) => t.category === 'command')
    assert.equal(command.count, 2)
    assert.equal(command.errors, 1)
    assert.equal(command.success, 1)
    assert.equal(command.retries, 1)
    assert.equal(command.duration, 120)
    assert.equal(command.retry, 'pass')
    assert.equal(command.failed, 'fail')
    assert.equal(row.tools.find((t) => t.category === 'mcp').errors, 1)
    const details = await read('/api/session/' + row.sessionId)
    const steps = details.turns.find((t) => t.id === row.turnId).steps
    assert.equal(steps.find((s) => s.id === command.retry).retryOf, command.failed)
    assert.equal(steps.find((s) => s.id === row.files[0].last).changes[0].diff, '+omitted')
  } finally {
    await reader?.cancel()
    await app?.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('later responses without another thread snapshot advance the next turn baseline', async () => {
  const source =
    header('partial') +
    line(2, 'token_usage_record', {
      turn_id: 'inspect',
      response_id: 'a',
      usage: usage(100, 20),
      thread_token_usage: usage(100, 20),
    }) +
    line(3, 'token_usage_record', {
      turn_id: 'inspect',
      response_id: 'b',
      usage: { ...usage(10, 2), cached_input_tokens: 0, reasoning_output_tokens: 0 },
    }) +
    nextTurn +
    event(52, 'token_count', { info: { total_token_usage: usage(120, 24) } })
  const session = await parseLines(source.split('\n'))
  assert.deepEqual(
    session.turns.map((t) => t.tokens),
    [132, 12],
  )
  assert.deepEqual(session.turns[1].usage, { input: 10, output: 2, cached: 0, reasoning: 0 })
})
