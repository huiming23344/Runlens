import assert from 'node:assert/strict'
import test from 'node:test'
import { parseLines, createParser } from '../server/parser.mjs'

const epoch = Date.UTC(2026, 0, 1)
const row = (ms, type, payload) => ({ type, payload, timestamp: new Date(epoch + ms).toISOString() })
const event = (ms, type, extra) => row(ms, 'event_msg', { type, ...extra })
const meta = row(0, 'session_meta', { id: 'toy-shop' })
const start = event(0, 'task_started', { turn_id: 'a' })
const prompt = event(100, 'user_message', { message: '检查运费' })
const text = (ms) =>
  row(ms, 'response_item', { type: 'message', role: 'assistant', content: [{ text: '已检查' }] })
const usage = (ms, id, output, extra) =>
  row(ms, 'token_usage_record', {
    response_id: id,
    usage: { input_tokens: 20, output_tokens: output },
    ...extra,
  })
const legacy = (ms, total, output) =>
  event(ms, 'token_count', {
    info: {
      total_token_usage: { total_tokens: total },
      last_token_usage: { input_tokens: 20, output_tokens: output },
    },
  })
const parse = async (...rows) => (await parseLines([meta, start, ...rows])).turns[0]

test('Codex transcripts measure paired request timings independently of tools and turn duration', async () => {
  const t = await parse(
    prompt,
    event(150, 'response_started', { response_id: 'r1' }),
    text(240),
    event(310, 'response_completed', { response_id: 'r1' }),
    usage(350, 'r1', 16),
    usage(380, 'r1', 16),
    legacy(390, 36, 16),
    row(11000, 'response_item', { type: 'function_call_output', call_id: 'tool', output: 'ok' }),
    text(13000),
    usage(13050, 'r2', 80, { request_duration_ms: 2000 }),
    event(20000, 'task_complete', { duration_ms: 20000 }),
  )
  assert.equal(t.outputMs, 2160)
  assert.equal(t.measuredOutput, 96)
  assert.equal(t.tokens, 136)
  assert.equal(t.inferredMs, undefined)
  assert.equal(t.inferredOutput, undefined)
  assert.equal(t.costUsd, undefined)
})

test('only observed transcript boundaries enter inferred intervals, preserving short intervals and zero output', async () => {
  const t = await parse(
    prompt,
    text(140),
    usage(210, 'one', 10),
    legacy(220, 30, 10),
    row(15000, 'response_item', { type: 'custom_tool_call_output', call_id: 'tool', output: 'ok' }),
    text(15200),
    usage(15400, 'two', 0),
    usage(15600, 'three', 40),
  )
  assert.equal(t.inferredMs, 510)
  assert.equal(t.inferredOutput, 10)
  assert.equal(t.measuredOutput, undefined)
  assert.equal(t.outputMs, undefined)
})

test('incomplete, stale, aborted and cumulative-only records never invent timing or cost', async () => {
  for (const rows of [
    [usage(10, 'a', 20)],
    [prompt, usage(400, 'a', 20)],
    [prompt, text(200), event(300, 'turn_aborted'), usage(400, 'a', 20)],
    [prompt, text(200), usage(950000, 'a', 20)],
    [
      prompt,
      text(200),
      row(300, 'token_usage_record', { turn_token_usage: { total_tokens: 20, output_tokens: 10 } }),
    ],
    [prompt, text(200), event(300, 'task_complete', { duration_ms: 300, total_cost_usd: 33 })],
    [
      prompt,
      event(200, 'response_started', { response_id: 'other' }),
      event(300, 'response_completed', { response_id: 'a', usage: { output_tokens: 20 } }),
    ],
    [
      prompt,
      event(200, 'raw_response_completed', {
        guardian: true,
        response_id: 'guardian',
        duration_ms: 10,
        usage: { output_tokens: 70 },
      }),
    ],
  ]) {
    const t = await parse(...rows)
    for (const prop of [
      'measuredOutput',
      'outputMs',
      'inferredOutput',
      'inferredMs',
      'costUsd',
      'costPartial',
      'tier',
    ])
      assert.ok(!(prop in t), prop)
  }
})

test('late explicit duration replaces inferred evidence and pricing is incomplete until all requests have confirmed amounts', () => {
  const parser = createParser()
  const rows = [meta, start, prompt, text(200), usage(350, 'a', 40, { cost_usd: 0.25 }), usage(360, 'b', 10)]
  rows.forEach((r) => parser.feed(r))
  const t = parser.session.turns[0]
  assert.equal(t.costPartial, true)
  assert.equal(t.costUsd, 0.25)
  assert.equal(t.inferredMs, 250)
  parser.feed(event(400, 'response_completed', { response_id: 'a', duration_ms: 100, cost_usd: 0.25 }))
  parser.feed(usage(410, 'b', 10, { cost_usd: 0 }))
  assert.equal(t.measuredOutput, 40)
  assert.equal(t.outputMs, 100)
  assert.equal(t.inferredMs, undefined)
  assert.equal(t.costUsd, 0.25)
  assert.equal(t.costPartial, undefined)
})

test('tiers and late request-level fields are scoped to their own turn', async () => {
  const session = await parseLines([
    meta,
    row(1, 'turn_context', { turn_id: 'a', service_tier: 'priority' }),
    start,
    prompt,
    usage(300, 'first', 20, { service_tier: 'priority', duration_ms: 130, cost_usd: 0.1 }),
    event(400, 'task_complete', { turn_id: 'a' }),
    event(410, 'task_started', { turn_id: 'b' }),
    row(420, 'turn_context', { turn_id: 'b', service_tier: 'default' }),
    usage(500, 'second', 10, {
      turn_id: 'a',
      usage_metadata: { service_tier: 'flex', cost_usd: 0.2, request_duration_ms: 80 },
    }),
  ])
  const [a, b] = session.turns
  assert.equal(a.tier, 'mixed')
  assert.equal(a.outputMs, 210)
  assert.equal(a.measuredOutput, 30)
  assert.ok(Math.abs(a.costUsd - 0.3) < 1e-10)
  assert.equal(b.tier, 'default')
  assert.equal(b.outputMs, undefined)
  assert.equal(b.costUsd, undefined)
})

test('legacy increments deduplicate before and after modern reports', async () => {
  for (const rows of [
    [legacy(300, 40, 20), usage(320, 'x', 20)],
    [usage(300, 'x', 20), legacy(320, 40, 20)],
    [legacy(300, 40, 20), legacy(310, 40, 20)],
  ]) {
    const t = await parse(prompt, text(200), ...rows)
    assert.equal(t.inferredOutput, 20)
    assert.equal(t.inferredMs, 200)
    assert.equal(t.outputMs, undefined)
  }
})

test('usage can arrive before completion, invalid token sums cannot fabricate measured output', async () => {
  const t = await parse(
    prompt,
    event(150, 'request_started', { request_id: 'request' }),
    usage(240, 'request', 8),
    event(270, 'request_completed', { request_id: 'request' }),
    usage(280, 'bad', 99, {
      usage: { output_tokens: 99, total_tokens: 10 },
      cost_usd: -1,
      request_duration_ms: 500,
    }),
  )
  assert.equal(t.measuredOutput, 8)
  assert.equal(t.outputMs, 120)
  assert.equal(t.costUsd, undefined)
})
