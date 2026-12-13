import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createParser, parseLines } from '../server/parser.mjs'

const row = (type, payload, timestamp = 1760000000000) => ({ type, payload, timestamp })
const meta = row('session_meta', { id: 'shop', cwd: 'shop' })
const event = (type, properties) => row('event_msg', { type, ...properties })
const response = (type, properties) => row('response_item', { type, ...properties })
const done = (item, timing) => event('item_completed', { item, ...timing })
const call = (call_id, input) => response('custom_tool_call', { name: 'exec', call_id, input })
const output = (call_id, output) => response('custom_tool_call_output', { call_id, output })
const start = event('task_started', { turn_id: 'T' })
const prompt = event('user_message', { message: '检查计算公式' })
const parse = async (...logs) => (await parseLines([meta, start, prompt, ...logs])).turns[0]

test('turn usage takes precedence over cumulative legacy events and duplicate responses', async () => {
  const usage = (n) => event('token_count', { info: { total_token_usage: { total_tokens: n } } })
  const record = row('token_usage_record', { turn_id: 'T', response_id: 'r', usage: { total_tokens: 12 } })
  const session = await parseLines(
    [
      meta,
      start,
      response('message', { role: 'user', content: [{ text: '# AGENTS.md instructions' }] }),
      prompt,
      done({ type: 'UserMessage', content: [{ text: '检查计算公式' }] }),
      usage(120),
      record,
      record,
      usage(145),
      row('token_usage_record', { turn_id: 'T', response_id: 'r2', turn_token_usage: { total_tokens: 30 } }),
      done({ type: 'AgentMessage', phase: 'commentary', content: [{ text: '检查中' }] }),
      response('message', { role: 'assistant', phase: 'commentary', content: [{ text: '检查中' }] }),
      event('task_complete', { turn_id: 'T', last_agent_message: '通过' }),
      event('task_started', { turn_id: 'U' }),
      prompt,
      usage(180),
      usage(180),
      event('turn_aborted', { turn_id: 'U' }),
    ].map((x) => JSON.stringify(x)),
  )
  assert.deepEqual(
    session.turns.map((t) => [t.tokens, t.status]),
    [
      [30, 'success'],
      [35, 'aborted'],
    ],
  )
  assert.equal(session.turns[0].steps.length, 1)
  assert.equal(session.turns[0].answer, '通过')
  assert.equal(session.title, '检查计算公式')
})

test('legacy exec source is never evaluated, quoted and commented calls are excluded', async () => {
  const t = await parse(
    call(
      'pack',
      [
        'throw Error("do not execute"); // tools.ignored()',
        'await Promise.all([tools.exec_command({"cmd":"echo (ok)"}),',
        'tools.mcp__catalog__search({"q":"tools.fake()"})])',
      ].join('\n'),
    ),
    output('pack', 'combined'),
  )
  assert.deepEqual(
    t.steps.map((x) => x.category),
    ['command', 'mcp'],
  )
  assert.ok(t.steps.every((x) => x.inferred && x.group === 'pack' && x.status === 'unknown'))
  assert.equal(t.steps[0].title, 'echo (ok)')
  assert.equal(t.steps[1].output, undefined)
})

test('a delayed completion is matched to the original wrapper by execution start', async () => {
  const ts = 1760000000000
  const t = await parse(
    call('first', 'await tools.exec_command({"cmd":"ls"})'),
    { ...output('first', 'Script running with cell ID 1'), timestamp: ts + 100 },
    { ...call('second', 'await tools.view_image({"path":"fixture.png"})'), timestamp: ts + 120 },
    done(
      { type: 'CommandExecution', id: 'ls', command: ['sh', '-c', 'ls'], exit_code: 0 },
      { started_at_ms: ts + 10, completed_at_ms: ts + 145 },
    ),
    done(
      { type: 'ImageView', id: 'img', path: 'fixture.png' },
      { started_at_ms: ts + 125, completed_at_ms: ts + 150 },
    ),
    { ...output('second', 'done'), timestamp: ts + 155 },
  )
  assert.deepEqual(
    t.steps.map((x) => [x.id, x.group]),
    [
      ['ls', 'first'],
      ['img', 'second'],
    ],
  )
})

test('two changes to one file keep distinct diffs, duplicate reports collapse', async () => {
  const first = done({
    type: 'FileChange',
    id: 'a',
    changes: { 'shop.ts': { type: 'add', content: 'v1\n' } },
  })
  const second = done({
    type: 'FileChange',
    id: 'b',
    changes: { 'shop.ts': { type: 'update', unified_diff: '@@\n-v1\n+v2' } },
  })
  const t = await parse(first, first, second)
  assert.deepEqual(
    t.steps.map((x) => x.changes[0].diff),
    ['+v1', '@@\n-v1\n+v2'],
  )
  const legacy = await parse(
    response('custom_tool_call', {
      name: 'apply_patch',
      call_id: 'a',
      input:
        '*** Begin Patch\n*** Add File: shop.ts\n+v1\n*** Update File: cart.ts\n@@\n-a\n+b\n*** End Patch',
    }),
    output('a', 'ok'),
  )
  assert.deepEqual(
    legacy.steps[0].changes.map((x) => x.path),
    ['shop.ts', 'cart.ts'],
  )
})

test('a successful repeat is linked only to the exact failed operation', async () => {
  const command = (id, command, exit_code, start) =>
    done(
      { id, type: 'CommandExecution', command, exit_code },
      { started_at_ms: start, completed_at_ms: start + 100 },
    )
  const t = await parse(
    command('a', 'npm test', 1, 100),
    command('b', 'npm run lint', 0, 200),
    command('c', 'npm test', 0, 300),
    command('d', 'npm test', 0, 400),
  )
  assert.deepEqual(
    t.steps.map((x) => x.retryOf),
    [undefined, undefined, 'a', undefined],
  )
})

test('forked transcript skips inherited history by ordinal and reads directed assignments', async () => {
  const parser = createParser()
  parser.feed(
    row('session_meta', {
      id: 'child',
      agent_path: 'agent-a',
      parent_thread_id: 'shop',
      subagent_history_start_ordinal: 70,
    }),
  )
  parser.feed({ ...meta, ordinal: 1 })
  parser.feed({ ...prompt, ordinal: 60 })
  parser.feed({ ...start, ordinal: 71 })
  parser.feed(
    response('agent_message', { author: 'agent-b', recipient: 'agent-a', content: [{ text: '复查运费' }] }),
  )
  assert.equal(parser.session.parentId, 'shop')
  assert.equal(parser.session.id, 'child')
  assert.equal(parser.session.turns.length, 1)
  assert.equal(parser.session.turns[0].prompt, '复查运费')
  assert.equal(parser.session.status, 'running')
  parser.feed(event('task_complete', { turn_id: 'T' }))
  assert.equal(parser.session.status, 'success')
  assert.equal(await parseLines([prompt]), null)
})

test('MCP result failure, agent links and bounded tool output', async () => {
  const t = await parse(
    done({
      type: 'McpToolCall',
      id: 'x',
      server: 'docs',
      tool: 'query',
      arguments: { q: 'tax' },
      result: { isError: true, content: 'a'.repeat(50000) },
    }),
    response('function_call', { name: 'spawn_agent', call_id: 'y', arguments: '{"message":"检查"}' }),
    done({ type: 'SubAgentActivity', id: 'y', kind: 'started', agent_thread_id: 'child' }),
    response('function_call_output', { call_id: 'y', output: '{"agent_id":"child"}' }),
  )
  assert.equal(t.steps.length, 2)
  assert.equal(t.steps[0].status, 'error')
  assert.match(t.steps[0].output, /已截断/)
  assert.equal(t.steps[1].agentId, 'child')
  assert.match(t.steps[1].input, /检查/)
})
