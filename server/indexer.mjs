import { activityRows } from './activity.mjs'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { open, readFile, readdir, lstat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join } from 'node:path'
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

async function collect(dir, files) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name)
    if (entry.isDirectory()) await collect(file, files)
    if (!entry.isFile() || !/\.jsonl(?:\.zst)?$/.test(entry.name)) continue
    const stat = await lstat(file)
    if (stat.isFile())
      files.push({ file, stat, stamp: [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':') })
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
  const remove = db.prepare('DELETE FROM sessions WHERE file=?')
  const pending = new Map()
  return async function scan() {
    const files = []
    let readable = true
    try {
      await collect(root, files)
    } catch (error) {
      if (error.code !== 'ENOENT' || error.path !== root) throw error
      readable = false
    }
    const existing = new Map(
      db
        .prepare(
          'SELECT s.file, CASE WHEN a.file IS NOT NULL THEN s.stamp END AS stamp FROM sessions s LEFT JOIN activity a ON a.file=s.file',
        )
        .all()
        .map((row) => [row.file, row.stamp]),
    )
    const paths = new Set(files.map((f) => f.file))
    let changed = false
    for (const file of existing.keys()) {
      if (paths.has(file)) continue
      remove.run(file)
      active.delete(file)
      changed = true
    }
    for (const file of pending.keys()) if (!paths.has(file)) pending.delete(file)
    const total = files.length
    notify({ total, changed })
    // Prioritize active changes during initial indexing, with a fixed budget per pass.
    const work = files
      .filter((f) => existing.get(f.file) !== f.stamp && pending.get(f.file) !== f.stamp)
      .sort(
        (a, b) =>
          Number(existing.has(b.file)) - Number(existing.has(a.file)) || b.stat.mtimeMs - a.stat.mtimeMs,
      )
    if (work.length || !readable) notify({ total, ready: false })
    const start = Date.now()
    for (const item of work) {
      const { file, stamp } = item
      const previous = active.get(file)
      active.delete(file)
      try {
        const next = await readChanges(item, previous, createParser)
        const session = next.parser.session
        if (session) {
          save(db, file, stamp, session)
          pending.delete(file)
        } else {
          remove.run(file)
          pending.set(file, stamp)
        }
        if (next.tail && (existing.has(file) || active.size < 5)) {
          active.set(file, next)
          if (active.size > 5) active.delete(active.keys().next().value)
        }
        notify({ total, changed: true })
      } catch {
        readable = false
        notify({ total, error: true })
      }
      if (Date.now() - start > 1200) return 100
    }
    // A missing session ID or a partial tail need not block valid sessions.
    // A nonempty directory with no readable session headers is not an empty report.
    notify({ total, ready: readable && (!total || pending.size < total) })
    return 1500
  }
}

if (parentPort && workerData?.runlens) {
  const { createParser } = await import('./parser.mjs')
  const db = database(workerData.path)
  const revision = createHash('sha256')
    .update(await readFile(new URL('./parser.mjs', import.meta.url)))
    .update(await readFile(new URL('./activity.mjs', import.meta.url)))
    .digest('hex')
  db.exec('CREATE TABLE IF NOT EXISTS parser_version (revision TEXT)')
  if (db.prepare('SELECT revision FROM parser_version').get()?.revision !== revision) {
    db.exec('BEGIN; UPDATE sessions SET stamp=NULL; DELETE FROM parser_version')
    db.prepare('INSERT INTO parser_version VALUES (?)').run(revision)
    db.exec('COMMIT')
  }
  const scan = scanner(db, workerData.root, createParser, (message) => parentPort.postMessage(message))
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
