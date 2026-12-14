import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { start } from '../server/index.mjs'

const script = fileURLToPath(
  new URL('../plugins/runlens/skills/runlens-review/scripts/report.mjs', import.meta.url),
)
function run(...args) {
  return new Promise((resolve) =>
    execFile(process.execPath, [script, ...args], { timeout: 10000 }, (error, stdout, stderr) =>
      resolve({ code: error?.code ?? 0, stdout, stderr }),
    ),
  )
}

async function listen(t, handle) {
  const server = createServer(handle)
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  return String(server.address().port)
}

const counts = {
  sessions: 2,
  turns: 3,
  childTurns: 1,
  tokenTurns: 0,
  tokens: null,
  calls: 4,
  errors: 1,
  retries: 1,
  inferred: 2,
  mcp: 1,
  web: 0,
  changes: 2,
}

test('Codex report defaults to demo and cannot silently switch sources', async (t) => {
  const app = await start({ demo: true, port: 0 })
  t.after(app.close)
  const port = new URL(app.url).port
  const demo = await run('--port', port)
  assert.equal(demo.code, 0, demo.stderr)
  const { source, days, current, previous } = JSON.parse(demo.stdout)
  assert.equal(source, 'demo')
  assert.equal(days, 'all')
  assert.equal(previous, null)
  assert.equal(current.turns, 24)
  assert.equal(current.tokenTurns, 22)
  assert.equal(current.tokens, 67906)
  const segmented = []
  for (const agent of ['codex', 'claude']) {
    const selected = await run('--port', port, '--agent', agent)
    assert.equal(selected.code, 0, selected.stderr)
    const data = JSON.parse(selected.stdout)
    assert.equal(data.agent, agent)
    assert.ok(data.current.childTurns > 0)
    segmented.push(data.current)
  }
  for (const k of Object.keys(current)) assert.equal(segmented[0][k] + segmented[1][k], current[k], k)
  const mismatch = await run('--port', port, '--local')
  assert.equal(mismatch.code, 1)
  assert.equal(mismatch.stdout, '')
  assert.match(mismatch.stderr, /模式不符/)
})

test('only counters and fixed selectors enter the Codex conversation', async (t) => {
  const paths = []
  const port = await listen(t, (req, res) => {
    paths.push(req.url)
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    res.end(
      JSON.stringify({
        source: 'local',
        days: '7',
        undated: 2,
        prompt: 'SECRET',
        current: { ...counts, path: 'SECRET' },
        previous: { ...counts, output: 'SECRET' },
      }),
    )
  })
  const result = await run('--local', '--days', '7', '--port', port)
  assert.deepEqual(paths, ['/api/summary?source=local&days=7'])
  assert.equal(result.code, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), {
    source: 'local',
    days: '7',
    undated: 2,
    current: counts,
    previous: counts,
  })
  assert.equal(result.stderr, '')
})

test('Codex report drops unexpected response bodies and does not follow redirects', async (t) => {
  const paths = []
  const replies = [
    [302, 'SECRET'],
    [503, 'SECRET'],
    [200, 'SECRET'.repeat(1000)],
    [
      200,
      JSON.stringify({
        source: 'demo',
        days: 'all',
        undated: 0,
        current: { ...counts, turns: 'SECRET' },
        previous: null,
      }),
    ],
    [200, JSON.stringify({ source: 'local', days: 'all', undated: 0, current: counts, previous: null })],
  ]
  const port = await listen(t, (req, res) => {
    const [code, body] = replies[paths.length] ?? [404, 'SECRET']
    paths.push(req.url)
    res.writeHead(code, { 'content-type': 'application/json', location: '/unexpected' })
    res.end(body)
  })
  for (let i = 0; i < replies.length; i++) {
    const result = await run('--port', port)
    assert.equal(result.code, 1)
    assert.equal(result.stdout, '')
    assert.doesNotMatch(result.stderr, /SECRET/)
  }
  assert.deepEqual(
    paths,
    replies.map(() => '/api/summary?source=demo&days=all'),
  )
})

test('Codex report rejects alternate hosts, invalid windows and arbitrary options', async () => {
  for (const args of [
    ['--port', '1234@SECRET'],
    ['--port', '65536'],
    ['--days', '2'],
    ['--agent', 'SECRET'],
    ['--url', 'SECRET'],
  ]) {
    const result = await run(...args)
    assert.equal(result.code, 1)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /用法/)
    assert.doesNotMatch(result.stderr, /SECRET/)
  }
})
