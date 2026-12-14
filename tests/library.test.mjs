import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { zstdCompressSync } from 'node:zlib'
import { setTimeout as delay } from 'node:timers/promises'
import { start } from '../server/index.mjs'

// Raw IDs intentionally collide across providers, including tool calls.
const id = 'beef0000-0000-4000-8000-000000000001'
const at = (n) => new Date(1700000000000 + n * 1000).toISOString()
const line = (row) => JSON.stringify(row) + '\n'
const codex = (n, type, payload) => line({ timestamp: at(n), type, payload })
const task = (n, message) => codex(n, 'event_msg', { type: 'user_message', message })
const claude = (n, type, content, extra = {}) =>
  line({
    sessionId: id,
    timestamp: at(n),
    uuid: 'item-' + n,
    type,
    message: { content },
    ...extra,
  })
const inventory = (dir) =>
  readdirSync(dir, { recursive: true })
    .sort()
    .flatMap((name) => {
      const file = join(dir, name),
        stat = statSync(file, { bigint: true })
      return stat.isFile()
        ? [[name, stat.mtimeNs, createHash('sha256').update(readFileSync(file)).digest('hex')]]
        : []
    })

test('Codex and Claude isolate matching IDs, child links, archives, live changes and damaged input', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'runlens-library-'))
  const inputs = join(folder, 'inputs'),
    root = join(inputs, 'codex'),
    projects = join(inputs, 'claude')
  const agents = join(projects, id, 'subagents')
  const primary = join(root, id + '.jsonl'),
    chat = join(projects, id + '.jsonl'),
    child = join(agents, 'agent-runner.jsonl')
  let app
  t.after(async () => {
    await app?.close()
    rmSync(folder, { recursive: true, force: true })
  })
  mkdirSync(root, { recursive: true })
  mkdirSync(agents, { recursive: true })
  const meta = codex(0, 'session_meta', { id, cwd: join(inputs, 'fictional-private') })
  writeFileSync(primary + '.zst', zstdCompressSync(Buffer.from(meta + task(1, 'archive-only'))))
  writeFileSync(
    primary,
    meta +
      task(2, 'codex-private') +
      codex(3, 'response_item', {
        type: 'function_call',
        name: 'spawn_agent',
        call_id: 'tc',
        arguments: '{}',
      }) +
      codex(4, 'response_item', {
        type: 'function_call_output',
        call_id: 'tc',
        output: '{"agent_id":"runner"}',
      }),
  )
  writeFileSync(
    join(root, 'child.jsonl'),
    codex(1, 'session_meta', { id: 'runner', parent_thread_id: id }) + task(2, 'codex-child'),
  )
  const transcript =
    claude(1, 'user', 'claude-private') +
    claude(2, 'assistant', [
      { type: 'tool_use', name: 'Agent', id: 'tc', input: { description: 'review' } },
    ]) +
    claude(3, 'user', [{ type: 'tool_result', tool_use_id: 'tc', content: 'ok' }], {
      toolUseResult: { agentId: 'runner' },
    })
  writeFileSync(chat, transcript)
  const review = claude(2, 'user', 'claude-child')
  writeFileSync(child, review)
  writeFileSync(child + '.zst', zstdCompressSync(Buffer.from(review)))
  const initial = inventory(inputs)
  app = await start({ port: 0, root, sources: { claude: projects }, cache: join(folder, 'cache') })
  async function get(route) {
    const response = await fetch(app.url + '/api/' + route)
    assert.equal(response.status, 200, route)
    return response.json()
  }
  const detail = (key) => get('session/' + encodeURIComponent(key))
  const list = (filters = {}) => get('sessions?' + new URLSearchParams(filters))
  async function waitFor(check) {
    const deadline = Date.now() + 8000
    do {
      if (await check()) return
      await delay(80)
    } while (Date.now() < deadline)
    assert.fail('Index did not converge: ' + JSON.stringify((await get('diagnostics')).sourceStatus))
  }
  const chatId = 'claude:' + id
  await waitFor(async () => (await get('diagnostics')).ready)
  const page = await list()
  assert.equal(page.total, 4)
  assert.equal(page.indexed, 6)
  assert.deepEqual(page.sources.sort(), ['claude', 'codex'])
  assert.equal((await list({ q: 'archive-only' })).total, 0)
  const { rows } = await get('activity')
  assert.equal(rows.length, 4)
  for (const [source, parent] of [
    ['codex', id],
    ['claude', chatId],
  ]) {
    const scoped = await list({ source })
    assert.equal(scoped.total, 2)
    assert.ok(scoped.sessions.every((s) => s.source === source))
    const session = await detail(parent)
    const linked = session.turns[0].steps[0].agentId
    const children = await list({ source, parent })
    assert.deepEqual(
      children.sessions.map((s) => s.id),
      [linked],
    )
    assert.equal((await detail(linked)).parentId, parent)
    assert.equal((await detail(linked)).turns[0].prompt, source + '-child')
    assert.equal(rows.find((r) => r.sessionId === parent).prompt, source + '-private')
    assert.equal(
      (await list({ source, q: source === 'codex' ? 'claude-private' : 'codex-private' })).total,
      0,
    )
  }
  const health = await get('diagnostics')
  assert.deepEqual(health.sourceStatus.map((s) => s.source).sort(), page.sources)
  assert.doesNotMatch(JSON.stringify(health), /private|runner|runlens-library-|beef0000|\.jsonl/i)
  assert.deepEqual(inventory(inputs), initial)

  appendFileSync(chat, '{invalid}\n' + claude(4, 'assistant', 'claude-fresh'))
  appendFileSync(primary, task(5, 'codex-fresh'))
  const appended = inventory(inputs)
  await waitFor(async () => (await list({ q: 'fresh' })).total === 2)
  const updated = await detail(chatId)
  assert.ok(updated.warnings.length)
  assert.equal(updated.turns[0].answer, 'claude-fresh')
  assert.equal((await detail(id)).turns.length, 2)
  assert.equal((await get('activity')).rows.length, 5)
  await waitFor(async () => (await get('diagnostics')).ready)
  const summary = 'summary?source=local&days=all'
  for (const [agent, turns, children] of [
    ['', 3, 1],
    ['codex', 3, 1],
    ['claude', 2, 1],
    ['all', 5, 2],
  ]) {
    const result = await get(summary + (agent ? '&agent=' + agent : ''))
    assert.equal(result.current.turns, turns)
    assert.equal(result.current.childTurns, children)
    assert.doesNotMatch(JSON.stringify(result), /private|runner|runlens-library-|beef0000|fresh/i)
  }
  for (const suffix of ['&agent=unknown', '&agent=codex&agent=claude']) {
    assert.equal((await fetch(app.url + '/api/' + summary + suffix)).status, 400)
  }
  assert.deepEqual(inventory(inputs), appended)

  writeFileSync(chat, '{broken}\n')
  unlinkSync(primary)
  await waitFor(async () => (await list()).total === 3 && (await list({ q: 'archive-only' })).total === 1)
  assert.equal((await fetch(app.url + '/api/session/' + encodeURIComponent(chatId))).status, 404)
  assert.equal((await detail(id)).turns[0].prompt, 'archive-only')
  assert.equal((await get('activity')).rows.length, 3)
  assert.equal((await list({ q: 'fresh' })).total, 0)
  await waitFor(async () =>
    (await get('diagnostics')).sourceStatus.some((s) => s.source === 'claude' && s.state === 'partial'),
  )
  assert.equal((await fetch(app.url + '/api/' + summary + '&agent=all')).status, 503)

  writeFileSync(chat, claude(7, 'user', 'claude-recovered'))
  unlinkSync(child)
  const restored = inventory(inputs)
  await waitFor(
    async () => (await list({ source: 'claude', q: 'recovered' })).total === 1 && (await list()).files === 4,
  )
  assert.equal((await detail(chatId)).warnings?.length ?? 0, 0)
  assert.equal((await list({ parent: chatId })).sessions[0].id, updated.turns[0].steps[0].agentId)
  assert.equal((await get('activity')).rows.length, 4)
  await waitFor(async () => (await get('diagnostics')).ready)
  assert.equal((await get(summary + '&agent=all')).current.turns, 4)
  // Reuse the cache parent but disable one source. Prior sessions must not bleed into this scope.
  await app.close()
  app = undefined
  app = await start({ port: 0, root: null, sources: { claude: projects }, cache: join(folder, 'cache') })
  await waitFor(async () => (await get('diagnostics')).ready)
  assert.deepEqual((await list()).sources, ['claude'])
  assert.equal((await list({ source: 'codex' })).total, 0)
  assert.equal((await fetch(app.url + '/api/session/' + id)).status, 404)
  assert.deepEqual(
    (await get('activity')).rows.map((r) => r.source),
    ['claude', 'claude'],
  )
  assert.equal((await fetch(app.url + '/api/' + summary)).status, 422)
  assert.equal((await get(summary + '&agent=claude')).current.turns, 2)
  assert.deepEqual(inventory(inputs), restored)
})
