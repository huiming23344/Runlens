import test from 'node:test'
import assert from 'node:assert/strict'
import { intervals } from '../src/overviewData.ts'

const row = (start, tokens, errors = 0, parentId) => ({ start, tokens, tools: [{ errors }], parentId })
const monday = new Date(2026, 5, 15, 0, 0).getTime()
const rows = [
  row(new Date(2026, 5, 14, 23, 59).getTime(), 0),
  row(monday, 100, 1),
  row(new Date(2026, 5, 22, 0, 59).getTime(), 50, 2, 'parent'),
  row(new Date(2026, 5, 29, 0, 1).getTime(), undefined),
  row(new Date(2026, 5, 29, 1).getTime(), undefined),
  row(0, 50),
  row(NaN, 90),
]
test('heatmap follows browser local weekdays and hour boundaries while skipping absent dates', () => {
  const { bins, missing } = intervals(rows, 'turns', true)
  assert.equal(bins.length, 168)
  assert.equal(bins[167].name, '周日 23:00–23:59')
  assert.equal(bins[167].total, 1)
  assert.equal(bins[0].name, '周一 00:00–00:59')
  assert.deepEqual(bins[0].tasks, rows.slice(1, 4))
  assert.equal(bins[0].child, 1)
  assert.equal(bins[1].total, 1)
  assert.equal(missing, 2)
})
test('heatmap preserves partial Token coverage, zero, unavailable and empty cells', () => {
  const { bins } = intervals(rows, 'tokens', true)
  assert.equal(bins[0].total, 150)
  assert.equal(bins[0].coverage, 2)
  assert.equal(bins[167].total, 0)
  assert.equal(bins[1].total, undefined)
  assert.equal(bins[1].tasks.length, 1)
  assert.equal(bins[2].tasks.length, 0)
})
test('switching activity and failure charts preserves totals and drill-down tasks', () => {
  for (const metric of ['turns', 'tokens', 'errors']) {
    const daily = intervals(rows, metric)
    const hourly = intervals(rows, metric, true)
    const total = ({ bins }) => bins.reduce((sum, bin) => sum + (bin.total ?? 0), 0)
    assert.equal(total(daily), total(hourly))
    if (metric === 'errors') assert.equal(hourly.bins[0].total, 3)
  }
})
