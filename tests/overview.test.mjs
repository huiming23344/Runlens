import test from 'node:test'
import assert from 'node:assert/strict'
import { intervals, sourceGroups, sourceSummary, tokenFields } from '../src/overviewData.ts'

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

test('source and model drill-down separates providers but retains legacy Codex records', () => {
  const samples = [
    { model: 'one', tokens: 10, files: [{ changes: 3 }], tools: [{ errors: 2 }] },
    { source: 'codex', model: 'two', parentId: 'main', tools: [], files: [] },
    { source: 'claude', model: 'one', tokens: 20, tools: [], files: [] },
  ]
  const groups = sourceGroups(samples)
  assert.deepEqual(
    groups.map((group) => group.key),
    ['codex', 'claude'],
  )
  const codex = groups[0]
  assert.deepEqual(codex.usage, { value: 10, count: 1 })
  assert.equal(codex.changes, 3)
  assert.equal(codex.children, 1)
  assert.equal(codex.failures, 2)
  assert.deepEqual(
    sourceGroups(codex.tasks, true).map((group) => group.tasks),
    [[samples[0]], [samples[1]]],
  )
  assert.equal(groups[1].usage.value, 20)
})
test('output rate is weighted by measured request duration and skips unusable observations', () => {
  const samples = [
    { measuredOutput: 100, outputMs: 500 },
    { measuredOutput: 400, outputMs: 4500 },
    { measuredOutput: 99, outputMs: 0 },
    { measuredOutput: -1, outputMs: 2000 },
    { outputMs: 500 },
    { measuredOutput: 600 },
  ].map((row) => ({ ...row, tools: [], files: [] }))
  assert.equal(sourceSummary(samples).measured, 2)
  assert.equal(sourceSummary(samples).rate, 100)
  assert.equal(sourceSummary(samples.slice(2)).rate, undefined)
  assert.equal(sourceSummary([{ measuredOutput: 0, outputMs: 500, tools: [], files: [] }]).rate, 0)
})

test('cache reads and writes remain input subsets with independent coverage', () => {
  const samples = [
    { source: 'codex', usage: { input: 100, cached: 40, output: 20, reasoning: 5 } },
    { source: 'claude', usage: { input: 150, cached: 20, cacheWrite: 30, output: 40 } },
  ]
  const fields = tokenFields(samples)
  assert.deepEqual(
    fields.map(({ key, count, value }) => [key, count, value]),
    [
      ['input', 2, 250],
      ['cached', 2, 60],
      ['cacheWrite', 1, 30],
      ['output', 2, 60],
      ['reasoning', 1, 5],
    ],
  )
  assert.equal(tokenFields(samples.slice(0, 1)).find((f) => f.key === 'cacheWrite').value, undefined)
})
