import test from 'node:test'
import assert from 'node:assert/strict'
import { groupActivity, failureRate } from '../src/patternData.ts'

function task(sessionId, projectId, start) {
  return {
    project: 'hello',
    projectId,
    sessionId,
    turnId: 'T1',
    start,
    files: [{ path: 'a.ts', changes: 2, ids: ['a', 'b'], last: 'b' }],
    tools: [
      {
        name: 'run',
        category: 'command',
        count: 4,
        errors: 1,
        retries: 1,
        success: 1,
        inferred: 4,
        duration: 500,
        measured: 2,
        failed: 'e',
        retry: 'r',
      },
      {
        name: 'run',
        category: 'mcp',
        count: 0,
        errors: 0,
        retries: 0,
        success: 0,
        inferred: 2,
        duration: 0,
        measured: 0,
      },
    ],
  }
}
const rows = [
  task('old', 'project-one', 10),
  task('other', 'project-two', 20),
  task('new', 'project-one', 30),
]
test('同名目录分组，文件历史可定位每次操作，按任务时间排序', () => {
  const { files } = groupActivity(rows)
  assert.equal(files.length, 2)
  assert.notEqual(files[0].project, files[1].project)
  assert.equal(files[0].changes, 4)
  assert.equal(files[0].sessions.size, 2)
  assert.deepEqual(
    files[0].entries.map((e) => e.row.sessionId),
    ['new', 'old'],
  )
  assert.deepEqual(files[0].entries[0].stat.ids, ['a', 'b'])
  assert.equal(files[1].changes, 2)
})
test('按类型和名称聚合，失败率剔除推断和未知结果，保留耗时样本数', () => {
  const { tools } = groupActivity(rows)
  assert.equal(tools.length, 2)
  const [cmd, mcp] = tools
  assert.equal(cmd.count, 12)
  assert.equal(cmd.inferred, 12)
  assert.equal(cmd.duration, 1500)
  assert.equal(cmd.measured, 6)
  assert.equal(cmd.retries, 3)
  assert.equal(failureRate(cmd), '50%')
  assert.equal(failureRate(mcp), '未知')
})
import { findings } from '../src/patternData.ts'
test('跨轮复盘保留同名项目的首尾改动、失败与重试证据', () => {
  const cards = findings(rows, groupActivity(rows))
  assert.deepEqual(
    cards.find((c) => c.kind === 'edits').evidence.map((e) => [e.row.sessionId, e.id]),
    [
      ['old', 'a'],
      ['new', 'b'],
    ],
  )
  assert.deepEqual(
    cards
      .find((c) => c.kind === 'failure')
      .evidence.slice(0, 2)
      .map((e) => e.id),
    ['e', 'r'],
  )
  assert.equal(
    cards.some((c) => c.kind === 'services'),
    false,
  )
  assert.equal(
    cards.some((c) => c.kind === 'wait'),
    false,
  )
  assert.ok(cards.every((c) => c.suggestion.length > 0))
})
test('计时中位数忽略无结束时间，子会话和外部操作定位原轮次', () => {
  const sample = [
    { ...rows[0], end: 1010 },
    { ...rows[1], end: 3020 },
    { ...rows[2], parentId: 'a', tools: [{ ...rows[2].tools[1], count: 1, first: 'tool' }] },
  ]
  const cards = findings(sample, groupActivity(sample))
  assert.match(cards.find((c) => c.kind === 'wait').fact, /中位数为 2 秒/)
  assert.equal(cards.find((c) => c.kind === 'services').evidence[0].id, 'tool')
  assert.equal(cards.find((c) => c.kind === 'delegation').evidence[0].row, sample[2])
})
