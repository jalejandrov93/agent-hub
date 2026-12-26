import { test } from 'node:test'
import assert from 'node:assert/strict'
import { listMcpTools } from '../src/index.mjs'

test('dispatch expone waitMode/harness opcionales; delegate no espera', () => {
  const tools = listMcpTools()
  const dispatch = tools.find((t) => t.name === 'dispatch')
  assert.ok(dispatch)
  assert.match(dispatch.description, /waitMode/)
  assert.match(dispatch.description, /waiting/)
  const delegate = tools.find((t) => t.name === 'delegate')
  assert.ok(delegate)
  assert.match(delegate.description, /never waits/)
})

