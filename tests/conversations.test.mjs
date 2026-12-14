import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { createClaudeParser } from '../server/conversations.mjs'

const workspace = resolve('synthetic', 'toy-store')
function fixture(file = 'fixture.jsonl') {
  const parser = createClaudeParser(file)
  let i = 0
  function send(type, data = {}) {
    const row = {
      type,
      sessionId: 'toy',
      cwd: workspace,
      uuid: 'row-' + i,
      timestamp: new Date(1760000000000 + 1000 * i++).toISOString(),
      ...data,
    }
    parser.feed(JSON.stringify(row))
    return row
  }
  function user(text) {
    return send('user', { message: { content: text } })
  }
  const assistant = (content, options = {}) => send('assistant', { message: { content, ...options } })
  const tool = (id, name, input) =>
    assistant([{ type: 'tool_use', id, name, input }], { stop_reason: 'tool_use' })
  const result = (id, content, is_error = false, toolUseResult) =>
    send('user', {
      toolUseResult,
      message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] },
    })
  return { parser, send, user, assistant, tool, result }
}

test('Claude calls stay within the user turn. Retry, MCP, structured patches and child IDs are navigable', () => {
  const { parser, user, tool, result, assistant } = fixture()
  user('核对订单')
  tool('first', 'Bash', { command: 'npm test' })
  assert.equal(parser.session.status, 'running')
  result('first', 'failed', true)
  tool('edit', 'Edit', { file_path: join(workspace, 'cart.ts'), old_string: 'x', new_string: 'y' })
  result('edit', 'ok', false, {
    structuredPatch: [{ oldStart: 2, oldLines: 1, newStart: 2, newLines: 1, lines: ['-x', '+y'] }],
  })
  tool('again', 'Bash', { command: 'npm test' })
  result('again', 'ok')
  tool('lookup', 'mcp__docs__search', { query: 'cart' })
  result('lookup', [{ type: 'text', text: 'done' }])
  tool('agent', 'Agent', { description: '验收' })
  result('agent', 'success', false, { agentId: 'runner' })
  assistant('完成', { stop_reason: 'end_turn', model: 'claude-fixture' })
  user('了解政策')
  tool('web', 'WebSearch', { query: 'policy' })
  result('web', 'ok')
  assistant('已核对')
  const s = parser.session
  assert.equal(s.id, 'claude:toy')
  assert.equal(s.source, 'claude')
  assert.equal(s.projectId, createHash('sha256').update(workspace).digest('hex').slice(0, 12))
  assert.equal(s.project, 'toy-store')
  assert.ok(!JSON.stringify(s).includes(workspace))
  assert.deepEqual(
    s.turns.map((t) => t.answer),
    ['完成', '已核对'],
  )
  assert.equal(s.turns[0].model, 'claude-fixture')
  const steps = s.turns[0].steps
  assert.deepEqual(
    steps.map((x) => x.category),
    ['command', 'file', 'command', 'mcp', 'agent'],
  )
  assert.equal(steps[0].status, 'error')
  assert.equal(steps[2].retryOf, 'first')
  assert.equal(steps[3].output, 'done')
  assert.equal(steps[1].changes[0].diff, '@@ -2,1 +2,1 @@\n-x\n+y')
  assert.equal(s.turns[1].steps[0].category, 'web')
  const child = fixture(join('toy', 'subagents', 'agent-runner.jsonl'))
  child.user('复查')
  assert.equal(steps[4].agentId, child.parser.session.id)
  assert.equal(child.parser.session.parentId, s.id)
})

test('Claude cumulative snapshots replace prior usage and speed only counts measured responses', () => {
  const { parser, send, user, assistant } = fixture()
  user('核对')
  send('api-request')
  const usage = {
    input_tokens: 40,
    output_tokens: 10,
    cache_read_input_tokens: 20,
    cache_creation_input_tokens: 3,
  }
  assistant([], { id: 'r', usage: { input_tokens: 300, output_tokens: 1 }, stop_reason: null })
  const final = assistant('完成', { id: 'r', usage, stop_reason: 'end_turn' })
  parser.feed(final)
  assistant('完成', { id: 'r', usage, stop_reason: 'end_turn' })
  user('新一轮')
  assistant('完成', { id: 'r', usage, stop_reason: 'end_turn' })
  assistant('另一项', { id: 's', usage, stop_reason: 'end_turn' })
  const [first, second] = parser.session.turns
  assert.deepEqual(first.usage, { input: 63, output: 10, cached: 20, cacheWrite: 3 })
  assert.equal(first.tokens, 73)
  assert.equal(first.outputMs, 2000)
  assert.equal(first.measuredOutput, 10)
  assert.equal(second.outputMs, undefined)
  assert.equal(second.tokens, 73)
  assert.equal(second.answer, '另一项')
})

test('partial and invalid records, long strings and images remain bounded', () => {
  const { parser, user, tool, result, send } = fixture()
  parser.feed('{')
  send('summary', { summary: 'ignored' })
  assert.equal(parser.session, null)
  user('检查')
  tool('a', 'Read', { file_path: 'hello' })
  result('a', [{ type: 'image', source: { data: 'x'.repeat(40000) } }])
  tool('b', 'Read', { file_path: 'hello' })
  result('b', 'x'.repeat(24000) + 'y')
  user('[Request interrupted by user]')
  const s = parser.session
  assert.ok(s.warnings.length)
  assert.equal(s.status, 'aborted')
  assert.equal(s.turns[0].steps[0].output, '[图片]')
  assert.match(s.turns[0].steps[1].output, /已截断/)
  assert.ok(JSON.stringify(s).length < 26000)
})

test('Claude fragments with the same response id retain distinct tools, never double bill or invent timing', () => {
  const { parser, user, assistant, send, result } = fixture()
  user('比较')
  const usage = { input_tokens: 14, output_tokens: 12 }
  for (const id of ['one', 'two'])
    assistant([{ type: 'tool_use', id, name: 'Bash', input: { command: id } }], {
      id: 'calls',
      stop_reason: 'tool_use',
      usage,
    })
  for (const id of ['one', 'two']) result(id, 'ok')
  send('api-request', { requestId: 'mismatch' })
  send('assistant', {
    requestId: 'other',
    message: { content: '待完成', id: 'answer', usage, stop_reason: null },
  })
  send('assistant', {
    requestId: 'other',
    message: { content: '已完成', id: 'answer', usage, stop_reason: 'end_turn' },
  })
  const [turn] = parser.session.turns
  assert.deepEqual(
    turn.steps.map((s) => s.id),
    ['one', 'two'],
  )
  assert.equal(turn.answer, '已完成')
  assert.equal(turn.tokens, 52)
  assert.equal(turn.outputMs, undefined)
})

test('a turn boundary makes unfinished text available without assigning a request duration', () => {
  const { parser, user, assistant, send } = fixture()
  user('概括')
  assistant('摘要', { id: 'answer', stop_reason: null })
  assert.equal(parser.session.status, 'running')
  send('system', { subtype: 'turn_duration', durationMs: 800 })
  const [turn] = parser.session.turns
  assert.equal(turn.answer, '摘要')
  assert.equal(turn.outputMs, undefined)
  assert.equal(turn.status, 'success')
})

test('Claude in-message server web calls are paired before turn completion', () => {
  const { parser, user, assistant } = fixture()
  user('查找文档')
  assistant(
    [
      { type: 'server_tool_use', name: 'web_search', id: 'find', input: { query: 'toy' } },
      {
        type: 'web_search_tool_result',
        tool_use_id: 'find',
        content: [{ type: 'web_search_result', title: 'Toy docs' }],
      },
      { type: 'text', text: '找到文档' },
    ],
    { stop_reason: 'end_turn' },
  )
  const [turn] = parser.session.turns
  assert.equal(turn.status, 'success')
  assert.equal(turn.steps[0].status, 'success')
  assert.match(turn.steps[0].output, /Toy docs/)
  assert.equal(turn.answer, '找到文档')
})

test('compressed child logs and parent-side mirrors do not double-count work or inherit foreign sidechains', () => {
  const parent = fixture()
  parent.user('派发任务')
  parent.tool('sub', 'Task', { description: '核对' })
  parent.result('sub', 'agentId: abc', false, { agentId: 'abc', totalTokens: 888 })
  const mirrored = parent.send('assistant', {
    agentId: 'abc',
    isSidechain: true,
    message: { id: 'nested', content: '代理回答', usage: { input_tokens: 2, output_tokens: 3 } },
  })
  const root = parent.parser.session
  assert.equal(root.turns[0].tokens, undefined)
  assert.equal(root.turns[0].answer, undefined)
  const child = fixture(join('toy', 'subagents', 'agent-abc.jsonl.zst'))
  child.send('assistant', {
    isSidechain: false,
    message: { content: '父级', usage: { input_tokens: 100, output_tokens: 100 } },
  })
  child.user('核对')
  child.parser.feed(mirrored)
  child.send('assistant', { isSidechain: true, agentId: 'foreign', message: { content: '另一个子代理' } })
  assert.equal(child.parser.session.parentId, root.id)
  assert.equal(child.parser.session.id, root.turns[0].steps[0].agentId)
  assert.equal(child.parser.session.turns[0].tokens, 5)
  assert.equal(child.parser.session.turns[0].answer, '代理回答')
})

test('recorded dollars replace earlier snapshots, not cumulative totals, and mixed models are explicit', () => {
  const { send, user, parser } = fixture()
  user('检查')
  const post = (id, model, costUSD, output_tokens) =>
    send('assistant', {
      costUSD,
      total_cost_usd: 88,
      message: { id, model, content: '更新', usage: { input_tokens: 10, output_tokens } },
    })
  post('r', 'alpha', 0.4, 1)
  post('r', 'alpha', 0.5, 2)
  post('r', 'alpha', 0.5, 2)
  post('s', 'beta', undefined, 3)
  const t = parser.session.turns[0]
  assert.equal(t.model, 'mixed')
  assert.ok(parser.session.warnings.some((msg) => msg.includes('多个模型')))
  assert.equal(t.costPartial, true)
  assert.equal(t.costUsd, 0.5)
  assert.equal(t.tokens, 25)
  post('s', 'beta', 0.25, 3)
  assert.equal(t.costUsd, 0.75)
  assert.equal(t.costPartial, undefined)
  user('测试未记账')
  post('t', 'alpha', -1, 1)
  assert.equal(parser.session.turns[1].costUsd, undefined)
})

test('cache write subtypes are subsets and missing or inconsistent breakdowns are not fabricated', () => {
  const { user, assistant, parser } = fixture()
  function run(five, hour, creation = 10) {
    assistant('done', {
      usage: {
        input_tokens: 3,
        output_tokens: 2,
        cache_read_input_tokens: 1,
        cache_creation_input_tokens: creation,
        cache_creation: { ephemeral_5m_input_tokens: five, ephemeral_1h_input_tokens: hour },
      },
    })
  }
  user('写两次')
  run(4, 6)
  run(2, 8)
  user('无明细')
  run(1, 9)
  run()
  user('合计冲突')
  run(30, 20)
  user('部分缺失')
  run(4, undefined, null)
  const [a, b, c, d] = parser.session.turns
  assert.deepEqual(a.usage, {
    input: 28,
    output: 4,
    cached: 2,
    cacheWrite: 20,
    cacheWrite5m: 6,
    cacheWrite1h: 14,
  })
  assert.equal(a.tokens, 32)
  assert.deepEqual(b.usage, { input: 28, output: 4, cached: 2, cacheWrite: 20 })
  assert.deepEqual(c.usage, { input: 14, output: 2, cached: 1, cacheWrite: 10 })
  assert.equal(d.tokens, undefined)
  assert.equal(d.usage.cacheWrite, undefined)
})

test('two edits of the same path and a multi-edit retain independent patches while a failed edit stays failed', () => {
  const { user, tool, result, parser } = fixture()
  user('修正格式')
  tool('x', 'Edit', { file_path: 'app.ts', old_string: 'let a', new_string: 'let b' })
  result('x', 'ok')
  tool('y', 'MultiEdit', {
    file_path: join(workspace, 'app.ts'),
    edits: [
      { old_string: 'b', new_string: 'c' },
      { old_string: 'c', new_string: 'd' },
    ],
  })
  result('y', 'ok')
  tool('z', 'Write', { file_path: 'app.ts', content: 'unchanged' })
  result('z', 'permission denied', true)
  const steps = parser.session.turns[0].steps
  assert.deepEqual(
    steps.map((s) => s.changes[0].path),
    ['app.ts', 'app.ts', 'app.ts'],
  )
  assert.deepEqual(
    steps.map((s) => s.changes[0].diff),
    ['@@\n-let a\n+let b', '@@\n-b\n+c\n@@\n-c\n+d', undefined],
  )
  assert.equal(steps[2].status, 'error')
})

test('truncated input and pseudo-transcripts cannot create sessions, model replies or invented speeds', () => {
  const { parser, user, assistant } = fixture()
  for (const x of [
    '{',
    'null',
    '[1]',
    { type: 'user', message: { content: 'not a transcript' } },
    { type: 'user', sessionId: 'toy', message: { role: 'assistant', content: 'not a user' } },
    { type: 'user', sessionId: 'toy', message: { content: [{}] } },
  ])
    parser.feed(x)
  assert.equal(parser.session, null)
  user('任务')
  parser.feed('{"type":"assistant","message":')
  assistant('答复', { usage: { output_tokens: 9 } })
  const t = parser.session.turns[0]
  assert.equal(t.tokens, undefined)
  assert.equal(t.outputMs, undefined)
  assert.equal(t.inferredMs, undefined)
  assert.equal(t.inferredOutput, undefined)
})

test('agent progress links do not roll nested tokens or charges into the parent', () => {
  const { parser, user, tool, send } = fixture()
  user('代理测试')
  tool('sub', 'Agent', { description: '检查' })
  send('progress', {
    parentToolUseID: 'sub',
    data: { agentId: 'check', message: { costUSD: 1, usage: { output_tokens: 100 } } },
  })
  const t = parser.session.turns[0]
  assert.equal(t.steps[0].agentId, 'claude:toy:agent:check')
  assert.equal(t.tokens, undefined)
  assert.equal(t.costUsd, undefined)
})

test('inferred boundaries stay separate and revised snapshots do not extend an observed interval', () => {
  const { parser, user, assistant } = fixture()
  user('检查')
  for (const n of [5, 9]) assistant('已检查', { id: 'revision', usage: { output_tokens: n } })
  const t = parser.session.turns[0]
  assert.equal(t.inferredMs, 1000)
  assert.equal(t.inferredOutput, 9)
  assert.equal(t.outputMs, undefined)
})
