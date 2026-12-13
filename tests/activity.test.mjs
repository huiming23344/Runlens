import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appendFile, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { activityRows } from '../server/activity.mjs'
import { database, scanner, save } from '../server/indexer.mjs'
import { createParser } from '../server/parser.mjs'
import { start } from '../server/index.mjs'

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'runlens-activity-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'sessions')
  await mkdir(root)
  return { root, cache: join(dir, 'cache'), port: 0 }
}

const line = (type, payload, s) =>
  JSON.stringify({ type, payload, timestamp: 1760000000000 + s * 1000 }) + '\n'
const fixture = (id, text = 'demo') =>
  line('session_meta', { id, cwd: 'fixture' }, 1) +
  line('event_msg', { type: 'task_started', turn_id: 'T1' }, 2) +
  line('event_msg', { type: 'user_message', message: text }, 3) +
  line('event_msg', { type: 'task_complete', turn_id: 'T1' }, 4)

test('turn statistics separate inferred, failed, unknown and successful operations without leaking details', () => {
  const edit = {
    category: 'file',
    name: 'patch',
    start: 10,
    end: 30,
    input: 'SECRET INPUT',
    output: 'SECRET OUTPUT',
    changes: [{ path: 'a.ts', diff: 'SECRET DIFF' }, { path: 'a.ts' }],
  }
  const session = {
    id: 'child',
    parentId: 'parent',
    project: 'store',
    projectId: 'example',
    updated: 222,
    title: 'Example',
    turns: [
      { id: 'fix', steps: [] },
      {
        id: 'fix',
        status: 'success',
        prompt: '提问'.repeat(1000),
        answer: 'SECRET ANSWER',
        start: 10,
        end: 111,
        model: 'fixture',
        usage: { input: 100, cached: 20, output: 14, reasoning: 5 },
        tokens: 114,
        steps: [
          { ...edit, id: 'approx', inferred: true, status: 'success', retryOf: 'a' },
          { ...edit, id: 'failure', status: 'error' },
          { ...edit, id: 'retry', status: 'success', retryOf: 'failure', start: 31, end: 41 },
          { ...edit, id: 'done', status: 'success', start: 53, end: 66 },
          { ...edit, id: 'message', category: 'message', status: 'success' },
          { ...edit, id: 'mcp', category: 'mcp', status: 'unknown', end: undefined },
        ],
      },
      { id: 'next', steps: [], start: 112, status: 'running' },
    ],
  }
  const rows = activityRows(session)
  assert.equal(rows.length, 2)
  assert.equal(rows[0].tokens, undefined)
  assert.equal(rows[0].usage, undefined)
  const row = rows[1]
  assert.equal(row.sessionId, 'child')
  assert.equal(row.parentId, 'parent')
  assert.equal(row.projectId, 'example')
  assert.equal(row.updated, 222)
  assert.ok(row.prompt.length <= 120)
  assert.deepEqual(row.usage, session.turns[1].usage)
  assert.equal(row.tokens, 114)
  assert.deepEqual(row.files, [{ path: 'a.ts', changes: 2, last: 'done', ids: ['retry', 'done'] }])
  assert.equal(row.tools.length, 2)
  assert.deepEqual(row.tools[0], {
    category: 'file',
    name: 'patch',
    count: 3,
    success: 2,
    errors: 1,
    inferred: 1,
    retries: 1,
    duration: 43,
    measured: 3,
    first: 'failure',
    failed: 'failure',
    retry: 'retry',
  })
  assert.equal(row.tools[1].count, 1)
  assert.equal(row.tools[1].measured, 0)
  assert.equal(row.tools[1].success, 0)
  assert.doesNotMatch(JSON.stringify(rows), /SECRET/)
})

test('backfills an older SQLite cache and removes summaries when files disappear', async (t) => {
  const { root, cache } = await workspace(t)
  const file = join(root, 'legacy.jsonl')
  await writeFile(file, fixture('legacy'))
  const old = database(cache)
  await scanner(old, root, createParser, () => {})()
  old.exec('DROP TABLE activity')
  old.close()
  const db = database(cache)
  try {
    const scan = scanner(db, root, createParser, () => {})
    await scan()
    const current = () => db.prepare('SELECT turns FROM activity').all()
    assert.equal(JSON.parse(current()[0].turns)[0].sessionId, 'legacy')
    await rm(file)
    await scan()
    assert.deepEqual(current(), [])
  } finally {
    db.close()
  }
})

test('activity includes all pages, uses latest version and invalidates compressed responses on append', async (t) => {
  const opts = await workspace(t)
  const file = join(opts.root, 'active.jsonl')
  await writeFile(file, fixture('active'))
  await writeFile(file + '.zst', zstdCompressSync(Buffer.from(fixture('active'))))
  for (let i = 0; i < 501; i++) await writeFile(join(opts.root, 'f' + i + '.jsonl'), fixture('s' + i))
  const app = await start(opts)
  try {
    async function read(encoding = 'gzip') {
      const response = await fetch(app.url + '/api/activity', { headers: { 'Accept-Encoding': encoding } })
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('Content-Encoding'), encoding === 'gzip' ? 'gzip' : null)
      return (await response.json()).rows
    }
    async function waitFor(n) {
      const timeout = Date.now() + 5000
      do {
        const rows = await read()
        if (rows.length === n) return rows
        await new Promise((resolve) => setTimeout(resolve, 100))
      } while (Date.now() < timeout)
      assert.fail('Expected ' + n + ' indexed turns in 5 seconds')
    }
    const rows = await waitFor(502)
    assert.equal(new Set(rows.map((r) => r.sessionId)).size, 502)
    assert.deepEqual(await read('identity'), rows)
    assert.deepEqual(await read('gzip;q=0, identity'), rows)
    await appendFile(
      file,
      line('event_msg', { type: 'task_started', turn_id: 'T2' }, 5) +
        line('event_msg', { type: 'user_message', message: 'another task' }, 6),
    )
    const changed = await waitFor(503)
    assert.deepEqual(
      changed.filter((r) => r.sessionId === 'active').map((r) => r.turnId),
      ['T2', 'T1'],
    )
    assert.equal(changed[0].prompt, 'another task')
    assert.equal(
      (await fetch(app.url + '/api/activity', { headers: { Origin: 'https://foreign.invalid' } })).status,
      403,
    )
  } finally {
    await app.close()
  }
})

test('a parser revision changing identical source bytes invalidates the detail while leaving unrelated sessions stable', () => {
  const db = database(':memory:')
  const session = { id: 'id', title: 'fresh', project: 'demo', turns: [], updated: 1 }
  const store = (record) => {
    save(db, 'fixture', 'same stamp', record)
    return JSON.parse(db.prepare('SELECT summary FROM sessions').get().summary).revision
  }
  try {
    const first = store(session)
    assert.equal(store(session), first)
    assert.notEqual(store({ ...session, title: 'updated analysis' }), first)
  } finally {
    db.close()
  }
})
