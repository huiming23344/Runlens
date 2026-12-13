import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFile, mkdtemp, mkdir, rm, symlink, writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { get } from 'node:http'
import { zstdCompressSync } from 'node:zlib'
import { database, scanner } from '../server/indexer.mjs'
import { start } from '../server/index.mjs'

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'runlens-test-'))
  const root = join(dir, 'sessions')
  await mkdir(root)
  t.after(() => rm(dir, { recursive: true, force: true }))
  return { root, cache: join(dir, 'cache'), file: join(root, 'test.jsonl'), port: 0 }
}

test('stream index reuses parsed records, skips symlinks, handles split UTF-8, truncation and deletion', async (t) => {
  const { file, root } = await workspace(t)
  const db = database(':memory:')
  t.after(() => db.close())
  const fed = []
  function createParser() {
    const session = { id: 'test', updated: 1, title: '', project: 'demo', turns: [] }
    return {
      session,
      feed(line) {
        fed.push(line)
        session.title += JSON.parse(line)
      },
    }
  }
  const scan = scanner(db, root, createParser, () => {})
  const rows = () =>
    db
      .prepare('SELECT summary FROM sessions')
      .all()
      .map((r) => JSON.parse(r.summary).title)
  const data = Buffer.from('"你好"\n')
  await writeFile(file, Buffer.concat([Buffer.from('"A"\n'), data.subarray(0, 3)]))
  await symlink(file, join(root, 'link.jsonl'))
  await scan()
  await scan()
  assert.deepEqual(fed, ['"A"'])
  await appendFile(file, data.subarray(3))
  await scan()
  assert.deepEqual(rows(), ['A你好'])
  assert.deepEqual(fed, ['"A"', '"你好"'])
  await writeFile(file, '"B"')
  await scan()
  assert.deepEqual(rows(), ['B'])
  await rm(file)
  await scan()
  assert.deepEqual(rows(), [])
  await writeFile(file + '.zst', zstdCompressSync(Buffer.from('"archive"\n"记录"')))
  await scan()
  assert.deepEqual(rows(), ['archive记录'])
})

test('isolated demo, literal search, pagination, host and origin validation', async (t) => {
  const options = await workspace(t)
  const app = await start({ ...options, demo: true })
  try {
    const request = (path, opts) => fetch(app.url + path, opts)
    const all = await (await request('/api/sessions?limit=1')).json()
    assert.equal(all.demo, true)
    assert.equal(all.sessions.length, 1)
    assert.equal((await (await request('/api/sessions?offset=' + all.total)).json()).sessions.length, 0)
    const first = all.sessions[0]
    const detail = await (await request('/api/session/' + encodeURIComponent(first.id))).json()
    assert.equal(detail.id, first.id)
    const q = new URLSearchParams({ project: first.project, q: detail.turns[0].prompt.slice(0, 8) })
    assert.ok((await (await request('/api/sessions?' + q)).json()).total)
    assert.equal((await (await request('/api/sessions?q=%25%25%25')).json()).total, 0)
    assert.equal(
      (await request('/api/sessions', { headers: { Origin: 'https://other.invalid' } })).status,
      403,
    )
    assert.equal(
      await new Promise((resolve, reject) => {
        get(app.url + '/api/sessions', { headers: { Host: 'external.invalid' } }, (r) => {
          r.resume()
          resolve(r.statusCode)
        }).on('error', reject)
      }),
      403,
    )
    assert.equal((await request('/api/sessions', { method: 'POST' })).status, 405)
    assert.equal((await request('/server/index.mjs')).status, 404)
    await assert.rejects(readFile(options.cache), { code: 'ENOENT' })
  } finally {
    await app.close()
  }
})

test('worker indexes read-only session, emits live SSE and refreshes prompt search within 5s', async (t) => {
  const options = await workspace(t)
  const line = (type, payload) =>
    JSON.stringify({ type, payload, timestamp: '2026-01-01T12:00:00.000Z' }) + '\n'
  const data =
    line('session_meta', { id: 'live', cwd: 'sample' }) +
    line('event_msg', { type: 'user_message', message: 'first' })
  await writeFile(options.file, data, { mode: 0o400 })
  await writeFile(options.file + '.zst', zstdCompressSync(Buffer.from(data)))
  const app = await start(options)
  const controller = new AbortController()
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])
    const events = await fetch(app.url + '/api/events', { signal })
    const reader = events.body.getReader()
    async function waitFor(q) {
      while (true) {
        const response = await fetch(app.url + '/api/sessions?q=' + q, { signal })
        if ((await response.json()).total) return
        assert.equal((await reader.read()).done, false)
      }
    }
    await waitFor('first')
    assert.equal(await readFile(options.file, 'utf8'), data)
    const { chmod } = await import('node:fs/promises')
    await chmod(options.file, 0o600)
    await appendFile(options.file, line('event_msg', { type: 'user_message', message: 'second' }))
    await waitFor('second')
    const list = await (await fetch(app.url + '/api/sessions')).json()
    assert.equal(list.indexed, 2)
    assert.equal(list.total, 1)
  } finally {
    controller.abort()
    await app.close()
  }
})
