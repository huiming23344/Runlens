import test from 'node:test'
import assert from 'node:assert/strict'
import { initial, filterActivity } from '../src/filters.ts'
const now = new Date(2026, 5, 15, 12).getTime()
const rows = [
  { projectId: 'a', start: new Date(2026, 5, 8, 23, 59).getTime(), model: 'one', tools: [], files: [] },
  { projectId: 'b', start: new Date(2026, 5, 9).getTime(), model: 'one', tools: [{ errors: 1 }], files: [] },
  {
    projectId: 'b',
    start: now,
    parentId: 'p',
    tools: [{ count: 0, inferred: 1, category: 'web' }],
    files: [{}],
  },
]
test('analysis combines project identity, role, model and task conditions', () => {
  assert.deepEqual(
    filterActivity(rows, { ...initial, project: 'b', role: 'main', model: 'one', condition: 'errors' }, now),
    [rows[1]],
  )
  assert.deepEqual(filterActivity(rows, { ...initial, condition: 'external' }, now), [])
  assert.deepEqual(filterActivity(rows, { ...initial, condition: 'changes', model: '未知模型' }, now), [
    rows[2],
  ])
})
test('local dates include today and both endpoints, never the preceding day', () => {
  assert.deepEqual(filterActivity(rows, { ...initial, period: '7' }, now), rows.slice(1))
  assert.deepEqual(
    filterActivity(rows, { ...initial, period: 'custom', from: '2026-06-08', to: '2026-06-09' }, now),
    rows.slice(0, 2),
  )
})

test('source and local tags combine with other filters, legacy rows are Codex', () => {
  const tasks = rows.map((row, i) => ({
    ...row,
    sessionId: 's',
    turnId: String(i),
    source: i === 1 ? 'claude' : undefined,
  }))
  const ids = (id, turn) => (id === 's' && turn !== '0' ? ['tag'] : [])
  assert.deepEqual(filterActivity(tasks, { ...initial, source: 'codex' }, now), [tasks[0], tasks[2]])
  assert.deepEqual(
    filterActivity(tasks, { ...initial, source: 'codex', label: 'tag', role: 'child' }, now, ids),
    [tasks[2]],
  )
  assert.deepEqual(
    filterActivity(tasks, { ...initial, source: 'claude', label: 'tag', condition: 'errors' }, now, ids),
    [tasks[1]],
  )
  assert.deepEqual(filterActivity(tasks, { ...initial, label: 'missing' }, now, ids), [])
  assert.deepEqual(filterActivity(tasks, { ...initial, label: 'tag' }, now), [])
})
