import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createQuietMeter } from '../src/quiet-meter.mjs'

test('the quiet meter keeps the longest silence, ignores start-up and counts the end', () => {
  let t = 0
  const meter = createQuietMeter(() => t)
  assert.equal(meter.longest(), null)
  t = 50_000
  meter.mark()
  t = 53_000
  meter.mark()
  assert.equal(meter.longest(), 3000)
  t = 60_000
  assert.equal(meter.longest(), 7000)
})
