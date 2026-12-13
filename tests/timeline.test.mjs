import test from 'node:test'
import assert from 'node:assert/strict'
import { concurrency, extent, finish, elapsed } from '../src/timeline.ts'

test('only actual overlapping intervals contribute to the concurrent peak', () => {
  const steps = [
    { start: 0, end: 10 },
    { start: 10, end: 12 },
    { start: 1, end: 3, inferred: true },
    { start: 2, end: 2 },
    { start: 1, end: 3, category: 'message' },
    { start: 1, end: 0 },
  ]
  assert.equal(concurrency(steps, 15), 1)
  steps.push({ start: 5, status: 'running' })
  assert.equal(concurrency(steps, 15), 2)
  steps.push({ start: 6, end: 11 })
  assert.equal(concurrency(steps, 15), 3)
})

test('missing timestamps never extend a historical replay into the present', () => {
  const turn = { start: 3, steps: [{ start: 1, end: 8 }, { start: 10 }] }
  assert.deepEqual(extent(turn, 100), { start: 1, duration: 9 })
  assert.equal(finish(turn.steps[1], 100), undefined)
  assert.deepEqual(extent({ ...turn, status: 'running' }, 100), { start: 1, duration: 99 })
  assert.equal(elapsed(3600000 + 123000), '1:02:03')
})
