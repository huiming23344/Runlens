import test from 'node:test'
import assert from 'node:assert/strict'
import { createDiagnostics } from '../server/diagnostics.mjs'

const sample = (rows) => {
  const body = Buffer.from(JSON.stringify({ rows }))
  return { files: 5, indexed: 4, ready: false, demo: false, activity: () => body }
}
test('diagnostics return numerical aggregates only, separating wall throughput from measured request time', () => {
  const now = Date.now()
  const first = sample([
    {
      end: now - 5000,
      tokens: 120,
      measuredOutput: 20,
      outputMs: 500,
      prompt: 'SENSITIVE',
      sessionId: 'SENSITIVE',
    },
    { end: now - 30000, tokens: 180, measuredOutput: 30, outputMs: 1500, tools: [{ name: 'SENSITIVE' }] },
    { end: now - 90000, tokens: 200, usage: { output: 100 } },
    { start: now - 40000, tokens: 400 },
    { end: now + 60000, tokens: 400 },
    { end: now - 20000, outputMs: 0, measuredOutput: 700 },
  ])
  const read = createDiagnostics()
  const result = read(first)
  assert.ok(!JSON.stringify(result).includes('SENSITIVE'))
  assert.equal(result.rssBytes > 0, true)
  assert.equal(result.ready, false)
  assert.equal(result.files, 5)
  assert.equal(result.indexed, 4)
  assert.deepEqual(result.windows[0], {
    minutes: 1,
    turns: 3,
    known: 2,
    measured: 2,
    inferred: 0,
    inferredOutput: null,
    inferredMs: null,
    inferredRate: null,
    tokens: 300,
    throughput: 5,
    measuredOutput: 50,
    outputMs: 2000,
    outputRate: 25,
  })
  assert.deepEqual(
    result.windows.map((w) => w.minutes),
    [1, 5, 15, 30],
  )
  assert.equal(result.windows[1].tokens, 500)
  assert.equal(result.windows[1].measuredOutput, 50)
  assert.deepEqual(read(first).windows, result.windows)
  assert.equal(read(sample([])).windows[0].throughput, null)
})
test('diagnostics preserve unknown rates and distinguish known zero output', () => {
  const read = createDiagnostics()
  const end = Date.now() - 1000
  const unknown = read(
    sample([
      { end, usage: { output: 100 }, tokens: -10 },
      { end, outputMs: 20 },
    ]),
  )
  assert.equal(unknown.windows[0].throughput, null)
  assert.equal(unknown.windows[0].outputRate, null)
  const zero = read(sample([{ end, tokens: 0, measuredOutput: 0, outputMs: 300 }]))
  assert.equal(zero.windows[0].throughput, 0)
  assert.equal(zero.windows[0].outputRate, 0)
})

test('CPU uses process time over an observed interval and reuses short samples', async () => {
  const read = createDiagnostics()
  const source = sample([])
  await new Promise((resolve) => setTimeout(resolve, 510))
  const report = read(source)
  assert.ok(report.sampleMs >= 500)
  assert.ok(Number.isFinite(report.cpuPercent) && report.cpuPercent >= 0)
  assert.equal(read(source).sampleMs, report.sampleMs)
})

test('inferred Codex intervals remain separate from known request durations within the same turn', () => {
  const end = Date.now() - 1000
  const result = createDiagnostics()(
    sample([
      { end, tokens: 100, measuredOutput: 20, outputMs: 500, inferredOutput: 10, inferredMs: 1000 },
      { end, tokens: 200, inferredOutput: 90, inferredMs: 3000 },
      { end, inferredOutput: 300, inferredMs: 0 },
      { end, inferredOutput: 150 },
      { end, inferredOutput: -1, inferredMs: 800 },
      { end: end - 120000, inferredOutput: 60, inferredMs: 4000 },
    ]),
  )
  const minute = result.windows[0]
  assert.equal(minute.throughput, 5)
  assert.equal(minute.measured, 1)
  assert.equal(minute.outputRate, 40)
  assert.equal(minute.inferred, 2)
  assert.equal(minute.inferredOutput, 100)
  assert.equal(minute.inferredMs, 4000)
  assert.equal(minute.inferredRate, 25)
  assert.equal(result.windows[1].inferredRate, 20)
  assert.equal(result.windows[1].outputRate, 40)
})
