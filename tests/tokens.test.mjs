import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tokens, exactTokens, tokenTitle, tokenLabel } from '../src/tokens.ts'

test('Token labels use decimal K, M, B and T, without losing the exact readings', () => {
  for (const [n, display] of [
    [0, '0'],
    [994, '994'],
    [1_000, '1K'],
    [1_260, '1.26K'],
    [18_426, '18.43K'],
    [999_994, '999.99K'],
    [999_995, '1M'],
    [999_999, '1M'],
    [1_000_000, '1M'],
    [1_235_000, '1.24M'],
    [999_999_999, '1B'],
    [1_000_000_000, '1B'],
    [2_507_100_000, '2.51B'],
    [1_000_000_000_000, '1T'],
  ]) {
    assert.equal(tokens(n), display)
    if (n) assert.equal(tokens(-n), '−' + display)
    assert.equal(exactTokens(n), n.toLocaleString('en-US'))
    assert.equal(tokenTitle(n), n.toLocaleString('en-US') + ' Token')
  }
  assert.equal(tokenLabel(1_234_500), '1.23M（1,234,500）')
})

test('Unknown tokens, small rates and signed deltas are distinct', () => {
  for (const n of [null, undefined, NaN, Infinity]) {
    assert.equal(tokens(n), '未知')
    assert.equal(tokenTitle(n), undefined)
  }
  assert.equal(tokens(0.0001), '<0.01')
  assert.equal(tokens(15.778), '15.78')
  assert.equal(tokens(12000.75), '12K')
  assert.equal(tokens(1_260 - 18_426), '−17.17K')
  assert.equal(tokens(1_000_003 - 1_000_002), '1')
})
