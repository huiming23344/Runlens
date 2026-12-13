import assert from 'node:assert/strict'
import { test } from 'node:test'
import { budgetProgress, dollars, estimate, expenses, micros } from '../src/budgetData.ts'
const row = {
  model: 'test',
  status: 'success',
  tokens: 120,
  usage: { input: 100, cached: 40, output: 20, reasoning: 5 },
}
const rates = { input: '2', cached: '1', output: '3' }
const zero = { input: '0', cached: '0', output: '0' }

test('synthetic model rates bill ordinary input, cached input and output once each', () => {
  const { cost } = estimate(row, rates)
  assert.equal(cost, 220000000n)
  assert.equal(dollars(cost), '$0.00022')
  assert.equal(dollars(estimate(row, zero).cost), '$0.00')
  assert.equal(estimate(row, { ...rates, cached: '' }).reason, 'price')
  assert.equal(estimate({ ...row, status: 'running' }, rates).reason, 'active')
  assert.equal(estimate({ ...row, status: 'unknown' }, rates).reason, 'active')
  assert.equal(estimate({ ...row, model: undefined }, rates).reason, 'model')
})

test('missing and contradictory counts stay out of the priced subtotal', () => {
  for (const usage of [
    { cached: undefined },
    { cached: 101 },
    { output: 21 },
    { reasoning: 23 },
    { input: -1 },
    { cached: 0.01 },
  ]) {
    assert.equal(estimate({ ...row, usage: { ...row.usage, ...usage } }, rates).reason, 'usage')
  }
  const rows = [row, { ...row, model: 'new' }, { ...row, status: 'running' }, { ...row, status: 'error' }]
  const result = expenses(rows, new Map([['test', rates]]))
  assert.equal(result.known, 2)
  assert.equal(result.total, 440000000n)
  assert.equal(result.groups[0].count, 3)
  assert.equal(result.groups[1].total, undefined)
  assert.equal(result.excluded.get('price'), 1)
  assert.equal(result.excluded.get('active'), 1)
  assert.equal(dollars(expenses(rows, new Map()).total), '未知')
})

test('blank rates are distinct from zero and budget thresholds use unrounded amounts', () => {
  for (const value of ['1e3', '-1', '0.0000001', '', ' ', '-0', 'NaN', 'Infinity', '12,34'])
    assert.equal(micros(value), undefined)
  assert.equal(micros('.000001'), 1n)
  assert.equal(budgetProgress('0', 0n), undefined)
  assert.equal(budgetProgress('1', undefined), undefined)
  assert.equal(budgetProgress('1', 1_000_000_000_000n).over, false)
  const high = budgetProgress('1', 1_000_000_000_001n)
  assert.equal(high.over, true)
  assert.equal(dollars(high.gap), '< $0.000001')
})
