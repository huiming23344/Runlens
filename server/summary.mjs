// The optional plugin may read counters only. Never spread a row, label or metadata
// into a response. Keep both the request options and the result schema closed.
const count = (n) => Number.isSafeInteger(n) && n >= 0
function validDate(ms) {
  if (!count(ms) || !ms) return false
  const year = new Date(ms).getFullYear()
  return year >= 1000 && year <= 9999
}

function totals(rows) {
  const result = {
    sessions: new Set(rows.map((row) => row.sessionId)).size,
    turns: rows.length,
    childTurns: 0,
    tokenTurns: 0,
    tokens: 0,
    calls: 0,
    errors: 0,
    retries: 0,
    inferred: 0,
    mcp: 0,
    web: 0,
    changes: 0,
  }
  for (const row of rows) {
    if (row.parentId) result.childTurns++
    if (count(row.tokens)) {
      result.tokenTurns++
      result.tokens += row.tokens
    }
    for (const tool of row.tools) {
      if (![tool.count, tool.errors, tool.retries, tool.inferred].every(count))
        throw Error('Invalid counters')
      result.calls += tool.count
      result.errors += tool.errors
      result.retries += tool.retries
      result.inferred += tool.inferred
      if (tool.category === 'mcp') result.mcp += tool.count
      if (tool.category === 'web') result.web += tool.count
    }
    for (const file of row.files) {
      if (!count(file.changes)) throw Error('Invalid counter')
      result.changes += file.changes
    }
  }
  if (!Object.values(result).every(count)) throw RangeError('Invalid sum')
  if (!result.tokenTurns) result.tokens = null
  return result
}

export function summarize(rows, days, now = new Date()) {
  const undated = rows.reduce((n, row) => n + Number(!validDate(row.start)), 0)
  if (days === 'all') return { undated, current: totals(rows), previous: null }
  // Advance by local calendar days, including across a daylight saving transition.
  const midnight = (offset) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset).getTime()
  const next = midnight(1)
  const current = midnight(1 - Number(days))
  const previous = midnight(1 - 2 * Number(days))
  const period = (from, to) =>
    totals(rows.filter((row) => validDate(row.start) && row.start >= from && row.start < to))
  return { undated, current: period(current, next), previous: period(previous, current) }
}

export function summaryResponse(params, demo, ready, activity, reply, status) {
  const source = params.get('source')
  const days = params.get('days')
  const requested = params.get('agent')
  if (
    params.size !== (requested === null ? 2 : 3) ||
    ![null, 'codex', 'claude', 'all'].includes(requested) ||
    !['demo', 'local'].includes(source) ||
    !['all', '1', '7', '30'].includes(days)
  )
    return reply(400, '{}')
  if (source !== (demo ? 'demo' : 'local')) return reply(409, '{}')
  // Old clients only requested Codex. Enabling Claude in the web app must
  // never silently broaden a private report sent to another process.
  const agent = requested ?? (demo ? 'all' : 'codex')
  if (status && agent !== 'all' && !status.some((s) => s.source === agent)) return reply(422, '{}')
  if (!ready) return reply(503, '{}')
  try {
    const { rows } = JSON.parse(activity(false))
    const scope = agent === 'all' ? rows : rows.filter((row) => (row.source ?? 'codex') === agent)
    return reply(
      200,
      JSON.stringify({ source, days, ...(requested ? { agent } : {}), ...summarize(scope, days) }),
    )
  } catch {
    return reply(503, '{}')
  }
}
