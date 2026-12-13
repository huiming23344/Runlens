// Real data stays local. Print aggregate counts and times only.
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { database, scanner } from '../server/indexer.mjs'
import { createParser } from '../server/parser.mjs'

const root = process.env.RUNLENS_SESSIONS || join(homedir(), '.codex', 'sessions')
const dir = await mkdtemp(join(tmpdir(), 'runlens-bench-'))
const path = join(dir, 'bench.sqlite')
const db = database(path)
try {
  let errors = 0,
    files,
    changed = 0
  const scan = scanner(db, root, createParser, (message) => {
    if (message.error) errors++
    if (message.total != null) files = message.total
    if (message.changed) changed++
  })
  const start = performance.now()
  while ((await scan()) < 1000) {
    if (performance.now() - start > 300000) throw Error('Index benchmark timed out')
  }
  const coldMs = Math.round(performance.now() - start)
  const rows = db.prepare('SELECT file FROM sessions').all()
  const distinct = db.prepare('SELECT COUNT(DISTINCT id) AS n FROM sessions').get().n
  let sourceBytes = 0
  for (const row of rows) sourceBytes += (await stat(row.file)).size
  changed = 0
  const hot = performance.now()
  await scan()
  const hotMs = Math.round(performance.now() - hot)
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  const cacheBytes = (await stat(path)).size
  console.log({
    coldMs,
    hotMs,
    files,
    indexed: rows.length,
    distinct,
    errors,
    changed,
    sourceBytes,
    cacheBytes,
    peakMiB: Math.round(process.resourceUsage().maxRSS / 1024),
  })
} finally {
  db.close()
  await rm(dir, { recursive: true, force: true })
}
