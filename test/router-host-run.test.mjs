import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { seedOpencodeCatalog } from './helpers/opencode-catalog.mjs'

function tmpHome() {
  return seedOpencodeCatalog(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-router-host-')))
}

async function fresh(home) {
  process.env.AGENT_HUB_HOME = home
  return import('../src/router.mjs?t=' + Date.now() + Math.random())
}

test('route marks claude primary candidate with runsOn: "host" while keeping agent and model unchanged', async () => {
  const home = tmpHome()
  const { route } = await fresh(home)
  const result = await route({
    taskType: 'implementation-with-repo-rules',
    env: { AGENT_HUB_HOME: home },
  })
  assert.equal(result.primary.agent, 'claude')
  assert.equal(result.primary.model, 'sonnet')
  assert.equal(result.primary.runsOn, 'host')
})

test('route marks claude fallback in recon with runsOn: "host" and leaves external candidates without runsOn', async () => {
  const home = tmpHome()
  const { route } = await fresh(home)
  const result = await route({
    taskType: 'recon',
    env: { AGENT_HUB_HOME: home },
  })

  assert.equal(result.primary.agent, 'agy')
  assert.equal('runsOn' in result.primary, false)
  assert.equal(result.primary.runsOn, undefined)

  const opencodeFallback = result.fallbacks.find((c) => c.agent === 'opencode')
  assert.ok(opencodeFallback, 'expected opencode fallback in recon')
  assert.equal('runsOn' in opencodeFallback, false)

  const claudeFallback = result.fallbacks.find((c) => c.agent === 'claude')
  assert.ok(claudeFallback, 'expected claude fallback in recon')
  assert.equal(claudeFallback.model, 'haiku')
  assert.equal(claudeFallback.runsOn, 'host')
})

test('route does not mutate DELEGATION_MAP when annotating runsOn: "host"', async () => {
  const home = tmpHome()
  const { route, DELEGATION_MAP } = await fresh(home)
  await route({ taskType: 'recon', env: { AGENT_HUB_HOME: home } })

  const rawClaude = DELEGATION_MAP.recon.chain.find((c) => c.agent === 'claude')
  assert.ok(rawClaude)
  assert.equal('runsOn' in rawClaude, false)
})
