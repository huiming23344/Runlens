import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { start } from '../server/index.mjs'
import { summarize, summaryResponse } from '../server/summary.mjs'

const blank = {
  sessions: 0,
  turns: 0,
  childTurns: 0,
  tokenTurns: 0,
  tokens: null,
  calls: 0,
  errors: 0,
  retries: 0,
  inferred: 0,
  mcp: 0,
  web: 0,
  changes: 0,
}

test('summary enforces source and window, allows no additional metadata or user-controlled fields', async (t) => {
  const app = await start({ demo: true, port: 0 })
  t.after(() => app.close())
  const request = (params, opts) => fetch(app.url + '/api/summary?' + params, opts)
  const ok = await request('source=demo&days=all')
  assert.equal(ok.status, 200)
  assert.equal(ok.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await ok.json(), {
    source: 'demo',
    days: 'all',
    undated: 0,
    previous: null,
    current: {
      sessions: 23,
      turns: 24,
      childTurns: 6,
      tokenTurns: 22,
      tokens: 67906,
      calls: 33,
      errors: 2,
      retries: 1,
      inferred: 0,
      mcp: 2,
      web: 1,
      changes: 5,
    },
  })
  for (const query of [
    '',
    'days=7',
    'source=demo',
    'source=invalid&days=all',
    'source=demo&days=07',
    'source=demo&days=7&days=1',
    'source=demo&days=1&q=private',
  ]) {
    const res = await request(query)
    assert.equal(res.status, 400)
    assert.equal(await res.text(), '{}')
  }
  assert.equal((await request('source=local&days=7')).status, 409)
  assert.equal(
    (await request('source=demo&days=7', { headers: { Origin: 'https://other.invalid' } })).status,
    403,
  )
  assert.equal((await request('source=demo&days=7', { method: 'POST' })).status, 405)
})
const row = (start, tokens, sessionId = 'sensitive-id') => ({
  start,
  tokens,
  sessionId,
  files: [],
  tools: [],
})
test('calendar windows separate today, preceding period, future, and undated rows', () => {
  const now = new Date(2026, 2, 10, 13)
  const day = (offset) => new Date(2026, 2, 10 + offset).getTime()
  for (const n of [1, 7, 30]) {
    const rows = [
      row(0, 9),
      row(undefined),
      row(Number.MAX_SAFE_INTEGER, 15),
      row(day(1), 88),
      row(day(1) - 1),
      row(day(1 - n), 0),
      row(day(1 - n) - 1, 100),
      row(day(1 - 2 * n), 1, 'another'),
      row(day(1 - 2 * n) - 1, 12),
    ]
    const window = summarize(rows, String(n), now)
    assert.deepEqual(window, {
      undated: 3,
      current: { ...blank, sessions: 1, turns: 2, tokenTurns: 1, tokens: 0 },
      previous: { ...blank, sessions: 2, turns: 2, tokenTurns: 2, tokens: 101 },
    })
    assert.deepEqual(summarize(rows, 'all', now), {
      undated: 3,
      current: { ...blank, sessions: 2, turns: 9, tokens: 225, tokenTurns: 7 },
      previous: null,
    })
  }
  assert.deepEqual(summarize([row(day(0))], '1', now), {
    undated: 0,
    current: { ...blank, sessions: 1, turns: 1 },
    previous: blank,
  })
})
test('incomplete scans, corrupt activity and overflowing sums fail closed', () => {
  const params = new URLSearchParams('source=local&days=all')
  const receive = (status, body) => ({ status, body })
  const expected = { status: 503, body: '{}' }
  assert.deepEqual(
    summaryResponse(params, false, false, () => null, receive),
    expected,
  )
  assert.deepEqual(
    summaryResponse(params, false, true, () => '{', receive),
    expected,
  )
  const rows = [row(0, Number.MAX_SAFE_INTEGER), row(1, 1)]
  assert.deepEqual(
    summaryResponse(params, false, true, () => JSON.stringify({ rows }), receive),
    expected,
  )
})

test('reader hides log text and identifiers, accepts partial tails, rejects missing roots and unreadable archives', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'runlens-summary-'))
  const root = join(dir, 'sessions')
  const app = await start({ port: 0, root, cache: join(dir, 'cache') })
  t.after(async () => {
    await app.close()
    await rm(dir, { recursive: true, force: true })
  })
  const request = () => fetch(app.url + '/api/summary?source=local&days=all')
  async function until(status) {
    const start = Date.now()
    while (Date.now() - start < 5500) {
      const response = await request()
      const data = await response.json()
      if (response.status === status && (status !== 200 || data.current.turns > 0)) return data
      await wait(100)
    }
    throw Error('Unexpected summary availability')
  }
  assert.deepEqual(await until(503), {})
  await mkdir(root)
  const rows = [
    { type: 'session_meta', payload: { id: 'sensitive', cwd: 'confidential' } },
    { type: 'event_msg', payload: { type: 'user_message', message: 'secret prompt' } },
    {
      type: 'event_msg',
      payload: {
        type: 'item_completed',
        item: { id: 'private', type: 'McpToolCall', server: 'private', tool: 'secret', status: 'completed' },
      },
    },
  ]
  await writeFile(join(root, 'demo.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n{')
  const response = await until(200)
  assert.deepEqual(response, {
    source: 'local',
    days: 'all',
    undated: 1,
    current: { ...blank, sessions: 1, turns: 1, calls: 1, mcp: 1 },
    previous: null,
  })
  await writeFile(join(root, 'bad.jsonl.zst'), 'not an archive')
  assert.deepEqual(await until(503), {})
})
