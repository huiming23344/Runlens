import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  channelPair,
  sessionGroups,
  searchGroup,
  summarize,
  changesBetween,
  difference,
} from '../src/compareData.ts'
const row = {
  sessionId: 'a',
  turnId: 'a1',
  start: 100,
  end: 300,
  tokens: 0,
  project: 'shop',
  projectId: 'alpha',
  title: '结算流程',
  prompt: '核对小计',
  model: 'Test',
  tools: [],
  files: [],
}
const file = { path: 'cart.ts', changes: 1, last: 'step-1' }
const tool = { name: 'search', category: 'web', count: 1, errors: 0, retries: 0, inferred: 2, first: 'first' }

test('comparison uses filtered rounds only and can search earlier prompts and models', () => {
  const rows = [
    row,
    { ...row, turnId: 'a2', prompt: '收尾', start: 200 },
    { ...row, sessionId: 'b', start: 300 },
  ]
  const groups = sessionGroups(rows)
  assert.deepEqual(
    groups.map((group) => group.map((r) => r.turnId)),
    [['a1'], ['a2', 'a1']],
  )
  assert.ok(searchGroup(groups[1], '小计'))
  assert.ok(searchGroup(groups[0], 'TEST'))
  assert.equal(searchGroup(groups[0], '收尾'), false)
  assert.equal(rows[0].turnId, 'a1')
})

test('known zero differs from missing usage and incomplete durations suppress deltas', () => {
  const zero = summarize([row])
  const known = summarize([{ ...row, end: 150, tokens: 33 }])
  const partial = summarize([row, { ...row, end: undefined, tokens: undefined }])
  assert.equal(difference(zero.tokens, known.tokens), 33)
  assert.equal(difference(zero.duration, known.duration), -150)
  assert.deepEqual(partial.duration, { total: 200, known: 1, size: 2 })
  assert.equal(difference(partial.tokens, known.tokens), undefined)
  assert.equal(difference(partial.duration, known.duration), undefined)
  assert.equal(summarize([{ ...row, end: 50 }]).duration.known, 0)
})

test('same path in different project directories stays separate and each side links to the latest edit', () => {
  const a = summarize([
    { ...row, start: 200, files: [{ ...file, changes: 2, last: 'step-3' }] },
    { ...row, files: [file] },
  ])
  const b = summarize([{ ...row, projectId: 'beta', files: [file] }])
  assert.equal(a.files.size, 1)
  assert.deepEqual(
    changesBetween(a.files, b.files).map((item) => [item.delta, item.left?.step, item.right?.step]),
    [
      [-3, 'step-3', undefined],
      [1, undefined, 'step-1'],
    ],
  )
})

test('tool comparison separates inferred calls, groups by category, and prioritizes a failed example', () => {
  const a = summarize([
    { ...row, tools: [tool, { ...tool, category: 'mcp' }] },
    {
      ...row,
      tools: [
        { ...tool, count: 2, errors: 1, retries: 1, failed: 'failed' },
        { ...tool, category: 'message' },
        { ...tool, count: 0, name: 'speculative' },
      ],
    },
  ])
  assert.equal(a.calls, 4)
  assert.equal(a.inferred, 8)
  assert.equal(a.retries, 1)
  assert.equal(a.errors, 1)
  assert.equal(a.tools.size, 2)
  assert.equal(changesBetween(a.tools, new Map())[0].left.step, 'failed')
})

test('direct channel comparison uses filtered providers and reports separate cache coverage', () => {
  const records = [
    { ...row, tokens: 10, usage: { input: 8, cached: 2, output: 2 } },
    { ...row, source: 'codex', turnId: 'b', tokens: 20, usage: { input: 18, cached: 0, output: 2 } },
    {
      ...row,
      source: 'claude',
      sessionId: 'c',
      tokens: 18,
      usage: { input: 16, cached: 3, cacheWrite: 4, output: 2 },
    },
  ]
  const [left, right] = channelPair(records, false)
  assert.deepEqual(channelPair(records, true), [right, left])
  assert.ok(searchGroup(right, 'Claude Code'))
  const a = summarize(left),
    b = summarize(right)
  assert.equal(a.sessions, 1)
  assert.equal(difference(a.meanTokens, b.meanTokens), 3)
  assert.equal(difference(a.tokens, b.tokens), -12)
  assert.equal(difference(a.cached, b.cached), 1)
  assert.equal(difference(a.cacheWrite, b.cacheWrite), undefined)
  assert.equal(b.cacheWrite.total, 4)
})
