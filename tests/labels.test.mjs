import test from 'node:test'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import {
  deleteLabel,
  emptyLibrary,
  maxBytes,
  mergeLabels,
  packageLabels,
  readLabels,
  setLabel,
  taskHash,
  toggleLabel,
} from '../src/labelData.ts'

const a = taskHash('synthetic-session', 'round-zero')
const b = taskHash('synthetic-session', 'round-one')
const make = (tag, task) => setLabel(emptyLibrary(), tag, undefined, task)
test('label lookup uses UTF-8 SHA-256 of an unambiguous session and turn pair', () => {
  for (const pair of [
    ['abc', ''],
    ['🏷️', '复盘'],
    ['1'.repeat(48), ''],
    ['1'.repeat(49), ''],
    ['a'.repeat(140), 'bc'],
  ]) {
    assert.equal(taskHash(...pair), createHash('sha256').update(JSON.stringify(pair)).digest('hex'))
  }
  assert.notEqual(taskHash('a:b', 'c'), taskHash('a', 'b:c'))
})
test('multiple labels stay specific to each task, renaming preserves links and deleting prunes them', () => {
  let data = make('待复习', a)
  data = setLabel(data, ' 已验证 ', undefined, a)
  const [x, y] = data.items
  assert.deepEqual(data.links[a], [x.id, y.id])
  data = toggleLabel(data, b, x.id)
  data = setLabel(data, '值得重看', x.id)
  assert.equal(data.items[0].name, '值得重看')
  assert.deepEqual(data.links[b], [x.id])
  data = deleteLabel(data, x.id)
  assert.deepEqual(data.links, { [a]: [y.id] })
  assert.deepEqual(toggleLabel(data, a, y.id).links, {})
})
test('backup omits raw IDs and text, local persistence preserves stable label keys', () => {
  const data = make('复习', a)
  const noisy = {
    ...data,
    transcript: 'not-for-export',
    sessionId: 'synthetic-session',
    turnId: 'round-zero',
  }
  const file = packageLabels(noisy, true)
  assert.deepEqual(JSON.parse(file), {
    demo: true,
    format: 'runlens.labels.v1',
    names: ['复习'],
    tasks: { [a]: [0] },
  })
  const imported = readLabels(file, true)
  assert.notEqual(imported.items[0].id, data.items[0].id)
  assert.equal(packageLabels(imported, true), file)
  assert.deepEqual(readLabels(packageLabels(data, true, true), true, true), data)
  assert.throws(() => readLabels(file, false), /独立/)
})
test('merging is additive, normalizes names and is idempotent on repeated imports', () => {
  const base = make('Review', a)
  const file = packageLabels(setLabel(make('review', b), '测试', undefined, a), false)
  const merged = mergeLabels(base, readLabels(file, false))
  assert.deepEqual(
    merged.items.map((item) => item.name),
    ['Review', '测试'],
  )
  assert.deepEqual(merged.links[b], [base.items[0].id])
  assert.deepEqual(
    merged.links[a],
    merged.items.map((x) => x.id),
  )
  assert.deepEqual(mergeLabels(merged, readLabels(file, false)), merged)
  assert.equal(base.items.length, 1)
})
test('malformed, oversized or ambiguous label imports fail before mutating the library', () => {
  const base = make('Check', a)
  const bundle = JSON.parse(packageLabels(base, false))
  for (const patch of [
    { names: [1] },
    { names: [''] },
    { names: ['a'.repeat(41)] },
    { names: ['X', 'x'] },
    { tasks: [] },
    { tasks: { 'raw-session-id': [0] } },
    { tasks: { [a]: ['0'] } },
    { tasks: { [a]: [2] } },
    { names: Array.from({ length: 101 }, (_, i) => String(i)) },
    { format: 'other' },
  ]) {
    assert.throws(() => readLabels(JSON.stringify({ ...bundle, ...patch }), false))
  }
  assert.throws(() => readLabels(' '.repeat(maxBytes + 1), false), /2 MB/)
  assert.throws(() => readLabels('{', false))
  assert.throws(() => setLabel(base, ' check '), /存在/)
  assert.equal(base.items.length, 1)
})
