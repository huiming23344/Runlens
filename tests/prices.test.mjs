import test from 'node:test'
import assert from 'node:assert/strict'
import {
  historicalQuotes,
  compareCoverage,
  localToIso,
  localTime,
  readPrices,
  writePrices,
  mergePrices,
  maxBytes,
  storageKey,
  windowCost,
} from '../src/prices.ts'
import { expenses } from '../src/budgetData.ts'

const price = {
  model: 'sample',
  effective: '2026-01-01T00:00:00.000Z',
  input: '1',
  cached: '0.2',
  output: '2',
}
const next = { ...price, effective: '2026-02-01T00:00:00.000Z', input: '3' }
const reference = { ...price, effective: '2025-12-01T00:00:00.000Z', input: '0.5' }
const row = {
  status: 'success',
  model: 'sample',
  start: Date.parse(price.effective),
  tokens: 120,
  usage: { input: 100, cached: 40, output: 20, reasoning: 5 },
}

test('price lookup requires exact model and uses the latest active version at the start of each round', () => {
  const quote = historicalQuotes([next, price], [reference])
  assert.equal(quote(row).cost, 108000000n)
  assert.equal(quote({ ...row, start: Date.parse(next.effective) }).cost, 228000000n)
  assert.equal(quote({ ...row, start: Date.parse(next.effective) - 1 }).cost, 108000000n)
  assert.equal(quote({ ...row, start: row.start - 1 }).source, 'reference')
  assert.equal(quote({ ...row, start: Date.parse(reference.effective) - 1 }).reason, 'absent')
  assert.equal(quote({ ...row, start: 0 }).reason, 'time')
  assert.equal(quote({ ...row, model: 'Sample' }).reason, 'absent')
  assert.equal(quote({ ...row, model: 'sample-2026' }).reason, 'absent')
  assert.equal(quote({ ...row, usage: {} }).reason, 'usage')
})

test('complete recorded amounts override all rates, partial amounts never stack or stand alone', () => {
  const quote = historicalQuotes([price], [reference])
  assert.equal(quote({ ...row, costUsd: 0, model: undefined }).cost, 0n)
  assert.equal(quote({ ...row, costUsd: 0.00123 }).cost, 1230000000n)
  assert.equal(quote({ ...row, costUsd: 0.00123, costPartial: true }).cost, 108000000n)
  assert.equal(quote({ ...row, costUsd: 0.00123, costPartial: true, model: 'missing' }).reason, 'absent')
  assert.equal(quote({ ...row, status: 'running', costUsd: 0.00123 }).reason, 'active')
  assert.equal(quote({ ...row, costUsd: -5 }).source, 'custom')
  const missing = { ...row, model: 'missing' }
  const manual = expenses(
    [row, missing],
    new Map([
      ['sample', next],
      ['missing', price],
    ]),
  )
  const historic = expenses([row, missing], quote)
  assert.equal(historic.known, 1)
  assert.equal(historic.entries[0].effective, price.effective)
  const compare = compareCoverage(historic.entries, new Map(manual.entries.map((e) => [e.row, e.cost])))
  assert.deepEqual(compare, { known: 1, actual: 108000000n, trial: 228000000n, delta: -120000000n })
  assert.equal(compareCoverage(historic.entries, new Map()).delta, undefined)
})

test('JSON import validates schema, model, rates, unit, timestamps, duplicates and size; conflicts never overwrite', () => {
  const data = writePrices([price, next])
  assert.deepEqual(readPrices(data), [next, price])
  assert.deepEqual(mergePrices([price], [price, next]), [next, price])
  assert.throws(() => mergePrices([price], [{ ...price, input: '0' }]))
  assert.throws(() => readPrices(data.replace('USD/1M', 'USD/1K')))
  assert.throws(() => readPrices('x'.repeat(maxBytes + 1)))
  assert.throws(() => readPrices('{"__proto__":{}}'))
  assert.throws(() => writePrices([price, price]))
  for (const item of [
    { model: 'invalid\ntext' },
    { model: '=bad' },
    { model: 'a/../b' },
    { prompt: 'hidden' },
    { input: -1 },
    { cached: '-1' },
    { output: '1e3' },
    { effective: '2026-02-30T00:00:00.000Z' },
  ]) {
    assert.throws(() => readPrices(JSON.stringify({ ...JSON.parse(data), entries: [{ ...price, ...item }] })))
  }
  assert.notEqual(storageKey(true), storageKey(false))
})

test('day and rolling week intersect the filtered selection and use inclusive local dates', () => {
  const now = new Date(2026, 2, 9, 8).getTime()
  const entries = [2, 3, 8, 9, 10].map((n, i) => ({
    row: { start: new Date(2026, 2, n).getTime() },
    cost: BigInt(i + 1),
  }))
  entries.push({ row: { start: now } })
  assert.deepEqual(windowCost(entries, 1, now), { count: 2, known: 1, total: 4n })
  assert.deepEqual(windowCost(entries, 7, now), { count: 4, known: 3, total: 9n })
  assert.deepEqual(windowCost([], 1, now), { count: 0, known: 0, total: undefined })
  assert.equal(localTime(new Date(localToIso('2026-03-01T00:00'))), '2026-03-01T00:00')
  assert.throws(() => localToIso('2026-02-30T00:00'))
})

test('service tiers use exact keys and ordinary rates never apply to nonstandard tiers', () => {
  const premium = { ...price, tier: 'priority', input: '4' }
  const mixed = readPrices(writePrices([premium, price]))
  const historical = historicalQuotes(mixed, [reference])
  for (const tier of ['standard', 'default', undefined])
    assert.equal(historical({ ...row, tier }).cost, 108000000n)
  assert.equal(historical({ ...row, tier: 'priority' }).cost, 288000000n)
  assert.equal(historical({ ...row, tier: 'auto' }).reason, 'absent')
  assert.equal(historical({ ...row, tier: 'Priority' }).reason, 'absent')
  assert.equal(expenses([row, { ...row, tier: 'priority' }], new Map([['sample', price]])).known, 1)
  assert.throws(() => writePrices([price, { ...price, tier: 'default' }]))
})

test('cache writes replace ordinary input charges and require an explicit write rate', () => {
  const writeRow = { ...row, usage: { ...row.usage, cacheWrite: 10 } }
  const quote = historicalQuotes(readPrices(writePrices([{ ...price, write: '3' }])), [])
  assert.equal(historicalQuotes([price], [])(writeRow).reason, 'write')
  assert.equal(quote(writeRow).cost, 128000000n)
  assert.equal(quote({ ...row, usage: { ...row.usage, cacheWrite: 80 } }).reason, 'usage')
  assert.throws(() => mergePrices([price], [{ ...price, write: '3' }]))
})

test('built-in cache creation prices require matching 5-minute and 1-hour totals, while custom rates bill all writes alike', () => {
  const dual = { ...price, write5m: '2', write1h: '4' }
  const quote = historicalQuotes([], [dual])
  const write = { cacheWrite: 10, cacheWrite5m: 6, cacheWrite1h: 4 }
  const withWrite = (fields) => ({ ...row, usage: { ...row.usage, ...fields } })
  assert.equal(quote(withWrite(write)).cost, 126000000n)
  assert.equal(quote(withWrite({ ...write, cacheWrite1h: 10, cacheWrite5m: 0 })).cost, 138000000n)
  assert.equal(quote(row).cost, 108000000n)
  for (const bad of [
    { cacheWrite: 10 },
    { cacheWrite: 10, cacheWrite5m: 10 },
    { ...write, cacheWrite1h: -2 },
    { ...write, cacheWrite: 0 },
    { ...write, cacheWrite: 9 },
    { cacheWrite5m: 2 },
  ]) {
    assert.equal(quote(withWrite(bad)).reason, 'split')
  }
  const custom = historicalQuotes([{ ...price, write: '3' }], [dual])
  assert.equal(custom(withWrite(write)).cost, 128000000n)
  assert.equal(custom(withWrite({ cacheWrite: 10 })).cost, 128000000n)
  assert.throws(() => writePrices([dual]))
})

test('mixed-model tasks preserve complete recorded amounts without applying model rates', () => {
  const mixed = { ...row, model: 'mixed' }
  const quote = historicalQuotes([{ ...price, model: 'mixed' }], [reference])
  assert.equal(quote(mixed).reason, 'mixed')
  assert.equal(quote({ ...mixed, costUsd: 1.5 }).cost, 1500000000000n)
  assert.equal(quote({ ...mixed, costUsd: 1.5, costPartial: true }).reason, 'mixed')
  assert.equal(expenses([mixed], new Map([['mixed', price]])).known, 0)
})
