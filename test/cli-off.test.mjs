import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createServer } from '../src/dashboard.mjs'
import { startJob } from '../src/jobrunner.mjs'
import { createJob, listJobs, updateResult } from '../src/jobstore.mjs'
import { clearOverride, cliOff, setOverride } from '../src/overrides.mjs'
import { evaluateCandidate, resolveChain, route } from '../src/router.mjs'
import { refreshQuota } from '../src/routing/quota-gate.mjs'
import { getDb, insertAgentMessage, listAgentMessages } from '../src/storage/index.mjs'
import { agentsQuotaTool, defaultPairs } from '../src/tools/agents.mjs'
import { jobReplyTool } from '../src/tools/jobs.mjs'

// A whole CLI turned off is stored next to the per-model holds, as "<agent>:*".

function hub(extra = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-cli-off-'))
  return { ...process.env, AGENT_HUB_HOME: home, AGENT_HUB_AGYS: 'off', ...extra }
}
const agentsOf = (list) => [...new Set(list.map((c) => c.agent))]

test('a CLI turned off leaves every task, says why, and comes back when it is turned on', async () => {
  const env = hub()
  const before = resolveChain('triage', env).chain
  assert.ok(agentsOf(before).includes('codex'))

  setOverride('codex:*', { hold: true }, env)
  assert.equal(cliOff('codex', env), true)
  assert.ok(!agentsOf(resolveChain('triage', env).steps).includes('codex'))
  const answer = await route({ taskType: 'triage', env })
  assert.ok(!agentsOf([answer.primary, ...answer.fallbacks]).includes('codex'))
  assert.deepEqual(answer.skipped.filter((s) => s.agent === 'codex'), [{ agent: 'codex', model: 'default', reason: 'cli_off' }])
  assert.deepEqual(evaluateCandidate({ agent: 'codex', model: 'default' }, env), { usable: false, reason: 'cli_off' })

  setOverride('codex:*', { hold: false }, env)
  assert.deepEqual(resolveChain('triage', env).chain, before)
  setOverride('codex:*', { hold: true }, env)
  clearOverride('codex:*', env)
  assert.deepEqual(resolveChain('triage', env).chain, before)
})

test('a parallel reviewer whose CLI is off leaves the other one alone in the step', () => {
  const env = hub()
  assert.equal(resolveChain('adversarial-review', env).chain[0].parallelWith.agent, 'copilot')
  setOverride('copilot:*', { hold: true }, env)
  const [first] = resolveChain('adversarial-review', env).chain
  assert.equal(first.agent, 'agy')
  assert.equal(first.parallelWith, undefined)
})

test('Claude Code cannot be turned off', async () => {
  const env = hub()
  setOverride('claude:*', { hold: true }, env)
  assert.equal(cliOff('claude', env), false)
  assert.equal((await route({ taskType: 'architecture', env })).primary.agent, 'claude')
})

test('startJob refuses a CLI that is off before any job exists, and holds of one model still do not', () => {
  const env = hub()
  const job = { agent: 'codex', model: 'default', task: 't', cwd: env.AGENT_HUB_HOME, env }
  setOverride('codex:*', { hold: true }, env)
  assert.throws(() => startJob(job), (e) => e.code === 'cli_off' && e.errorKind === 'cli_off' && /codex is turned off.*Setup/i.test(e.message))
  assert.equal(listJobs(env).length, 0)

  setOverride('codex:*', { hold: false }, env)
  setOverride('codex:default', { hold: true }, env)
  const reached = new Error('reached the adapter')
  assert.throws(() => startJob({ ...job, adapterFor: () => { throw reached } }), reached)
})

test('status and quota leave a CLI that is off alone', async () => {
  const env = hub({ AGENT_HUB_QUOTA_ROUTING: 'skip' })
  fs.writeFileSync(path.join(env.AGENT_HUB_HOME, 'discovery.json'), JSON.stringify({ codex: { models: [] } }))
  const asked = []
  const fetchUsageFn = async ({ providers }) => {
    asked.push(providers)
    return {}
  }
  assert.ok(agentsOf(defaultPairs({ env })).includes('codex'))
  assert.ok(agentsOf(await agentsQuotaTool({ env, fetchUsageFn })).includes('codex'))
  await refreshQuota({ env, fetchUsageFn })
  assert.ok(asked.every((p) => p.includes('codex')))

  asked.length = 0
  setOverride('codex:*', { hold: true }, env)
  assert.ok(!agentsOf(defaultPairs({ env })).includes('codex'))
  assert.ok(!agentsOf(await agentsQuotaTool({ env, fetchUsageFn })).includes('codex'))
  await refreshQuota({ env, fetchUsageFn })
  assert.equal(asked.length, 2)
  assert.ok(asked.every((p) => p.length && !p.includes('codex')))
})

test('the dashboard turns a CLI off and on through /api/overrides', async () => {
  const env = hub()
  const server = createServer({ env })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const set = (hold) => fetch(`${base}/api/overrides`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agent: 'codex', model: '*', hold }) })
  const used = async () => (await (await fetch(`${base}/api/routes`)).json()).tasks.flatMap((t) => t.steps).some((s) => s.agent === 'codex')
  try {
    assert.equal(await used(), true)
    assert.equal((await set(true)).status, 200)
    assert.equal(await used(), false)
    assert.equal((await (await fetch(`${base}/api/config`)).json()).overrides['codex:*'].hold, true)
    await set(false)
    assert.equal(await used(), true)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('a reply refused because the CLI is off keeps the notices waiting for that agent', async () => {
  const env = hub()
  const { jobId } = createJob({ agent: 'codex', model: 'default', task: 't', cwd: env.AGENT_HUB_HOME, env })
  updateResult(jobId, { status: 'succeeded', sessionId: 's', executionId: 'exec_1' }, env)
  insertAgentMessage(getDb(env), { id: 'm1', kind: 'notice', from_agent: 'agy', to_agent: 'codex', text: 'hi', root_execution_id: 'exec_1', created_at: new Date().toISOString() })
  setOverride('codex:*', { hold: true }, env)
  await assert.rejects(async () => jobReplyTool({ jobId, message: 'm', env }), { code: 'cli_off' })
  assert.equal(listAgentMessages(getDb(env), { to: ['codex'], rootExecutionId: 'exec_1', unreadOnly: true }).length, 1)
  assert.equal(listJobs(env).length, 1)
})

test('the accounts of Antigravity are not read while it is off, and its mode is kept', async () => {
  const env = hub()
  setOverride('agy:*', { hold: true }, env)
  const server = createServer({ env })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const body = await (await fetch(`http://127.0.0.1:${server.address().port}/api/providers`)).json()
    assert.deepEqual([body.available, body.reason, body.mode, body.profiles], [false, 'Antigravity is turned off.', 'off', []])
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
