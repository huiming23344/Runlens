import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appendFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { start } from '../server/index.mjs'

function search(app) {
  return async (q, params = {}) => {
    const r = await fetch(app.url + '/api/sessions?' + new URLSearchParams({ scope: 'body', q, ...params }))
    assert.equal(r.status, 200)
    return r.json()
  }
}

test('demo body search matches arguments, results and diffs without returning contents', async (t) => {
  const app = await start({ port: 0, demo: true })
  t.after(() => app.close())
  const query = search(app)
  for (const needle of ['rounding', '0.19999999999999998', 'math.round']) {
    assert.equal((await query(needle, { scope: '' })).total, 0)
    const data = await query(needle)
    assert.ok(data.sessions.some((s) => s.id === 'cart'))
    assert.ok(!JSON.stringify(data).toLowerCase().includes(needle))
  }
  assert.ok((await query('优惠券')).total)
  assert.equal((await query('MaTh.RoUnD', { project: 'Atlas' })).total, 0)
  assert.equal((await query('', { limit: '1' })).sessions.length, 1)
})

test('worker search updates on disk changes, respects page offsets and keeps raw text local', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'runlens-search-'))
  const root = join(dir, 'sessions')
  await mkdir(root)
  const row = (type, payload) => JSON.stringify({ type, payload, timestamp: 1760000000000 }) + '\n'
  const call = (id) =>
    row('response_item', { type: 'function_call', name: 'lookup', call_id: id, arguments: 'opaque argument' })
  const result = (id, output) => row('response_item', { type: 'function_call_output', call_id: id, output })
  for (const id of ['A', 'B']) {
    const data =
      row('session_meta', { id, cwd: 'shop' }) +
      row('event_msg', { type: 'user_message', message: 'demo' }) +
      call('a') +
      result('a', 'OnlyInOutput %_')
    await writeFile(join(root, id + '.jsonl'), data)
  }
  const app = await start({ root, cache: join(dir, 'cache'), port: 0 })
  t.after(async () => {
    await app.close()
    await rm(dir, { recursive: true, force: true })
  })
  const query = search(app)
  async function waitFor(q, n) {
    const until = Date.now() + 5000
    do {
      const matches = await query(q)
      if (matches.total === n) return matches
      await delay(120)
    } while (Date.now() < until)
    assert.fail('Expected ' + n + ' results')
  }
  await waitFor('onlyinoutput %_', 2)
  assert.equal((await query('onlyinoutput', { scope: 'summary' })).total, 0)
  const standard = await query('demo', { scope: 'summary', offset: '1', limit: '1', source: 'codex' })
  assert.equal(standard.total, 2)
  assert.deepEqual(
    standard.sessions.map((s) => s.id),
    ['B'],
  )
  assert.equal((await query('demo', { scope: 'summary', source: 'claude' })).total, 0)
  const [page, empty] = await Promise.all([query('opaque', { limit: '1', offset: '1' }), query('%%%')])
  assert.equal(page.total, 2)
  assert.equal(page.sessions.length, 1)
  assert.equal(page.sessions[0].id, 'B')
  assert.equal(empty.total, 0)
  await appendFile(join(root, 'A.jsonl'), call('b') + result('b', '同步完成'))
  const data = await waitFor('同步完成', 1)
  assert.equal(data.sessions[0].id, 'A')
  assert.ok(!JSON.stringify(data).includes('同步完成'))
})
