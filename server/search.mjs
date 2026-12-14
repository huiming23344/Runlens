import { DatabaseSync } from 'node:sqlite'
import { Worker, parentPort, workerData } from 'node:worker_threads'
import { gunzipSync } from 'node:zlib'

export function latestView(db) {
  // Codex can retain both a live file and its archived copy during rotation.
  db.exec(`CREATE TEMP VIEW latest AS SELECT * FROM sessions AS s WHERE s.rowid = (
    SELECT rowid FROM sessions WHERE id = s.id ORDER BY updated DESC, rowid DESC LIMIT 1
  )`)
}

function list(db, params, demo, files, cache, abort) {
  const limit = Math.min(500, Math.max(1, Number.parseInt(params.get('limit'), 10) || 100))
  const offset = Math.max(0, Number.parseInt(params.get('offset'), 10) || 0)
  const project = params.get('project') || ''
  const q = (params.get('q') || '').trim().toLowerCase()
  const where = ['1']
  const args = []
  if (params.get('source')) {
    where.push("coalesce(json_extract(summary, '$.source'), 'codex')=?")
    args.push(params.get('source'))
  }
  if (params.get('parent')) {
    where.push("json_extract(summary, '$.parentId')=?")
    args.push(params.get('parent'))
  }
  if (project) {
    where.push('project=?')
    args.push(project)
  }
  const query = ' FROM latest WHERE ' + where.join(' AND ')
  const ordered = 'SELECT summary' + query + ' ORDER BY updated DESC, id'
  const { rows, total } = q
    ? searchPage(db, cache, query, args, q, abort, offset, limit)
    : {
        rows: db.prepare(ordered + ' LIMIT ? OFFSET ?').all(...args, limit, offset),
        total: db.prepare('SELECT count(*) AS n' + query).get(...args).n,
      }
  const sessions = rows.map((row) => JSON.parse(row.summary))
  const projects = db
    .prepare('SELECT DISTINCT project FROM latest ORDER BY project COLLATE NOCASE')
    .all()
    .map((row) => row.project)
  const indexed = db.prepare('SELECT count(*) AS n FROM sessions WHERE stamp IS NOT NULL').get().n
  return { sessions, projects, total, demo, indexed, files: files ?? indexed }
}

// Build a second index only when requested. Keep normalized text in memory
// and bound the retained bytes. Overflow sessions are still searched on demand.
function textIndex(db) {
  const read = db.prepare('SELECT detail FROM sessions WHERE file=?')
  const entries = new Map()
  let size = 0
  return (file, revision) => {
    const existing = entries.get(file)
    if (existing?.revision === revision && existing) return existing.bytes
    if (existing) {
      entries.delete(file)
      size -= existing.bytes.length
    }
    const { turns } = JSON.parse(gunzipSync(read.get(file).detail))
    const parts = []
    for (const turn of turns) {
      for (const step of turn.steps) {
        parts.push(step.input, step.output)
        for (const change of step.changes ?? []) parts.push(change.diff)
      }
    }
    // Isolate fields, so a query cannot match half an output and half a diff.
    const bytes = Buffer.from(parts.join('\0').toLowerCase())
    if (size + bytes.length <= 128 * 1024 * 1024) {
      size += bytes.length
      entries.set(file, { revision, bytes })
    }
    return bytes
  }
}

function searchPage(db, cache, query, args, q, abort, offset, limit) {
  const needle = Buffer.from(q)
  const matches = []
  let total = 0
  // One iteration pins a consistent read snapshot for both metadata and details.
  const rows = db.prepare(
    'SELECT file,summary,instr(searchable, ?) AS hit' + query + ' ORDER BY updated DESC,id',
  )
  for (const row of rows.iterate(q, ...args)) {
    if (abort && Atomics.load(abort, 0)) break
    if (!row.hit && !(cache && cache(row.file, JSON.parse(row.summary).revision).includes(needle))) continue
    if (total >= offset && matches.length < limit) matches.push(row)
    total++
  }
  return { rows: matches, total }
}

if (parentPort && workerData?.search) {
  const db = new DatabaseSync(workerData.path, { readOnly: true, timeout: 3000 })
  latestView(db)
  const cache = textIndex(db)
  parentPort.on('message', ({ id, params, files, abort }) => {
    try {
      const filters = new URLSearchParams(params)
      const result = Atomics.load(abort, 0)
        ? null
        : list(db, filters, false, files, filters.get('scope') === 'body' ? cache : null, abort)
      parentPort.postMessage({ id, result })
    } catch {
      parentPort.postMessage({ id, error: true })
    }
  })
}

// On-disk sessions use a separate reader: a broad search should never stall
// detail requests, SSE, or indexing. The tiny demo lives entirely in memory.
export function createSearch(db, path, demo) {
  let worker,
    timer,
    next = 0
  const waiting = new Map()
  function startWorker() {
    const current = new Worker(new URL('./search.mjs', import.meta.url), {
      workerData: { search: true, path },
    })
    current.on('message', ({ id, result, error }) => {
      const query = waiting.get(id)
      if (!query) return
      waiting.delete(id)
      if (error) query.reject(new Error('Search failed'))
      else query.resolve(result)
      if (!waiting.size) timer = setTimeout(close, 60_000).unref()
    })
    current.on('error', () => {
      /* An exit will reject all outstanding requests. */
    })
    current.on('exit', () => {
      if (worker === current) {
        worker = undefined
        failPending()
      }
    })
    return current
  }
  function failPending() {
    for (const query of waiting.values()) query.reject(new Error('Search stopped'))
    waiting.clear()
  }
  function close() {
    clearTimeout(timer)
    const current = worker
    worker = undefined
    failPending()
    return current?.terminate()
  }
  function request(params, files, res) {
    const body = params.get('scope') === 'body' && params.get('q')?.trim()
    if (!params.get('q')?.trim() || demo) return list(db, params, demo, files, body ? textIndex(db) : null)
    clearTimeout(timer)
    worker ??= startWorker()
    const id = ++next
    const abort = new Int32Array(new SharedArrayBuffer(4))
    res.once('close', () => Atomics.store(abort, 0, 1))
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject })
      worker.postMessage({ id, params: params.toString(), files, abort })
    })
  }
  return { list: request, close }
}
