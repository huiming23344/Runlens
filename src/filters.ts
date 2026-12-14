import type { Activity } from './activity'
export type Filters = {
  source: string
  label: string
  project: string
  role: string
  model: string
  period: string
  from: string
  to: string
  condition: string
}
export const initial: Filters = {
  source: '',
  label: '',
  project: '',
  role: '',
  model: '',
  period: '',
  from: '',
  to: '',
  condition: '',
}

// Boundaries are local dates, including both endpoints. DST can change day length.
export function dateFilter(filters: Filters, now: number) {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  const tomorrow = new Date(start)
  tomorrow.setDate(tomorrow.getDate() + 1)
  if (!filters.period) return [0, Infinity]
  if (filters.period === 'custom') {
    const from = filters.from ? new Date(filters.from + 'T00:00:00').getTime() : 1
    const to = filters.to ? new Date(filters.to + 'T00:00:00') : null
    if (to) to.setDate(to.getDate() + 1)
    return [from, to?.getTime() ?? Infinity]
  }
  start.setDate(start.getDate() + 1 - Number(filters.period))
  return [start.getTime(), tomorrow.getTime()]
}
export function filterActivity(
  rows: Activity[],
  filters: Filters,
  now: number,
  labelIds?: (sessionId: string, turnId: string) => string[],
) {
  const [start, end] = dateFilter(filters, now)
  const { project, model, role, condition } = filters
  return rows.filter((row) => {
    if (filters.source && filters.source !== (row.source || 'codex')) return false
    if (project && project !== row.projectId) return false
    if (model && model !== (row.model || '未知模型')) return false
    if (role && Boolean(row.parentId) !== (role === 'child')) return false
    if (filters.period && (!row.start || row.start < start || row.start >= end)) return false
    if (filters.label && !labelIds?.(row.sessionId, row.turnId).includes(filters.label)) return false
    if (!condition) return true
    if (condition === 'retry') return row.tools.some((tool) => tool.retries)
    if (condition === 'errors') return row.tools.some((tool) => tool.errors)
    if (condition === 'changes') return row.files.length > 0
    if (condition === 'external')
      return row.tools.some((tool) => tool.count > 0 && ['web', 'mcp'].includes(tool.category))
    return row.status === condition
  })
}
