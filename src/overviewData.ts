import type { Activity } from './activity'
export type Metric = 'turns' | 'tokens' | 'errors'
export const errors = (row: Activity) => row.tools.reduce((total, tool) => total + tool.errors, 0)
export function sum(rows: Activity[], take: (row: Activity) => number | undefined) {
  let count = 0,
    value = 0
  for (const row of rows) {
    const n = take(row)
    if (n !== undefined) {
      count++
      value += n
    }
  }
  return { count, value: count ? value : undefined }
}
export function amount(rows: Activity[], metric: Metric) {
  if (metric === 'turns') return rows.length
  if (metric === 'tokens') return sum(rows, (row) => row.tokens).value
  return rows.reduce((total, row) => total + errors(row), 0)
}
// Convert local calendar dates to consecutive day numbers even across daylight saving changes.
const dayMs = 86400000
function localDay(ms: number) {
  const d = new Date(ms)
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / dayMs
}
function dateKey(i: number) {
  return new Date(i * dayMs).toISOString().slice(0, 10)
}
export const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
function hourly(dated: Activity[]) {
  const groups = Array.from({ length: 168 }, (_, index) => {
    const hour = String(index % 24).padStart(2, '0')
    return {
      key: 'hour-' + index,
      name: weekdays[Math.floor(index / 24)] + ' ' + hour + ':00–' + hour + ':59',
      tasks: [] as Activity[],
    }
  })
  // Group repeated local wall-clock hours (including the daylight saving fold).
  for (const row of dated) {
    const local = new Date(row.start)
    groups[((local.getDay() + 6) % 7) * 24 + local.getHours()].tasks.push(row)
  }
  return { groups, step: 1 }
}
function daily(dated: Activity[]) {
  let first = Infinity,
    last = -Infinity
  const days = dated.map((r) => localDay(r.start))
  for (const day of days) {
    first = Math.min(first, day)
    last = Math.max(last, day)
  }
  const step = Math.max(1, Math.ceil((last - first + 1) / 24))
  const groups = Array.from({ length: dated.length ? Math.floor((last - first) / step) + 1 : 0 }, (_, i) => {
    const start = first + i * step
    const end = Math.min(start + step - 1, last)
    return {
      key: dateKey(start) + '/' + dateKey(end),
      name: dateKey(start) + (end > start ? ' 至 ' + dateKey(end) : ''),
      tasks: [] as Activity[],
    }
  })
  dated.forEach((row, i) => groups[Math.floor((days[i] - first) / step)].tasks.push(row))
  return { groups, step }
}
export function intervals(rows: Activity[], metric: Metric, heat = false) {
  const dated = rows.filter((r) => r.start > 0 && Number.isFinite(new Date(r.start).getTime()))
  const { groups, step } = heat ? hourly(dated) : daily(dated)
  const bins = groups.map((g) => {
    const main = g.tasks.filter((row) => !row.parentId)
    const child = g.tasks.filter((row) => row.parentId)
    return {
      ...g,
      total: amount(g.tasks, metric),
      main: main.length ? amount(main, metric) : 0,
      child: child.length ? amount(child, metric) : 0,
      coverage: sum(g.tasks, (r) => r.tokens).count,
    }
  })
  return { bins, step, missing: rows.length - dated.length }
}
