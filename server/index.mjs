import { reportTarget } from '../plugins/runlens/skills/runlens-review/scripts/links.ts'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import { mkdir, open, readFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { createSearch, latestView } from './search.mjs'
import { summaryResponse } from './summary.mjs'
import { activityReader } from './activity.mjs'
import { database, save } from './indexer.mjs'
import { createDiagnostics } from './diagnostics.mjs'
import { gitWindow } from './git.mjs'
import { sourcePaths } from './sources.mjs'

const dist = fileURLToPath(new URL('../dist', import.meta.url))
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
}

function acceptsGzip(req) {
  const encodings = req.headers['accept-encoding'] ?? ''
  return encodings.split(',').some((part) => {
    const match = /^\s*gzip\s*(?:;\s*q\s*=\s*([0-9.]+))?\s*$/i.exec(part)
    return match && (match[1] === undefined || Number(match[1]) > 0)
  })
}

export async function start({
  demo = false,
  port = Number(process.env.RUNLENS_PORT ?? process.env.PORT ?? 4317),
  root = process.env.RUNLENS_SESSIONS || join(homedir(), '.codex', 'sessions'),
  cache = process.env.RUNLENS_CACHE || join(homedir(), '.cache', 'runlens'),
  sources,
  gitRoot,
} = {}) {
  let path = ':memory:'
  let sourceStatus
  if (!demo) {
    sources = sourcePaths(root, sources)
    sourceStatus = Object.keys(sources).map((source) => ({ source, files: 0, indexed: 0, state: 'loading' }))
    await mkdir(cache, { recursive: true, mode: 0o700 })
    const identity = sources.codex && sourceStatus.length === 1 ? sources.codex : JSON.stringify(sources)
    const key = createHash('sha256').update(identity).digest('hex').slice(0, 16)
    path = join(cache, 'index-v1-' + key + '.sqlite')
    const handle = await open(path, constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW, 0o600)
    await handle.close()
  }
  const db = database(path)
  latestView(db)
  const search = createSearch(db, path, demo)
  let files, worker, timer
  let summaryReady = demo
  const clients = new Set()
  function broadcast() {
    if (timer) return
    timer = setTimeout(() => {
      for (const client of clients) client.write('data: update\n\n')
      timer = null
    }, 250)
  }
  if (demo) {
    const { sessions } = await import('./demo.mjs')
    sessions.forEach((s, i) => save(db, s.id, 'demo', s, -i))
    files = sessions.length
    sourceStatus = Object.entries(Object.groupBy(sessions, (s) => s.source ?? 'codex')).map(
      ([source, rows]) => ({ source, files: rows.length, indexed: rows.length, state: 'ready' }),
    )
  }
  const activity = activityReader(db)
  const diagnostics = createDiagnostics()
  const readSession = db.prepare('SELECT detail FROM latest WHERE id=?')
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
    )
    function reply(status, body, type = 'application/json; charset=utf-8') {
      res.writeHead(status, { 'Content-Type': type })
      res.end(body)
    }
    try {
      const host = req.headers.host
      const local = req.socket.localPort
      const origin = req.headers.origin
      const url = new URL(req.url, 'http://' + host)
      const route = url.pathname
      const target = route === '/' && reportTarget(url.searchParams)
      // Permit a user-activated, top-level link from a chat. Never make an
      // exception for an API request, embedded document, or arbitrary URL.
      const clicked =
        target &&
        req.headers['sec-fetch-dest'] === 'document' &&
        req.headers['sec-fetch-mode'] === 'navigate' &&
        req.headers['sec-fetch-user'] === '?1'
      if (
        ![`127.0.0.1:${local}`, `localhost:${local}`].includes(host) ||
        (origin && origin !== 'http://' + host) ||
        (req.headers['sec-fetch-site'] === 'cross-site' && !clicked)
      )
        return reply(403, '{}')
      if (req.method !== 'GET') return reply(405, '{}')
      if (route === '/' && url.search) {
        const plain = 'text/plain; charset=utf-8'
        if (!target) return reply(400, 'Runlens 链接参数无效，请重新生成。', plain)
        if ((target.mode === 'demo') !== demo)
          return reply(409, 'Runlens 链接与服务模式不符，请核对演示或本机端口。', plain)
        if (target.agent !== 'all' && !sourceStatus.some((s) => s.source === target.agent))
          return reply(422, '当前服务未启用该来源，请核对 Runlens 端口。', plain)
      }
      if (route === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' })
        res.write('retry: 1500\n\n')
        clients.add(res)
        res.on('close', () => clients.delete(res))
        return
      }
      if (route === '/api/summary') {
        return summaryResponse(url.searchParams, demo, summaryReady, activity, reply, sourceStatus)
      }
      if (route === '/api/diagnostics') {
        const indexed = sourceStatus.reduce((n, s) => n + s.indexed, 0)
        return reply(
          200,
          JSON.stringify({
            ...diagnostics({ files, indexed, ready: summaryReady, demo, activity }),
            sourceStatus,
          }),
        )
      }
      if (route === '/api/git') {
        const sessionId = url.searchParams.get('session')
        const turnId = url.searchParams.get('turn')
        if (!sessionId || !turnId || url.searchParams.size !== 2) return reply(400, '{}')
        const row = readSession.get(sessionId)
        if (!row) return reply(404, '{}')
        const session = JSON.parse(gunzipSync(row.detail))
        if (!session.turns.some((t) => t.id === turnId)) return reply(404, '{}')
        const evidence = await gitWindow({ root: gitRoot, demo, session, turnId })
        return reply(200, JSON.stringify(evidence))
      }
      if (route === '/api/activity') {
        const gzip = acceptsGzip(req)
        const body = await activity(gzip)
        res.setHeader('Vary', 'Accept-Encoding')
        if (gzip) res.setHeader('Content-Encoding', 'gzip')
        return reply(200, body)
      }
      if (route === '/api/sessions') {
        const results = await search.list(url.searchParams, files, res)
        if (res.destroyed || !results) return
        results.sourceStatus = sourceStatus
        results.sources = sourceStatus.map((s) => s.source)
        if (sourceStatus.some((s) => s.source !== 'codex'))
          results.indexed = sourceStatus.reduce((n, s) => n + s.indexed, 0)
        return reply(200, JSON.stringify(results))
        return
      }
      if (route.startsWith('/api/session/')) {
        const row = readSession.get(decodeURIComponent(route.slice('/api/session/'.length)))
        if (!row) return reply(404, '{}')
        res.setHeader('Vary', 'Accept-Encoding')
        if (acceptsGzip(req)) {
          res.setHeader('Content-Encoding', 'gzip')
          return reply(200, row.detail)
        }
        return reply(200, gunzipSync(row.detail))
      }
      const file = route === '/' ? '/index.html' : route
      const type = mime[extname(file)]
      if (type && /^\/(assets\/)?[a-zA-Z0-9_.-]+$/.test(file)) {
        return reply(200, await readFile(join(dist, file)), type)
      }
      reply(404, '{}')
    } catch (err) {
      reply(err.code === 'ENOENT' ? 404 : err instanceof URIError ? 400 : 500, '{}')
    }
  })
  await new Promise((ok, fail) => server.once('error', fail).listen(port, '127.0.0.1', ok))
  if (!demo) {
    worker = new Worker(new URL('./indexer.mjs', import.meta.url), {
      workerData: { runlens: true, path, sources },
    })
    let warned = false
    worker.on('message', (message) => {
      if (message.sourceStatus && JSON.stringify(message.sourceStatus) !== JSON.stringify(sourceStatus)) {
        sourceStatus = message.sourceStatus
        broadcast()
      }
      if (message.ready !== undefined) summaryReady = message.ready
      if (message.error) summaryReady = false
      if (message.error && !warned) {
        console.warn('有记录暂时无法读取，请检查目录权限。')
        warned = true
      }
      if (message.changed || (message.total != null && message.total !== files)) {
        files = message.total
        broadcast()
      }
    })
    worker.on('exit', () => {
      summaryReady = false
    })
    worker.on('error', () => console.error('索引进程异常退出，请重启并检查日志目录及缓存权限。'))
  }
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    async close() {
      for (const client of clients) client.end()
      await Promise.all([search.close(), worker?.terminate(), new Promise((ok) => server.close(ok))])
      clearTimeout(timer)
      db.close()
    },
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = await start({
    demo: process.argv.includes('--demo'),
    root: process.env.RUNLENS_CODEX === '0' ? null : undefined,
    sources: {
      claude:
        process.env.RUNLENS_CLAUDE ||
        (process.argv.includes('--claude') ? join(homedir(), '.claude', 'projects') : undefined),
    },
    gitRoot: process.env.RUNLENS_GIT_ROOT,
  })
  console.log('Runlens', app.url, process.argv.includes('--demo') ? '合成演示' : '本地只读')
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close())
}
