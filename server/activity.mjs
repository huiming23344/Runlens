import { gzip } from 'node:zlib'
import { promisify } from 'node:util'

const compress = promisify(gzip)

function label(value) {
  const text = (value ?? '').replace(/\s+/g, ' ').trim()
  return text.length > 120 ? text.slice(0, 119) + '…' : text
}

// These rows are read across the whole library. Only retain short labels,
// counters and evidence IDs. Never copy a step's arguments, output or patch.
function summarize(session, turn) {
  const tools = new Map(),
    files = new Map()
  for (const step of turn.steps) {
    if (step.category === 'message') continue
    const key = step.category + '/' + step.name
    let stat = tools.get(key)
    if (!stat) {
      stat = {
        name: step.name,
        category: step.category,
        first: step.id,
        count: 0,
        success: 0,
        inferred: 0,
        errors: 0,
        retries: 0,
        measured: 0,
        duration: 0,
      }
      tools.set(key, stat)
    }
    if (step.inferred) {
      stat.inferred++
      continue
    }
    if (!stat.count) stat.first = step.id
    stat.count++
    if (step.status === 'error') {
      stat.errors++
      stat.failed ??= step.id
    }
    if (step.retryOf) {
      stat.retries++
      stat.retry ??= step.id
    }
    if (Number.isFinite(step.end) && Number.isFinite(step.start) && step.end >= step.start) {
      stat.duration += step.end - step.start
      stat.measured++
    }
    if (step.status !== 'success') continue
    stat.success++
    for (const change of step.changes ?? []) {
      const path = change.path
      let file = files.get(path)
      if (!file) {
        file = { path, changes: 0, ids: [] }
        files.set(path, file)
      }
      // Multiple hunks touching the same path in one step count as one update.
      if (file.last !== step.id) {
        file.ids.push(step.id)
        file.changes++
        file.last = step.id
      }
    }
  }
  const { input, output, cached, reasoning, cacheWrite, cacheWrite5m, cacheWrite1h } = turn.usage ?? {}
  return {
    sessionId: session.id,
    source: session.source ?? 'codex',
    measuredOutput: turn.measuredOutput,
    outputMs: turn.outputMs,
    inferredOutput: turn.inferredOutput,
    inferredMs: turn.inferredMs,
    costUsd: turn.costUsd,
    costPartial: turn.costPartial,
    tier: turn.tier,
    updated: session.updated,
    turnId: turn.id,
    project: session.project,
    projectId: session.projectId ?? session.project,
    parentId: session.parentId,
    title: label(session.title),
    prompt: label(turn.prompt),
    start: turn.start,
    end: turn.end,
    status: turn.status,
    model: turn.model,
    tokens: turn.tokens,
    usage: turn.usage
      ? {
          input,
          output,
          cached,
          reasoning,
          ...(cacheWrite === undefined ? {} : { cacheWrite }),
          ...(cacheWrite5m === undefined ? {} : { cacheWrite5m }),
          ...(cacheWrite1h === undefined ? {} : { cacheWrite1h }),
        }
      : undefined,
    tools: [...tools.values()],
    files: [...files.values()],
  }
}

export function activityRows(session) {
  // Prefer the final record of any repeated turn ID.
  const rows = new Map()
  for (const turn of session.turns) rows.set(turn.id, summarize(session, turn))
  return [...rows.values()].reverse()
}

// The scanner pre-serializes each session independently. Join those arrays
// without reading details, decompressing logs or creating per-turn JS objects.
export function activityReader(db) {
  const read = db.prepare(`
    SELECT a.turns FROM latest AS s JOIN activity AS a ON a.file = s.file
    WHERE a.turns != '[]' ORDER BY s.updated DESC, s.id
  `)
  const version = db.prepare('PRAGMA data_version')
  let snapshot
  return function activity(gzip) {
    const revision = version.get().data_version
    // The scanner owns the only writer connection. A version changes even
    // when a different process using the same index performed the refresh.
    if (snapshot?.revision !== revision) {
      const parts = read.all().map((row) => row.turns.slice(1, -1))
      snapshot = { revision, body: Buffer.from('{"rows":[' + parts.join(',') + ']}') }
    }
    if (!gzip) return snapshot.body
    snapshot.gzip ??= compress(snapshot.body, { level: 1 })
    return snapshot.gzip
  }
}
