import { activityRows } from './activity.mjs'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { open, readFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { inputs, lineParser } from './sources.mjs'
import { pipeline } from 'node:stream/promises'
import { createZstdDecompress, gzipSync } from 'node:zlib'
import { parentPort, workerData } from 'node:worker_threads'

export function database(path) {
  const db = new DatabaseSync(path, { timeout: 3000 })
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS sessions (
      file TEXT PRIMARY KEY, stamp TEXT, id TEXT, project TEXT, updated INTEGER,
      summary TEXT, searchable TEXT, detail BLOB
    );
    CREATE TABLE IF NOT EXISTS activity (
      file TEXT PRIMARY KEY REFERENCES sessions(file) ON DELETE CASCADE,
      turns TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS recent ON sessions(updated DESC);
    CREATE INDEX IF NOT EXISTS by_id ON sessions(id);
  `)
  return db
}

export function save(db, file, stamp, session, order = session.updated) {
  const { turns, warnings, ...summary } = session
  summary.turnCount = turns.length
  // A parser upgrade can change a session even when the source stamp is stable.
  const detail = gzipSync(JSON.stringify(session), { level: 1 })
  summary.revision = createHash('sha256').update(detail).digest('hex').slice(0, 16)
  const text = [summary.title, summary.project, summary.id]
  for (const turn of turns) {
    text.push(turn.prompt, turn.answer)
    for (const step of turn.steps) {
      text.push(step.name, step.title)
      for (const change of step.changes ?? []) text.push(change.path)
    }
  }
  const values = [
    file,
    stamp,
    summary.id,
    summary.project,
    order,
    JSON.stringify(summary),
    text.join('\n').toLowerCase(),
    detail,
  ]
  const rows = JSON.stringify(activityRows(session))
  db.exec('SAVEPOINT write_session')
  try {
    db.prepare('INSERT OR REPLACE INTO sessions VALUES (?,?,?,?,?,?,?,?)').run(...values)
    db.prepare('INSERT OR REPLACE INTO activity VALUES (?,?)').run(file, rows)
    db.exec('RELEASE write_session')
  } catch (error) {
    db.exec('ROLLBACK TO write_session; RELEASE write_session')
    throw error
  }
}

// Keep byte offsets at record boundaries, including when a UTF-8 character is split across scans.
async function readChanges({ file, stat }, previous, createParser) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const current = await handle.stat()
    if (!current.isFile() || current.ino !== stat.ino) throw Error('File changed during scan')
    let parser = createParser()
    if (file.endsWith('.zst')) {
      // Archived logs cannot be resumed at arbitrary compressed offsets.
      await pipeline(
        handle.createReadStream({ autoClose: false }),
        createZstdDecompress({ chunkSize: 128 * 1024 }),
        async (stream) => {
          stream.setEncoding('utf8')
          let rest = ''
          for await (const chunk of stream) {
            const lines = chunk.split('\n')
            if (lines.length === 1) {
              rest += chunk
              continue
            }
            parser.feed(rest + lines[0])
            for (let i = 1; i < lines.length - 1; i++) parser.feed(lines[i])
            rest = lines.at(-1)
          }
          if (rest) parser.feed(rest)
        },
      )
      return { parser }
    }
    let offset = 0,
      unterminated = false
    if (previous && previous.ino === stat.ino && previous.size < stat.size) {
      const { head, tail } = previous
      const prefix = Buffer.alloc(head.length)
      const suffix = Buffer.alloc(tail.length)
      await handle.read(prefix, 0, head.length, 0)
      await handle.read(suffix, 0, tail.length, previous.offset - tail.length)
      if (prefix.equals(head) && suffix.equals(tail)) ({ parser, offset, unterminated } = previous)
    }
    if (stat.size > offset) {
      const stream = handle.createReadStream({
        start: offset,
        end: stat.size - 1,
        encoding: 'utf8',
        autoClose: false,
      })
      let rest = ''
      for await (const chunk of stream) {
        const lines = chunk.split('\n')
        if (lines.length === 1) {
          rest += chunk
          continue
        }
        offset += Buffer.byteLength(rest) + Buffer.byteLength(lines[0]) + 1
        if (!unterminated || (rest + lines[0]).trim()) parser.feed(rest + lines[0])
        unterminated = false
        for (let i = 1; i < lines.length - 1; i++) {
          offset += Buffer.byteLength(lines[i]) + 1
          parser.feed(lines[i])
        }
        rest = lines.at(-1)
      }
      // A valid final JSON record may be missing its newline. Retry incomplete tails on append.
      if (rest.trim()) {
        let complete = false
        try {
          JSON.parse(rest)
          complete = true
        } catch {}
        if (complete) {
          parser.feed(rest)
          offset = stat.size
          unterminated = true
        }
      }
    }
    const head = Buffer.alloc(Math.min(offset, 4096))
    await handle.read(head, 0, head.length, 0)
    const tail = Buffer.alloc(Math.min(offset, 4096))
    await handle.read(tail, 0, tail.length, offset - tail.length)
    return { parser, offset, head, tail, unterminated, size: stat.size, ino: stat.ino }
  } finally {
    await handle.close()
  }
}

export function scanner(db, root, createParser, notify) {
  const active = new Map()
  const pending = new Map()
  const sources = typeof root === 'string' ? { codex: root } : root
  const remove = db.prepare('DELETE FROM sessions WHERE file=?')
  return async function scan() {
    const files = []
    const stats = new Map()
    const unavailable = new Set()
    for (const [source, path] of Object.entries(sources)) {
      const stat = { source, files: 0, indexed: 0, state: 'loading' }
      stats.set(source, stat)
      try {
        const found = await inputs(source, path)
        stat.files = found.length
        for (const item of found) files.push(item)
      } catch (error) {
        // Keep a prior successful snapshot on a transient traversal failure.
        if (error.code !== 'ENOENT' || error.path !== path) unavailable.add(source)
        stat.state = 'error'
      }
    }
    const status = [...stats.values()]
    const total = files.length
    const existing = new Map()
    const keys = new Set(files.map((f) => f.key))
    let changed = false
    const rows = db
      .prepare(
        `
      SELECT s.file, CASE WHEN a.file IS NOT NULL THEN s.stamp END AS stamp
      FROM sessions s LEFT JOIN activity a ON a.file=s.file
    `,
      )
      .all()
    for (const { file, stamp } of rows) {
      if (unavailable.has(file.startsWith('claude:') ? 'claude' : 'codex')) continue
      if (keys.has(file)) existing.set(file, stamp)
      else {
        remove.run(file)
        active.delete(file)
        changed = true
      }
    }
    for (const file of pending.keys()) if (!keys.has(file)) pending.delete(file)
    const work = []
    for (const item of files) {
      const { key, stamp, source } = item
      if (existing.get(key) === stamp) stats.get(source).indexed++
      else if (pending.get(key) !== stamp) work.push(item)
    }
    work.sort(
      (a, b) => Number(existing.has(b.key)) - Number(existing.has(a.key)) || b.stat.mtimeMs - a.stat.mtimeMs,
    )
    const errors = () => status.some((s) => s.state === 'error')
    if (work.length || errors()) notify({ total, changed, ready: false })
    const start = Date.now()
    for (const item of work) {
      const { file, key, stamp, source } = item
      const previous = active.get(key)
      active.delete(key)
      try {
        const next = await readChanges(item, previous, () => lineParser(source, file, createParser))
        const session = next.parser.session
        if (session) {
          session.source = source
          save(db, key, stamp, session)
          stats.get(source).indexed++
          pending.delete(key)
        } else {
          remove.run(key)
          pending.set(key, stamp)
        }
        if (next.tail && (existing.has(key) || active.size < 5)) {
          active.set(key, next)
          if (active.size > 5) active.delete(active.keys().next().value)
        }
        notify({ total, changed: true })
      } catch {
        stats.get(source).state = 'error'
        notify({ total, error: true })
      }
      if (Date.now() - start > 1200) {
        notify({ total, sourceStatus: status, ready: false })
        return 100
      }
    }
    for (const s of status) {
      if (s.state !== 'error') s.state = !s.files ? 'empty' : s.indexed === s.files ? 'ready' : 'partial'
    }
    notify({
      total,
      changed,
      sourceStatus: status,
      ready: !errors() && status.every((s) => s.indexed === s.files),
    })
    return 1500
  }
}

if (parentPort && workerData?.runlens) {
  const { createParser } = await import('./parser.mjs')
  const db = database(workerData.path)
  const digest = createHash('sha256')
  for (const name of ['parser', 'activity', 'sources', 'conversations']) {
    digest.update(await readFile(new URL('./' + name + '.mjs', import.meta.url)))
  }
  const revision = digest.digest('hex')
  db.exec('CREATE TABLE IF NOT EXISTS parser_version (revision TEXT)')
  if (db.prepare('SELECT revision FROM parser_version').get()?.revision !== revision) {
    db.exec('BEGIN; UPDATE sessions SET stamp=NULL; DELETE FROM parser_version')
    db.prepare('INSERT INTO parser_version VALUES (?)').run(revision)
    db.exec('COMMIT')
  }
  const scan = scanner(db, workerData.sources, createParser, (message) => parentPort.postMessage(message))
  async function poll() {
    let delay = 2000
    try {
      delay = await scan()
    } catch {
      parentPort.postMessage({ error: true })
    }
    setTimeout(poll, delay)
  }
  await poll()
}
