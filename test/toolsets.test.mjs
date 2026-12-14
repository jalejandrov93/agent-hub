import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { InMemoryTransport } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { TOOLSETS, resolveToolset, isToolEnabled } from '../src/toolsets.mjs'

// The server reads AGENT_HUB_HOME at call time; set it before building servers.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-toolsets-'))
process.env.AGENT_HUB_HOME = HOME
process.env.AGENT_HUB_DISABLE_STARTUP_DISCOVERY = '1'
const { buildServer } = await import('../src/index.mjs')

/** Build a server on an in-memory transport and read its real tools/list. */
async function toolNames(env) {
  const [clientT, serverT] = InMemoryTransport.createLinkedPair()
  serveStdio(() => buildServer({ env, taskPollMs: 15 }), { transport: serverT })
  const pending = new Map()
  clientT.onmessage = (message) => {
    if (message.id === undefined) return
    pending.get(message.id)?.(message)
    pending.delete(message.id)
  }
  await clientT.start()
  let nextId = 0
  const request = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++nextId
      pending.set(id, resolve)
      clientT.send({
        jsonrpc: '2.0',
        id,
        method,
        params: {
          ...params,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientInfo': { name: 'toolsets-test', version: '1' },
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      })
    })
  try {
    const discover = await request('server/discover')
    assert.ok(discover.result, 'server/discover is served')
    const list = await request('tools/list')
    assert.ok(list.result, 'tools/list is served')
    return list.result.tools.map((tool) => tool.name)
  } finally {
    await clientT.close()
  }
}

const noWarning = () => assert.fail('expected no warning')

test("resolveToolset defaults to full when unset and for 'full'", () => {
  for (const env of [{}, { AGENT_HUB_TOOLSET: 'full' }]) {
    const resolved = resolveToolset(env, { warn: noWarning })
    assert.equal(resolved.name, 'full')
    assert.equal(resolved.allow, null)
  }
})

test("'core' allows exactly the 12 core names", () => {
  const resolved = resolveToolset({ AGENT_HUB_TOOLSET: 'core' }, { warn: noWarning })
  assert.equal(resolved.name, 'core')
  assert.equal(resolved.allow.size, 12)
  assert.deepEqual([...resolved.allow].sort(), [...TOOLSETS.core].sort())
  for (const name of TOOLSETS.core) assert.equal(isToolEnabled(resolved, name), true)
  assert.equal(isToolEnabled(resolved, 'task_assign'), false)
  assert.equal(isToolEnabled({ allow: null }, 'anything'), true)
})

test('an invalid value falls back to full and warns once naming the bad value and the valid ones', () => {
  const warnings = []
  const resolved = resolveToolset({ AGENT_HUB_TOOLSET: 'minimal' }, { warn: (line) => warnings.push(line) })
  assert.equal(resolved.name, 'full')
  assert.equal(resolved.allow, null)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /minimal/)
  assert.match(warnings[0], /full/)
  assert.match(warnings[0], /core/)
})

test('every core tool is registered by the full server, so a rename cannot silently drop one', async () => {
  const full = await toolNames({ ...process.env, AGENT_HUB_TOOLSET: 'full' })
  for (const name of TOOLSETS.core) {
    assert.ok(full.includes(name), `core tool ${name} is registered by the full server`)
  }
})

test('AGENT_HUB_TOOLSET=core exposes exactly the core tools; unset exposes the full list', async () => {
  const unsetEnv = { ...process.env }
  delete unsetEnv.AGENT_HUB_TOOLSET
  const full = await toolNames({ ...process.env, AGENT_HUB_TOOLSET: 'full' })
  const unset = await toolNames(unsetEnv)
  assert.equal(unset.length, full.length)
  assert.deepEqual([...unset].sort(), [...full].sort())

  const core = await toolNames({ ...process.env, AGENT_HUB_TOOLSET: 'core' })
  assert.deepEqual([...core].sort(), [...TOOLSETS.core].sort())
})
