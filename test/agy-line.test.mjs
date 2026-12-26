import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const EFFORTS = ['low', 'medium', 'high', 'xhigh']
const line = (id) => EFFORTS.map((effort) => `${id}-${effort}`)
const HYDROGEN = line('gemini-4-hydrogen')
const HELIUM = line('gemini-helium')

function home(models, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-agy-line-'))
  const row = { agent: 'agy', models: models.map((id) => ({ id })), checkedAt: new Date().toISOString(), error: null, ...extra }
  fs.writeFileSync(path.join(dir, 'discovery.json'), JSON.stringify({ agy: row }))
  return { dir, env: { ...process.env, AGENT_HUB_HOME: dir } }
}

const { agyLineView, setAgyEffort, setAgyLine } = await import('../src/agy-line.mjs')
const { resolveChain, route } = await import('../src/router.mjs')
const { defaultPairs } = await import('../src/tools/agents.mjs')
const { pruneCacheForMap } = await import('../src/discovery.mjs')
const { setOverride } = await import('../src/overrides.mjs')

const agyModels = (taskType, env) => resolveChain(taskType, env).chain.filter((s) => s.agent === 'agy').map((s) => s.model)

test('the view lists the lines that cover every effort the tasks use, and the one in use', () => {
  const { env } = home([...HELIUM, ...HYDROGEN, 'gemini-3.1-pro-low', 'gemini-3.1-pro-high', 'gpt-oss-120b-medium', 'claude-sonnet-4-6'])
  const view = agyLineView({ env })
  assert.deepEqual(view.lines, [
    { id: 'gemini-helium', efforts: EFFORTS, accounts: null },
    { id: 'gemini-4-hydrogen', efforts: EFFORTS, accounts: null },
  ])
  assert.equal(view.chosen, null)
  assert.equal(view.inUse, 'gemini-4-hydrogen')
  assert.equal(view.catalogAvailable, true)
})

test('without a choice the tasks keep their pinned line while it is listed', () => {
  const { env } = home([...HELIUM, ...HYDROGEN])
  assert.equal(agyModels('recon', env)[0], 'gemini-4-hydrogen-low')
})

test('a chosen line takes every agy task at the same effort, and is stored', async () => {
  const { dir, env } = home([...HELIUM, ...HYDROGEN])
  assert.equal(setAgyLine({ line: 'gemini-helium', env }).inUse, 'gemini-helium')
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'model-policy.json'), 'utf8')).agy.line, 'gemini-helium')
  assert.equal(agyModels('recon', env)[0], 'gemini-helium-low')
  assert.equal(agyModels('mechanical-edit', env)[0], 'gemini-helium-medium')
  assert.equal(agyModels('ui-test', env)[0], 'gemini-helium-high')
  // Steps pinned to another model are not part of the line.
  assert.equal(resolveChain('adversarial-review', env).chain[0].model, 'claude-sonnet-4-6')
  assert.equal((await route({ taskType: 'recon', env })).primary.model, 'gemini-helium-low')
})

test('choosing a line keeps the opencode decisions, and null goes back to the pinned line', () => {
  const { dir, env } = home([...HELIUM, ...HYDROGEN])
  const file = path.join(dir, 'model-policy.json')
  fs.writeFileSync(file, JSON.stringify({ opencode: { order: ['a'] } }))
  setAgyLine({ line: 'gemini-helium', env })
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).opencode, { order: ['a'] })
  assert.equal(setAgyLine({ line: null, env }).inUse, 'gemini-4-hydrogen')
})

test('a line agy does not list is refused and nothing is written', () => {
  const { dir, env } = home(HYDROGEN)
  assert.throws(() => setAgyLine({ line: 'gemini-helium', env }), /agy does not list/)
  assert.throws(() => setAgyLine({ line: 7, env }), /agy does not list/)
  assert.equal(fs.existsSync(path.join(dir, 'model-policy.json')), false)
})

test('when the line in use is retired the tasks move to a gemini line agy still lists', () => {
  const pinnedGone = home(HELIUM)
  assert.equal(agyModels('recon', pinnedGone.env)[0], 'gemini-helium-low')

  const chosenGone = home([...HELIUM, ...HYDROGEN])
  setAgyLine({ line: 'gemini-helium', env: chosenGone.env })
  fs.writeFileSync(path.join(chosenGone.dir, 'discovery.json'), JSON.stringify({ agy: { models: HYDROGEN.map((id) => ({ id })), error: null } }))
  assert.equal(agyModels('recon', chosenGone.env)[0], 'gemini-4-hydrogen-low')
})

test('a newer version of the pinned line still wins over another line', () => {
  const { env } = home([...HELIUM, ...line('gemini-5-hydrogen')])
  assert.equal(agyModels('recon', env)[0], 'gemini-5-hydrogen-low')
})

test('a failed catalog changes nothing: the choice, or the pinned line, stays', () => {
  const { dir, env } = home([], { error: 'timed out' })
  assert.equal(agyModels('recon', env)[0], 'gemini-4-hydrogen-low')
  fs.writeFileSync(path.join(dir, 'model-policy.json'), JSON.stringify({ agy: { line: 'gemini-helium' } }))
  assert.equal(agyModels('recon', env)[0], 'gemini-helium-low')
})

test('a hold on a model of the chosen line is honored', async () => {
  const { env } = home([...HELIUM, ...HYDROGEN])
  setAgyLine({ line: 'gemini-helium', env })
  setOverride('agy:gemini-helium-low', { hold: true }, env)
  const answer = await route({ taskType: 'recon', env })
  assert.ok(answer.skipped.some((s) => s.model === 'gemini-helium-low' && s.reason === 'held'))
})

test('the chosen line is the one checked, and its checks survive the cache prune', () => {
  const { dir, env } = home([...HELIUM, ...HYDROGEN])
  setAgyLine({ line: 'gemini-helium', env })
  const checked = defaultPairs({ env }).map((p) => p.model)
  assert.ok(checked.includes('gemini-helium-low'))
  assert.ok(!checked.includes('gemini-4-hydrogen-low'))
  const cache = path.join(dir, 'preflight-cache.json')
  fs.writeFileSync(cache, JSON.stringify({ 'agy:gemini-helium-low': { status: 'ready' }, 'agy:gemini-4-hydrogen-low': { status: 'ready' } }))
  pruneCacheForMap(env)
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(cache, 'utf8'))), ['agy:gemini-helium-low'])
})

test('a task can use another effort of the line, and only that task changes', () => {
  const { dir, env } = home([...HELIUM, ...HYDROGEN])
  setAgyEffort({ taskType: 'ui-test', effort: 'xhigh', env })
  assert.equal(agyModels('ui-test', env)[0], 'gemini-4-hydrogen-xhigh')
  assert.equal(agyModels('call-chain-trace', env)[0], 'gemini-4-hydrogen-high')
  setAgyLine({ line: 'gemini-helium', env })
  assert.equal(agyModels('ui-test', env)[0], 'gemini-helium-xhigh')
  assert.ok(defaultPairs({ env }).some((p) => p.model === 'gemini-helium-xhigh'))
  const cache = path.join(dir, 'preflight-cache.json')
  fs.writeFileSync(cache, JSON.stringify({ 'agy:gemini-helium-xhigh': { status: 'ready' } }))
  assert.equal(pruneCacheForMap(env).remaining, 1)
})

test('an effort the line in use does not offer is refused, and a stored one gives way to the pinned effort', () => {
  const { dir, env } = home([...HELIUM, ...HYDROGEN])
  assert.throws(() => setAgyEffort({ taskType: 'ui-test', effort: 'max', env }), /does not offer the effort "max"/)
  setAgyEffort({ taskType: 'ui-test', effort: 'xhigh', env })
  const models = HYDROGEN.filter((id) => !id.endsWith('xhigh')).map((id) => ({ id }))
  fs.writeFileSync(path.join(dir, 'discovery.json'), JSON.stringify({ agy: { models, error: null } }))
  assert.equal(agyModels('ui-test', env)[0], 'gemini-4-hydrogen-high')
})

test('an effort agy adds later is offered as soon as it lists it', () => {
  const { env } = home([...HELIUM, 'gemini-helium-max'])
  assert.deepEqual(agyLineView({ env }).lines[0].efforts, [...EFFORTS, 'max'])
})
