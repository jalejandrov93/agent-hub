import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createServer } from '../src/dashboard.mjs'
import { chainHash } from '../src/proposals.mjs'
import { DELEGATION_MAP, route } from '../src/router.mjs'

// setup-redesign T1: what the Setup pages read and change. The routes view
// must say what route() says, so every rule is checked on both.

const FREE = [{ input: 0, output: 0 }]
const NOW = new Date().toISOString()
const gone = (model) => ({ agent: 'agy', model, status: 'unavailable', reason: 'model not listed by agy', checkedAt: NOW })

async function withHub(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-routes-'))
  const env = { ...process.env, AGENT_HUB_HOME: home, AGENT_HUB_AGYS: 'off' }
  const write = (name, data) => fs.writeFileSync(path.join(home, name), JSON.stringify(data))
  write('discovery.json', { opencode: { checkedAt: NOW, error: null, models: [{ id: 'opencode/a-free', cost: FREE }, { id: 'opencode/b-free', cost: FREE }] } })
  write('preflight-cache.json', { 'agy:claude-sonnet-4-6': gone('claude-sonnet-4-6'), 'agy:claude-opus-4-6-thinking': gone('claude-opus-4-6-thinking') })
  const server = createServer({ env })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const call = async (url, method = 'GET', data) => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: data && JSON.stringify(data) })
    return { status: res.status, body: await res.json() }
  }
  const task = async (name) => (await call('/api/routes')).body.tasks.find((t) => t.taskType === name)
  try {
    return await fn({ env, home, write, call, task })
  } finally {
    await new Promise((resolve) => server.close(resolve))
    fs.rmSync(home, { recursive: true, force: true })
  }
}
const brief = (t) => t.steps.map((s) => `${s.agent}:${s.model} ${s.state}${s.reason ? ` ${s.reason}` : ''}`)

test('GET /api/routes lists every task with who takes it now, what follows and why a step is skipped', async () => {
  await withHub(async ({ env, call, task }) => {
    const { status, body } = await call('/api/routes')
    assert.equal(status, 200)
    assert.equal(body.tasks.length, 12)
    assert.deepEqual(brief(await task('recon')), ['agy:gemini-4-hydrogen-low now', 'opencode:@free next', 'claude:haiku next'])
    assert.deepEqual((await task('recon')).steps[1].models, ['opencode/a-free', 'opencode/b-free'])
    assert.equal(brief(await task('ui-test')).at(-1), 'agy:claude-sonnet-4-6 skipped cached_unavailable')
    const review = await task('adversarial-review')
    assert.ok(review.steps.every((s) => s.state === 'skipped'))
    assert.deepEqual(review.steps[0].parallel, { agent: 'copilot', model: 'auto', reason: null })
    for (const t of body.tasks) {
      const { primary } = await route({ taskType: t.taskType, env })
      const now = t.steps.find((s) => s.state === 'now')
      assert.equal(now ? (now.models?.[0] ?? now.model) : null, primary?.model ?? null, t.taskType)
    }
  })
})

test('a model turned off gives its tasks to the next step, and a pool can be turned off as one', async () => {
  await withHub(async ({ env, call, task }) => {
    await call('/api/overrides', 'POST', { agent: 'agy', model: 'gemini-4-hydrogen-low', hold: true })
    assert.deepEqual(brief(await task('recon')), ['agy:gemini-4-hydrogen-low skipped held', 'opencode:@free now', 'claude:haiku next'])
    await call('/api/overrides', 'POST', { agent: 'opencode', model: '@free', hold: true })
    assert.deepEqual(brief(await task('recon')), ['agy:gemini-4-hydrogen-low skipped held', 'opencode:@free skipped held', 'claude:haiku now'])
    const r = await route({ taskType: 'recon', env })
    assert.equal(r.primary.model, 'haiku')
    assert.ok(r.skipped.some((s) => s.model === '@free' && s.reason === 'held'))
  })
})

test('a removed model leaves its tasks, its parallel reviewer takes the step, and it can be put back', async () => {
  await withHub(async ({ env, call, task }) => {
    assert.equal((await route({ taskType: 'adversarial-review', env })).primary, null)
    await call('/api/overrides', 'POST', { agent: 'agy', model: 'claude-sonnet-4-6', removed: true })
    assert.deepEqual(brief(await task('adversarial-review')), ['copilot:auto now', 'agy:claude-opus-4-6-thinking skipped cached_unavailable'])
    assert.deepEqual((await task('ui-test')).steps.map((s) => s.model), ['gemini-4-hydrogen-high'])
    assert.equal((await route({ taskType: 'adversarial-review', env })).primary.agent, 'copilot')
    assert.deepEqual((await call('/api/routes')).body.removed, [{ agent: 'agy', model: 'claude-sonnet-4-6', tasks: ['adversarial-review', 'ui-test'] }])
    await call('/api/overrides', 'POST', { agent: 'agy', model: 'claude-sonnet-4-6', removed: false })
    assert.equal((await task('adversarial-review')).steps.length, 2)
    assert.deepEqual((await call('/api/routes')).body.removed, [])
  })
})

test('a successor that stands in for a vanished model can be removed too', async () => {
  await withHub(async ({ env, write, call, task }) => {
    write('discovery.json', { agy: { checkedAt: NOW, error: null, models: [{ id: 'claude-sonnet-5-0' }, { id: 'claude-opus-4-6-thinking' }] } })
    write('preflight-cache.json', {})
    assert.equal((await route({ taskType: 'adversarial-review', env })).primary.model, 'claude-sonnet-5-0')
    await call('/api/overrides', 'POST', { agent: 'agy', model: 'claude-sonnet-5-0', removed: true })
    const after = await route({ taskType: 'adversarial-review', env })
    assert.equal(after.primary.agent, 'copilot')
    assert.ok(![after.primary, ...after.fallbacks].some((c) => c.model === 'claude-sonnet-5-0'))
    assert.deepEqual(after.substitutions ?? [], [])
    assert.deepEqual(brief(await task('adversarial-review')), ['copilot:auto now', 'agy:claude-opus-4-6-thinking next'])
    const removed = async () => (await call('/api/routes')).body.removed
    assert.deepEqual(await removed(), [{ agent: 'agy', model: 'claude-sonnet-5-0', tasks: ['adversarial-review', 'ui-test'] }])
    await call('/api/overrides', 'POST', { agent: 'agy', model: 'claude-sonnet-5-0', removed: false })
    assert.equal((await route({ taskType: 'adversarial-review', env })).primary.model, 'claude-sonnet-5-0')
  })
})

test('reopening a proposal undoes it, and brings back the one it replaced', async () => {
  await withHub(async ({ write, call }) => {
    const p = (id, status) => ({ id, taskType: 'triage', chainHash: 'x', kind: 'reorder', fromOrder: [], toOrder: [], evidence: {}, reason: 'r', status, createdAt: NOW, decidedAt: null })
    write('proposals.json', { version: 1, proposals: [p('old', 'accepted'), p('new', 'pending')] })
    const now = async () => Object.fromEntries((await call('/api/proposals')).body.proposals.map((x) => [x.id, x.status]))
    await call('/api/proposals/new/accept', 'POST')
    assert.deepEqual(await now(), { old: 'superseded', new: 'accepted' })
    assert.equal((await call('/api/proposals/new/reopen', 'POST')).body.status, 'pending')
    assert.deepEqual(await now(), { old: 'accepted', new: 'pending' })
    assert.equal((await call('/api/proposals/new/reopen', 'POST')).status, 400)
  })
})

test('reopening a learning makes it pending again', async () => {
  await withHub(async ({ call }) => {
    const { body } = await call('/api/learnings', 'POST', { text: 'Use the real database.' })
    await call(`/api/learnings/${body.id}/approve`, 'POST')
    const res = await call(`/api/learnings/${body.id}/reopen`, 'POST')
    assert.equal(res.body.status, 'pending')
    assert.equal(res.body.decidedAt, null)
  })
})

test('undoing several accepted proposals one by one walks back through each of them', async () => {
  await withHub(async ({ write, call }) => {
    const p = (id, status) => ({ id, taskType: 'triage', chainHash: 'x', kind: 'reorder', fromOrder: [], toOrder: [], evidence: {}, reason: 'r', status, createdAt: NOW, decidedAt: null })
    write('proposals.json', { version: 1, proposals: [p('first', 'accepted'), p('second', 'pending'), p('third', 'pending')] })
    const now = async () => (await call('/api/proposals')).body.proposals.map((x) => x.status)
    await call('/api/proposals/second/accept', 'POST')
    await call('/api/proposals/third/accept', 'POST')
    await call('/api/proposals/third/reopen', 'POST')
    assert.deepEqual(await now(), ['superseded', 'accepted', 'pending'])
    await call('/api/proposals/second/reopen', 'POST')
    assert.deepEqual(await now(), ['accepted', 'pending', 'pending'])
  })
})

test('reopening restores a proposal replaced before the hub recorded which one replaced it', async () => {
  await withHub(async ({ write, call }) => {
    const p = (id, status, taskType, decidedAt) => ({ id, taskType, chainHash: 'x', kind: 'reorder', fromOrder: [], toOrder: [], evidence: {}, reason: 'r', status, createdAt: NOW, decidedAt })
    write('proposals.json', { version: 1, proposals: [p('replaced', 'superseded', 'triage', NOW), p('earlier', 'superseded', 'triage', '2026-01-01T00:00:00.000Z'), p('other', 'superseded', 'recon', NOW), p('current', 'accepted', 'triage', NOW)] })
    await call('/api/proposals/current/reopen', 'POST')
    assert.deepEqual((await call('/api/proposals')).body.proposals.map((x) => x.status), ['accepted', 'superseded', 'superseded', 'pending'])
  })
})

test('a model that fills two places of a chain is one step', async () => {
  await withHub(async ({ write, task }) => {
    const add = { agent: 'agy', model: 'claude-sonnet-5-0', mode: 'read' }
    write('discovery.json', { agy: { checkedAt: NOW, error: null, models: [{ id: 'claude-sonnet-5-0' }, { id: 'claude-opus-4-6-thinking' }] } })
    write('proposals.json', { version: 1, proposals: [{ id: 'a', taskType: 'adversarial-review', chainHash: chainHash(DELEGATION_MAP['adversarial-review'].chain), kind: 'add_candidate', addCandidate: add, fromOrder: [], toOrder: [], evidence: {}, reason: 'r', status: 'accepted', createdAt: NOW, decidedAt: NOW }] })
    write('preflight-cache.json', {})
    assert.deepEqual(brief(await task('adversarial-review')), ['agy:claude-sonnet-5-0 now', 'agy:claude-opus-4-6-thinking next'])
  })
})

test('the event log disappearing just before it is read does not take the dashboard down', async () => {
  await withHub(async ({ home, write, call }) => {
    const log = path.join(home, 'events.jsonl')
    const { statSync } = fs
    let reads = 0
    // The log is there when its size is checked and gone when it is opened.
    const stat = mock.method(fs, 'statSync', (file, ...rest) => (file === log ? (reads++, { size: 10 }) : statSync(file, ...rest)))
    const crashes = []
    const crash = (error) => crashes.push(error.message)
    process.on('uncaughtException', crash)
    try {
      write('events.jsonl', {})
      fs.rmSync(log)
      for (let i = 0; !reads && i < 500; i++) await new Promise((resolve) => setTimeout(resolve, 10))
      assert.ok(reads > 0, 'the dashboard noticed the log')
      await new Promise((resolve) => setTimeout(resolve, 100))
      assert.deepEqual(crashes, [])
      assert.equal((await call('/api/learnings')).status, 200)
    } finally {
      stat.mock.restore()
      process.off('uncaughtException', crash)
    }
  })
})
