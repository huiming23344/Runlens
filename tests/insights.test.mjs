import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sessions } from '../server/demo.mjs'
import {
  diffLines,
  elapsed,
  groupedTools,
  histories,
  observations,
  operations,
  overlap,
} from '../src/insightData.ts'

const demo = sessions[0].turns.at(-1).steps
test('learning evidence links to failed attempt, successful retry, and intervening patch', () => {
  const notes = observations(demo)
  assert.deepEqual(
    notes.find((n) => n.kind === 'retry').evidence.map((s) => s.id),
    ['7', '8', '9'],
  )
  assert.deepEqual(
    notes.find((n) => n.kind === 'revision').evidence.map((s) => s.id),
    ['5', '8'],
  )
  assert.ok(notes.every((n) => n.evidence.length && n.evidence.every((s) => demo.includes(s))))
})
test('counts one successful change per file per step, preserves failed, inferred and missing patches', () => {
  const changes = [{ path: 'a', diff: '+x' }, { path: 'a', diff: '+y' }, { path: 'b' }]
  const step = { id: 'a', status: 'success', changes }
  const [a, b] = histories([
    step,
    { ...step, id: 'b', status: 'error' },
    { ...step, id: 'c', inferred: true },
  ])
  assert.equal(a.successes, 1)
  assert.equal(a.versions.length, 3)
  assert.equal(a.versions[0].changes.length, 2)
  assert.equal(b.versions[0].changes[0].diff, undefined)
})
test('Diff skips headers but counts changes starting with repeated signs inside hunks', () => {
  assert.deepEqual(
    diffLines('--- a\r\n+++ b\r\n@@ -1 +1 @@\n--- x\n+++ y\n same\n').map((x) => x.type),
    ['meta', 'meta', 'meta', 'del', 'add', 'context'],
  )
})
test('no assumed duration, concurrency or retry from inferred wrapper children', () => {
  const first = { id: 'a', name: 'x', category: 'command', status: 'error', start: 0, end: 5, inferred: true }
  const next = { ...first, id: 'b', retryOf: 'a' }
  assert.equal(elapsed(next), undefined)
  assert.equal(elapsed({ ...first, inferred: false, end: undefined }), undefined)
  assert.deepEqual(overlap([first, next]), [])
  assert.deepEqual(
    overlap([
      { ...first, inferred: false },
      { ...next, start: 5, inferred: false },
    ]),
    [],
  )
  assert.ok(!observations([first, next]).some((x) => ['retry', 'failure', 'slow'].includes(x.kind)))
})
test('messages excluded, distinct categories for identically named tools', () => {
  const ops = operations(['mcp', 'web', 'message', 'web'].map((category) => ({ name: 'search', category })))
  assert.equal(ops.length, 3)
  assert.deepEqual(
    groupedTools(ops).map((g) => g.length),
    [2, 1],
  )
})
