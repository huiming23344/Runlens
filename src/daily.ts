import type { Activity } from './activity'

function localDay(start: number) {
  if (!Number.isSafeInteger(start) || start <= 0) return ''
  const d = new Date(start)
  const y = d.getFullYear()
  if (!(y >= 1000 && y <= 9999)) return ''
  return [y, d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
}

function count(value?: number): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0
}

function measured(rows: Activity[], get: (row: Activity) => number | undefined) {
  let total = 0n
  let known = 0
  for (const row of rows) {
    const value = get(row)
    if (!count(value)) continue
    total += BigInt(value)
    known++
  }
  return [known ? total : '', known]
}

const headers = [
  '本地开始日',
  '会话数',
  '轮次数',
  '主会话轮数',
  '子代理轮数',
  '轮耗时合计毫秒',
  '耗时已知轮数',
  'Token 总量',
  'Token 已知轮数',
  '输入 Token',
  '输入已知轮数',
  '其中缓存输入 Token',
  '缓存已知轮数',
  '输出 Token',
  '输出已知轮数',
  '其中推理 Token',
  '推理已知轮数',
  '工具调用次数',
  '其中失败次数',
  '其中疑似重试次数',
  '其中 MCP 次数',
  '其中网页工具次数',
  '另计推断操作数',
  '成功文件改动次数',
]

function totals(day: string, rows: Activity[]) {
  const children = rows.filter((r) => r.parentId).length
  let calls = 0n,
    errors = 0n,
    retries = 0n,
    mcp = 0n,
    web = 0n,
    inferred = 0n,
    changes = 0n
  const n = (v: number) => (count(v) ? BigInt(v) : 0n)
  for (const row of rows) {
    for (const t of row.tools) {
      calls += n(t.count)
      errors += n(t.errors)
      retries += n(t.retries)
      inferred += n(t.inferred)
      if (t.category === 'mcp') mcp += n(t.count)
      if (t.category === 'web') web += n(t.count)
    }
    for (const f of row.files) changes += n(f.changes)
  }
  return [
    day,
    new Set(rows.map((r) => r.sessionId)).size,
    rows.length,
    rows.length - children,
    children,
    ...measured(rows, (r) => (day && count(r.end) ? r.end - r.start : undefined)),
    ...measured(rows, (r) => r.tokens),
    ...measured(rows, (r) => r.usage?.input),
    ...measured(rows, (r) => r.usage?.cached),
    ...measured(rows, (r) => r.usage?.output),
    ...measured(rows, (r) => r.usage?.reasoning),
    calls,
    errors,
    retries,
    mcp,
    web,
    inferred,
    changes,
  ]
}

// Only static labels, local dates and non-negative integers reach the CSV.
// Never interpolate a log field, even when it appears to be numeric.
export function dailyCsv(rows: Activity[]): string {
  const days = new Map<string, Activity[]>()
  for (const row of rows) {
    const day = localDay(row.start)
    const bucket = days.get(day)
    if (bucket) bucket.push(row)
    else days.set(day, [row])
  }
  const lines = [headers.join(',')]
  for (const day of [...days.keys()].sort()) {
    if (day) lines.push(totals(day, days.get(day)!).join(','))
  }
  const missing = days.get('')
  if (missing) lines.push(totals('', missing).join(','))
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}
