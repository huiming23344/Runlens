import type { Activity } from './activity'

export type Rates = {
  input: string
  cached: string
  output: string
  write?: string
  write5m?: string
  write1h?: string
}
export type RateBook = ReadonlyMap<string, Rates>
export const emptyRates: Rates = { input: '', cached: '', output: '' }

// Prices are microdollars per million tokens. Multiplication by token
// counts therefore yields picodollars, avoiding threshold rounding errors.
export function micros(value: string): bigint | undefined {
  if (!/^(?:\d{1,9}(?:\.\d{0,6})?|\.\d{1,6})$/.test(value.trim())) return
  const [dollars, fraction = ''] = value.trim().split('.')
  return BigInt(dollars + fraction.padEnd(6, '0'))
}

const million = 1_000_000n
export function dollars(amount: bigint | undefined) {
  if (amount === undefined) return '未知'
  if (amount > 0n && amount < million) return '< $0.000001'
  const rounded = (amount + million / 2n) / million
  const fraction = String(rounded % million)
    .padStart(6, '0')
    .replace(/0+$/, '')
    .padEnd(2, '0')
  return '$' + (rounded / million).toLocaleString('en-US') + '.' + fraction
}

export function budgetProgress(value: string, total: bigint | undefined) {
  const amount = micros(value)
  if (amount === undefined || amount === 0n || total === undefined) return
  const cap = amount * million
  return {
    ratio: Number(total) / Number(cap),
    over: total > cap,
    gap: total > cap ? total - cap : cap - total,
  }
}

export const reasons = {
  active: '未确认结束',
  model: '模型未知',
  mixed: '混合模型缺少分项',
  usage: '用量缺失或不一致',
  price: '单价未填全',
  absent: '未匹配历史单价',
  time: '开始时间未知',
  write: '缺少缓存写入价',
  split: '缓存写入时长不完整或不一致',
}

function count(n?: number): n is number {
  return Number.isSafeInteger(n) && n !== undefined && n >= 0
}

export function tierKey(tier?: string) {
  return !tier || tier === 'default' || tier === 'standard' ? '' : tier
}
export function modelLabel(row: { model?: string; tier?: string }) {
  if (row.model === 'mixed') return 'mixed'
  const tier = tierKey(row.tier)
  return row.model ? (tier ? row.model + ' · ' + tier : row.model) : ''
}
export function estimate(row: Activity, rates?: Rates) {
  if (row.status === 'running' || row.status === 'unknown') return { reason: 'active' } as const
  if (row.model === 'mixed') return { reason: 'mixed' } as const
  if (!row.model) return { reason: 'model' } as const
  const { input, cached, output, reasoning, cacheWrite = 0 } = row.usage ?? {}
  if (
    !count(input) ||
    !count(cached) ||
    !count(output) ||
    !count(cacheWrite) ||
    cached + cacheWrite > input ||
    (reasoning !== undefined && (!count(reasoning) || reasoning > output)) ||
    (row.tokens !== undefined && (!count(row.tokens) || input + output !== row.tokens))
  )
    return { reason: 'usage' } as const
  const normalRate = micros(rates?.input ?? '')
  const cacheRate = micros(rates?.cached ?? '')
  const outputRate = micros(rates?.output ?? '')
  if (normalRate === undefined || cacheRate === undefined || outputRate === undefined)
    return { reason: 'price' } as const
  const { cacheWrite5m, cacheWrite1h } = row.usage ?? {}
  let writeCost = 0n
  if (rates?.write5m !== undefined || rates?.write1h !== undefined) {
    // Never assign an unknown duration to the cheaper tariff.
    if (cacheWrite || cacheWrite5m || cacheWrite1h) {
      if (!count(cacheWrite5m) || !count(cacheWrite1h) || cacheWrite5m + cacheWrite1h !== cacheWrite)
        return { reason: 'split' } as const
      const short = micros(rates.write5m ?? '')
      const long = micros(rates.write1h ?? '')
      if (short === undefined || long === undefined) return { reason: 'write' } as const
      writeCost = BigInt(cacheWrite5m) * short + BigInt(cacheWrite1h) * long
    }
  } else if (cacheWrite) {
    const writeRate = micros(rates?.write ?? '')
    if (writeRate === undefined) return { reason: 'write' } as const
    writeCost = BigInt(cacheWrite) * writeRate
  } else if (cacheWrite5m || cacheWrite1h) {
    return { reason: 'split' } as const
  }
  return {
    cost:
      BigInt(input - cached - cacheWrite) * normalRate +
      writeCost +
      BigInt(cached) * cacheRate +
      BigInt(output) * outputRate,
  }
}

export type Quote =
  | { cost: bigint; reason?: never; source?: 'logged' | 'custom' | 'reference'; effective?: string }
  | { cost?: never; reason: keyof typeof reasons; source?: never; effective?: never }
export function expenses(rows: Activity[], book: RateBook | ((row: Activity) => Quote)) {
  const groups = new Map<string, { name: string; total?: bigint; known: number; count: number }>()
  const excluded = new Map<keyof typeof reasons, number>()
  let total: bigint | undefined
  let known = 0
  const entries = rows.map((row) => {
    const name = modelLabel(row)
    const group = groups.get(name) ?? { name, count: 0, known: 0, total: undefined }
    group.count++
    const { cost, reason, source, effective }: Quote =
      typeof book === 'function' ? book(row) : estimate(row, book.get(name))
    if (reason) {
      excluded.set(reason, (excluded.get(reason) ?? 0) + 1)
    } else {
      group.known++
      group.total = (group.total ?? 0n) + cost
      known++
      total = (total ?? 0n) + cost
    }
    groups.set(name, group)
    return { row, cost, reason, source, effective }
  })
  return {
    entries,
    groups: [...groups.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    excluded,
    total,
    known,
  }
}
