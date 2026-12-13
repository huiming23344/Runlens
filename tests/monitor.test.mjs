import test from 'node:test'
import assert from 'node:assert/strict'
import { signals, staleAfter, recentlyEnded, since } from '../src/monitorData.ts'

const now = Date.parse('2026-06-12T05:00:00Z')
const running = { start: now - 6000000, updated: now - 5000, status: 'running' }
const done = { start: now - 3600000, end: now - 3000, status: 'success' }

test('monitor keeps the 30-minute boundary active, then stops estimating duration', () => {
  const current = { ...running, updated: now - staleAfter }
  const [a] = signals([current], now)
  const [b] = signals([current], now + 1)
  assert.equal(a.phase, 'active')
  assert.equal(a.duration, 6000000)
  assert.equal(b.phase, 'stale')
  assert.equal(b.duration, undefined)
})
test('recent finishes use task end, not the latest update of the same session', () => {
  const older = { ...done, start: now - 2 * recentlyEnded, end: now - recentlyEnded, updated: now }
  const list = signals([older, { ...older, end: older.end - 1 }, done, running], now)
  assert.deepEqual(
    list.map((s) => s.row),
    [running, done, older],
  )
  assert.equal(list[1].duration, 3597000)
  assert.equal(since(list[2].at, now), '1 天前')
})
test('unknown, invalid and future dates never appear as completed work', () => {
  assert.deepEqual(
    signals(
      [
        { ...running, updated: 0 },
        { ...running, updated: now + 1 },
        { ...done, end: undefined },
        { ...done, status: 'unknown' },
      ],
      now,
    ),
    [],
  )
  const [task] = signals([{ ...done, status: 'error', start: 0 }], now)
  assert.equal(task.duration, undefined)
})
