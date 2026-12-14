import { sourceName } from './sources.ts'
import type { Activity } from './activity'

export function channelPair(rows: Activity[], reversed: boolean) {
  const codex: Activity[] = [],
    claude: Activity[] = []
  for (const row of rows) {
    if (!row.source || row.source === 'codex') codex.push(row)
    else if (row.source === 'claude') claude.push(row)
  }
  return reversed ? [claude, codex] : [codex, claude]
}

export function sessionGroups(rows: Activity[]) {
  const sessions = new Map<string, Activity[]>()
  for (const row of rows) {
    const group = sessions.get(row.sessionId) ?? []
    group.push(row)
    sessions.set(row.sessionId, group)
  }
  for (const group of sessions.values()) group.sort((a, b) => b.start - a.start)
  return [...sessions.values()].sort((a, b) => b[0].start - a[0].start)
}

export function searchGroup(group: Activity[], query: string) {
  const term = query.trim().toLowerCase()
  return (
    !term ||
    group.some((row) =>
      [sourceName(row.source), row.source, row.project, row.sessionId, row.title, row.prompt, row.model].some(
        (value) => value?.toLowerCase().includes(term),
      ),
    )
  )
}

type Measured = { total: number; known: number; size: number }
function sumKnown(rows: Activity[], read: (row: Activity) => number | undefined): Measured {
  let total = 0,
    known = 0
  for (const row of rows) {
    const value = read(row)
    if (value !== undefined && Number.isFinite(value) && value >= 0) {
      known++
      total += value
    }
  }
  return { total, known, size: rows.length }
}

export function difference(a: Measured, b: Measured) {
  if (!a.size || !b.size || a.known !== a.size || b.known !== b.size) return
  return b.total - a.total
}

type Entry = { label: string; detail: string; count: number; row: Activity; step: string; errors: number }
export function summarize(rows: Activity[]) {
  const files = new Map<string, Entry>()
  const tools = new Map<string, Entry>()
  let calls = 0,
    inferred = 0,
    errors = 0,
    retries = 0,
    changes = 0
  for (const row of rows) {
    for (const file of row.files) {
      const key = JSON.stringify([row.projectId, file.path])
      const previous = files.get(key)
      const count = (previous?.count ?? 0) + file.changes
      changes += file.changes
      if (previous && previous.row.start > row.start) previous.count = count
      else files.set(key, { label: file.path, detail: row.project, count, row, step: file.last, errors: 0 })
    }
    for (const tool of row.tools) {
      if (tool.category === 'message') continue
      inferred += tool.inferred
      if (!tool.count) continue
      calls += tool.count
      errors += tool.errors
      retries += tool.retries
      const key = JSON.stringify([tool.category, tool.name])
      const previous = tools.get(key)
      const count = (previous?.count ?? 0) + tool.count
      const failures = (previous?.errors ?? 0) + tool.errors
      // Evidence for a failure takes precedence over a successful example.
      if (previous && (previous.errors || !tool.failed)) {
        previous.count = count
        previous.errors = failures
      } else
        tools.set(key, {
          label: tool.name,
          detail: tool.category,
          count,
          row,
          step: tool.failed ?? tool.first,
          errors: failures,
        })
    }
  }
  const tokens = sumKnown(rows, (row) => row.tokens)
  return {
    sessions: new Set(rows.map((r) => r.sessionId)).size,
    children: rows.filter((r) => r.parentId).length,
    input: sumKnown(rows, (row) => row.usage?.input),
    cached: sumKnown(rows, (row) => row.usage?.cached),
    cacheWrite: sumKnown(rows, (row) => row.usage?.cacheWrite),
    output: sumKnown(rows, (row) => row.usage?.output),
    reasoning: sumKnown(rows, (row) => row.usage?.reasoning),
    meanTokens: { ...tokens, total: tokens.known ? Math.round(tokens.total / tokens.known) : 0 },
    duration: sumKnown(rows, (row) =>
      row.start > 0 && row.end !== undefined ? row.end - row.start : undefined,
    ),
    tokens,
    calls,
    inferred,
    errors,
    retries,
    changes,
    files,
    tools,
  }
}

export function changesBetween(a: Map<string, Entry>, b: Map<string, Entry>) {
  return [...new Set([...a.keys(), ...b.keys()])]
    .map((key) => {
      const left = a.get(key),
        right = b.get(key)
      return { key, left, right, delta: (right?.count ?? 0) - (left?.count ?? 0) }
    })
    .sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta))
}
