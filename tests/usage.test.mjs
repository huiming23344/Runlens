import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { parseLines } from '../server/parser.mjs'

const meta = (cwd = 'sample', extra = {}) => ({
  type: 'session_meta',
  payload: { id: 'sample', cwd, ...extra },
})
const event = (type, payload = {}) => ({ type: 'event_msg', payload: { type, ...payload } })
const begin = (turn_id) => event('task_started', { turn_id })
const legacy = (total_token_usage, last_token_usage) =>
  event('token_count', { info: { total_token_usage, last_token_usage } })
const modern = (turn_id, response_id, usage, extra = {}) => ({
  type: 'token_usage_record',
  payload: { turn_id, response_id, usage, ...extra },
})
const counts = (input_tokens, output_tokens, cached_input_tokens, reasoning_output_tokens) => ({
  input_tokens,
  output_tokens,
  cached_input_tokens,
  reasoning_output_tokens,
  total_tokens: input_tokens + output_tokens,
})
const sample = counts(100, 20, 40, 5)
const summary = async (...lines) =>
  (await parseLines([meta(), ...lines])).turns.map((t) => [t.tokens, t.usage])
const details = { input: 100, output: 20, cached: 40, reasoning: 5 }

test('token subsets are not charged twice, snapshots beat legacy counters and duplicate responses', async () => {
  const record = modern('A', 'response', sample, { turn_token_usage: sample })
  assert.deepEqual(await summary(begin('A'), legacy(sample), record, record, legacy(sample)), [
    [120, details],
  ])
})

test('late records use their own turn and duplicates stay scoped to a turn', async () => {
  const a = modern('A', 'same', counts(10, 7, 1, 2))
  const b = modern('B', 'same', counts(10, 2, 4, 0))
  assert.deepEqual(
    await summary(
      begin('A'),
      event('task_complete', { turn_id: 'A' }),
      begin('B'),
      a,
      b,
      a,
      modern('unknown', 'orphan', sample),
    ),
    [
      [17, { input: 10, output: 7, cached: 1, reasoning: 2 }],
      [12, { input: 10, output: 2, cached: 4, reasoning: 0 }],
    ],
  )
})

test('legacy cumulative deltas, duplicate snapshots and resets remain separate across turns', async () => {
  assert.deepEqual(
    await summary(
      begin('A'),
      legacy(sample),
      legacy(sample),
      begin('B'),
      legacy(counts(150, 30, 48, 5)),
      begin('C'),
      legacy(counts(12, 3, 0, 1)),
    ),
    [
      [120, details],
      [60, { input: 50, output: 10, cached: 8, reasoning: 0 }],
      [15, { input: 12, output: 3, cached: 0, reasoning: 1 }],
    ],
  )
})

test('unknown or invalid counts do not become a fabricated zero or leak prior details', async () => {
  assert.deepEqual(
    await summary(
      begin('A'),
      modern('A', '1', sample),
      modern('A', '2', { total_tokens: 8 }),
      begin('B'),
      modern('B', 'x', { total_tokens: -2 }),
      begin('C'),
      modern('C', 'y', {
        input_tokens: 6,
        output_tokens: 2,
        cached_input_tokens: 8,
        reasoning_output_tokens: 4,
      }),
    ),
    [
      [128, undefined],
      [undefined, undefined],
      [8, { input: 6, output: 2 }],
    ],
  )
})

test('forked usage excludes inherited counters, whether the child resets or continues', async () => {
  for (const cumulative of [counts(12, 3, 0, 1), counts(112, 23, 40, 6)]) {
    const { turns } = await parseLines([
      meta('sample', { parent_thread_id: 'other', subagent_history_start_ordinal: 20 }),
      { ...legacy(sample), ordinal: 8 },
      { ...begin('A'), ordinal: 20 },
      legacy(cumulative, counts(12, 3, 0, 1)),
    ])
    assert.equal(turns[0].tokens, 15)
    assert.deepEqual(turns[0].usage, { input: 12, output: 3, cached: 0, reasoning: 1 })
  }
})
test('late older snapshots cannot decrease a turn or count requests twice', async () => {
  assert.deepEqual(
    await summary(
      begin('A'),
      modern('A', '1', counts(50, 10, 30, 3), { turn_token_usage: sample }),
      modern('A', '0', counts(50, 10, 10, 2), { turn_token_usage: counts(50, 10, 10, 2) }),
    ),
    [[120, details]],
  )
})

test('project keys distinguish same-name directories without serializing their parent paths', async () => {
  const a = await parseLines([meta('alpha/shop')])
  const b = await parseLines([meta('beta/shop')])
  assert.equal(a.project, b.project)
  assert.equal(a.projectId, createHash('sha256').update('alpha/shop').digest('hex').slice(0, 12))
  assert.notEqual(a.projectId, b.projectId)
  assert.ok(!JSON.stringify(a).includes('alpha'))
})

test('a last-only legacy event is not added twice when the cumulative counter returns', async () => {
  assert.deepEqual(await summary(begin('A'), legacy(undefined, counts(50, 10, 25, 2)), legacy(sample)), [
    [120, details],
  ])
})

test('late thread snapshots do not move the next legacy baseline backward', async () => {
  assert.deepEqual(
    await summary(
      begin('A'),
      begin('B'),
      modern('B', 'b', counts(20, 4, 3, 1), { thread_token_usage: counts(120, 24, 43, 6) }),
      modern('A', 'a', sample, { thread_token_usage: sample }),
      begin('C'),
      legacy(counts(150, 30, 50, 8)),
    ),
    [
      [120, details],
      [24, { input: 20, output: 4, cached: 3, reasoning: 1 }],
      [36, { input: 30, output: 6, cached: 7, reasoning: 2 }],
    ],
  )
})

test('an authoritative turn snapshot can enrich an earlier response with sparse usage', async () => {
  assert.deepEqual(
    await summary(
      begin('A'),
      modern('A', 'a', { total_tokens: 120 }),
      modern('A', 'a', sample, { turn_token_usage: sample }),
    ),
    [[120, details]],
  )
})

test('turn snapshots advance the legacy baseline by their delta even without a thread snapshot', async () => {
  const first = counts(40, 10, 25, 4)
  assert.deepEqual(
    await summary(
      begin('A'),
      modern('A', 'a', first, { turn_token_usage: first }),
      modern('A', 'b', counts(60, 10, 15, 1), { turn_token_usage: sample }),
      begin('B'),
      legacy(counts(110, 22, 40, 5)),
    ),
    [
      [120, details],
      [12, { input: 10, output: 2, cached: 0, reasoning: 0 }],
    ],
  )
})

test('conflicting explicit totals hide ambiguous itemization with a notice', async () => {
  const session = await parseLines([meta(), begin('A'), modern('A', 'a', { ...sample, total_tokens: 114 })])
  assert.equal(session.turns[0].tokens, 114)
  assert.equal(session.turns[0].usage, undefined)
  assert.match(session.warnings[0], /Token/)
})

test('last-only duplicates in either order advance the thread exactly once', async () => {
  for (const pair of [
    [modern('A', 'a', sample), legacy(undefined, sample)],
    [legacy(undefined, sample), modern('A', 'a', sample)],
  ]) {
    assert.deepEqual(await summary(begin('A'), ...pair, begin('B'), legacy(counts(110, 22, 40, 5))), [
      [120, details],
      [12, { input: 10, output: 2, cached: 0, reasoning: 0 }],
    ])
  }
})

test('session model is a fallback below the usage record and explicit turn context', async () => {
  const { turns } = await parseLines([
    meta('orchard', { model: 'synthetic' }),
    begin('A'),
    legacy(sample),
    begin('B'),
    modern('B', 'r1', sample, { model: 'from-usage' }),
    { type: 'turn_context', payload: {} },
    begin('C'),
    { type: 'turn_context', payload: { model: 'from-context' } },
    modern('C', 'r2', sample, { model: 'from-usage' }),
    begin('D'),
    modern('D', 'r3', sample, { model: 'from-usage' }),
    { type: 'turn_context', payload: { model: 'specific' } },
  ])
  assert.deepEqual(
    turns.map((t) => t.model),
    ['synthetic', 'from-usage', 'from-context', 'specific'],
  )
})
