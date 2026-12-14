import { estimate, type Quote, micros, type Rates, tierKey } from './budgetData.ts'
import type { Activity } from './activity.ts'

export type Price = Rates & { model: string; effective: string; tier?: string }
export const maxBytes = 256 * 1024
const maxRows = 500
const format = 'runlens.prices.v1'
const unit = 'USD/1M'
export const storageKey = (demo: boolean) => (demo ? 'runlens.demo.prices' : 'runlens.prices')
const encoder = new TextEncoder()
const groupKey = (model: string, tier?: string) => JSON.stringify([model, tierKey(tier)])
const priceKey = (price: Price) => groupKey(price.model, price.tier) + '@' + price.effective

function fields(value: unknown, names: string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === names.length &&
    names.every((k) => Object.hasOwn(value, k))
  )
}

function validRate(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length <= 16 && value.trim() === value && micros(value) !== undefined
  )
}

function parsePrice(value: unknown): Price {
  const optional =
    typeof value === 'object' && value ? ['tier', 'write'].filter((k) => Object.hasOwn(value, k)) : []
  if (!fields(value, ['model', 'effective', 'input', 'cached', 'output', ...optional]))
    throw Error('价格条目字段不匹配。')
  const { model, effective, input, cached, output, tier, write } = value
  if (tier !== undefined && (typeof tier !== 'string' || !/^[a-zA-Z0-9._-]{1,48}$/.test(tier)))
    throw Error('档位请使用字母、数字或 . _ -。')
  if (write !== undefined && !validRate(write)) throw Error('请检查缓存写入单价。')
  if (
    typeof model !== 'string' ||
    !/^[\p{L}\p{N}][\p{L}\p{N}._:+\/-]{0,119}$/u.test(model) ||
    model.includes('..') ||
    model.includes('//')
  )
    throw Error('模型名请用 1 到 120 个字母、数字或常用模型符号，以字母或数字开头。')
  if (
    typeof effective !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/.test(effective) ||
    !(Date.parse(effective) > 0) ||
    new Date(effective).toISOString() !== effective
  )
    throw Error('请填写有效的生效时间，精确到分钟。')
  if (!validRate(input) || !validRate(cached) || !validRate(output))
    throw Error('请填写完整的非负价格，免费项填 0。')
  return {
    model,
    effective,
    input,
    cached,
    output,
    ...(tierKey(tier) ? { tier } : {}),
    ...(write ? { write } : {}),
  }
}

function validate(prices: unknown[]): Price[] {
  if (prices.length > maxRows) throw Error('最多支持 500 个价格版本。')
  const entries = prices.map(parsePrice)
  if (new Set(entries.map(priceKey)).size !== entries.length)
    throw Error('同一模型在该时刻已有价格版本，请检查重复项。')
  return entries.sort((a, b) => b.effective.localeCompare(a.effective) || a.model.localeCompare(b.model))
}

export function readPrices(text: string): Price[] {
  if (text.length > maxBytes || encoder.encode(text).length > maxBytes)
    throw Error('价格表不能超过 256 KiB。')
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw Error('请选择有效的 JSON 价格表。')
  }
  if (
    !fields(value, ['format', 'unit', 'entries']) ||
    value.format !== format ||
    value.unit !== unit ||
    !Array.isArray(value.entries)
  )
    throw Error('请使用 Runlens 导出的美元价格表格式。')
  return validate(value.entries)
}

export function writePrices(prices: Price[]) {
  const result = JSON.stringify({ format, unit, entries: validate(prices) }, null, 2)
  if (encoder.encode(result).length > maxBytes) throw Error('价格表不能超过 256 KiB。')
  return result
}

// Imported versions can never silently change an existing price.
export function mergePrices(existing: Price[], imported: Price[]) {
  const entries = new Map(existing.map((v) => [priceKey(v), v]))
  for (const item of imported) {
    const previous = entries.get(priceKey(item))
    if (
      previous &&
      (previous.input !== item.input ||
        previous.cached !== item.cached ||
        previous.output !== item.output ||
        previous.write !== item.write)
    )
      throw Error('导入版本与现有价格冲突，请先核对并手动处理同一生效时间的价格。')
    entries.set(priceKey(item), item)
  }
  return validate([...entries.values()])
}

// The native local time picker uses minutes. Reject invalid calendar days
// or nonexistent local times rather than normalising into another version.
export function localToIso(value: string) {
  const date = new Date(value)
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value) ||
    !Number.isFinite(date.getTime()) ||
    localTime(date) !== value
  )
    throw Error('请选择有效的本地生效时间。')
  return date.toISOString()
}

export function localTime(date: Date) {
  const timezoneOffset = date.getTimezoneOffset() * 60000
  return new Date(date.getTime() - timezoneOffset).toISOString().slice(0, 16)
}

export function lookup(prices: Price[]) {
  const byModel = new Map<string, Price[]>()
  for (const price of prices) {
    const versions = byModel.get(groupKey(price.model, price.tier)) ?? []
    versions.push(price)
    byModel.set(groupKey(price.model, price.tier), versions)
  }
  for (const group of byModel.values()) group.sort((a, b) => a.effective.localeCompare(b.effective))
  return (row: Activity) => {
    const group = row.model && byModel.get(groupKey(row.model, row.tier))
    if (!group || !Number.isSafeInteger(row.start) || row.start <= 0 || row.start > 8.64e15) return
    const at = new Date(row.start).toISOString()
    let lo = 0,
      hi = group.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (group[mid].effective <= at) lo = mid + 1
      else hi = mid
    }
    return group[lo - 1]
  }
}

export function compareCoverage(
  entries: { row: Activity; cost?: bigint }[],
  manual: Map<Activity, bigint | undefined>,
) {
  let known = 0,
    actual = 0n,
    trial = 0n
  for (const { row, cost } of entries) {
    const value = manual.get(row)
    if (value === undefined || cost === undefined) continue
    actual += cost
    trial += value
    known++
  }
  return {
    known,
    actual: known ? actual : undefined,
    trial: known ? trial : undefined,
    delta: known ? actual - trial : undefined,
  }
}

export function historicalQuotes(prices: Price[], reference: Price[]) {
  const custom = lookup(prices)
  const fallback = lookup(reference)
  return (row: Activity): Quote => {
    if (row.status === 'running' || row.status === 'unknown') return { reason: 'active' }
    const usd = row.costUsd
    if (!row.costPartial && typeof usd === 'number' && usd >= 0 && Number.isFinite(usd * 1e12)) {
      return { cost: BigInt(Math.round(usd * 1e12)), source: 'logged' }
    }
    const current = custom(row)
    const selected = current ?? fallback(row)
    const result = estimate(row, selected)
    if (result.reason === 'price') return { reason: row.start ? 'absent' : 'time' }
    if (result.reason) return result
    return { cost: result.cost, source: current ? 'custom' : 'reference', effective: selected?.effective }
  }
}

export function windowCost(entries: { row: Activity; cost?: bigint }[], days: number, now: number) {
  const from = new Date(now)
  from.setHours(0, 0, 0, 0)
  const until = new Date(from)
  until.setDate(until.getDate() + 1)
  from.setDate(from.getDate() - days + 1)
  let known = 0,
    count = 0,
    total: bigint | undefined
  for (const { row, cost } of entries) {
    if (!(row.start >= from.getTime() && row.start < until.getTime())) continue
    count++
    if (cost === undefined) continue
    total = (total ?? 0n) + cost
    known++
  }
  return { count, known, total }
}
