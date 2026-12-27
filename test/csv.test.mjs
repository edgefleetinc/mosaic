import assert from 'node:assert/strict'
import test from 'node:test'
import { csvField } from '../examples/tanstack/src/shipping/csv.js'

test('the packing export escapes text cells and preserves signed numbers', () => {
  for (const value of ['=1+1', '+12', '-5', ' @order', '\tentry', '\rrow', '\nrow']) {
    assert.equal(csvField(value), `"'${value}"`)
  }
  assert.equal(csvField(-5), '"-5"')
  assert.equal(csvField(0), '"0"')
  assert.equal(csvField('2" ribbon, red'), '"2"" ribbon, red"')
})
