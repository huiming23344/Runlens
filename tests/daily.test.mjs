import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dailyCsv } from '../src/daily.ts'

const midnight = new Date(2026, 3, 2).getTime()
const base = { sessionId: 'private', start: midnight, tools: [], files: [] }
function read(rows) {
  const csv = dailyCsv(rows)
  assert.ok(csv.startsWith('\uFEFF'))
  assert.ok(csv.endsWith('\r\n'))
  const [header, ...data] = csv.slice(1, -2).split('\r\n')
  const labels = header.split(',')
  return data.map((line) => {
    const cells = line.split(',')
    assert.equal(cells.length, labels.length)
    return Object.fromEntries(labels.map((label, i) => [label, cells[i]]))
  })
}

test('daily report follows local starts, counts daily unique sessions and preserves missing measurements', () => {
  const [before, today, missing] = read([
    {
      ...base,
      parentId: 'root',
      sessionId: 'sub',
      end: midnight + 100,
      tokens: 120,
      usage: { input: 100, cached: 40, output: 20, reasoning: 5 },
    },
    { ...base, start: midnight - 1, end: midnight + 3, tokens: 0 },
    base,
    { ...base, start: midnight + 5, end: midnight + 8, usage: { input: 1 } },
    { ...base, start: 0, end: midnight },
  ])
  assert.equal(before['本地开始日'], '2026-04-01')
  assert.equal(before['轮耗时合计毫秒'], '4')
  assert.equal(before['Token 总量'], '0')
  assert.equal(before['Token 已知轮数'], '1')
  assert.equal(today['本地开始日'], '2026-04-02')
  assert.equal(today['会话数'], '2')
  assert.equal(today['轮次数'], '3')
  assert.equal(today['主会话轮数'], '2')
  assert.equal(today['子代理轮数'], '1')
  assert.equal(today['轮耗时合计毫秒'], '103')
  assert.equal(today['耗时已知轮数'], '2')
  assert.equal(today['Token 总量'], '120')
  assert.equal(today['Token 已知轮数'], '1')
  assert.equal(today['输入 Token'], '101')
  assert.equal(today['输入已知轮数'], '2')
  assert.equal(today['其中缓存输入 Token'], '40')
  assert.equal(today['输出 Token'], '20')
  assert.equal(today['其中推理 Token'], '5')
  assert.equal(missing['本地开始日'], '')
  assert.equal(missing['Token 总量'], '')
  assert.equal(missing['Token 已知轮数'], '0')
  assert.equal(missing['轮耗时合计毫秒'], '')
  assert.deepEqual(read([]), [])
})

test('daily tool counts keep inferred operations separate and aggregate successful edits', () => {
  const [day] = read([
    {
      ...base,
      tools: [
        { category: 'web', count: 2, inferred: 3, errors: 1, retries: 1 },
        { category: 'mcp', count: 4 },
      ],
      files: [{ changes: 3 }, { changes: 2 }],
    },
  ])
  assert.equal(day['工具调用次数'], '6')
  assert.equal(day['其中失败次数'], '1')
  assert.equal(day['其中疑似重试次数'], '1')
  assert.equal(day['其中网页工具次数'], '2')
  assert.equal(day['其中 MCP 次数'], '4')
  assert.equal(day['另计推断操作数'], '3')
  assert.equal(day['成功文件改动次数'], '5')
})

test('daily export rejects private labels and formula strings even inside numeric fields', () => {
  const injected = '=private,\r\n+payload'
  const csv = dailyCsv([
    {
      ...base,
      start: injected,
      sessionId: injected,
      title: injected,
      model: injected,
      project: injected,
      prompt: injected,
      tokens: injected,
      usage: { input: injected },
      tools: [{ name: injected, count: injected }],
      files: [{ path: injected, changes: injected }],
    },
  ])
  assert.doesNotMatch(csv, /private|payload|[=+@]/)
  assert.match(csv.split('\r\n')[1], /^,[\d,]+$/)
  assert.equal(csv.split('\r\n').length, 3)
})
