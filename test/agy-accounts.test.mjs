import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { listAgentModels } from '../src/model-list.mjs'
import { discoverCli } from '../src/discovery.mjs'
import { runPreflight } from '../src/preflight.mjs'
import { resolveAgyProfile, resolveAgyProfileSync } from '../src/providers/agys.mjs'
import { agyLineView } from '../src/agy-line.mjs'
import { DiscoveryEntry } from '../src/schemas.mjs'

const line = (id) => ['low', 'medium', 'high'].map((effort) => `${id}-${effort}`)
const HELIUM = line('gemini-helium')
const NEON = line('gemini-neon')
const LIST = 'PROFILE   PRIO  EMAIL  STATUS\nhome      2     (-)    active (default)\nwork      1     (-)    active\nold       3     (-)    disabled\n'
const stdout = (ids) => ({ code: 0, stderr: '', stdout: ids.map((id) => `${id}\t${id}\n`).join('') })

function setup({ discovery, mode } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-agy-accounts-'))
  fs.writeFileSync(path.join(dir, 'agy'), '#!/bin/sh\n', { mode: 0o755 })
  if (discovery) fs.writeFileSync(path.join(dir, 'discovery.json'), JSON.stringify({ agy: discovery }))
  if (mode) fs.writeFileSync(path.join(dir, 'agys-mode.json'), JSON.stringify(mode))
  return { AGENT_HUB_HOME: dir, PATH: dir }
}

/** `accounts`: what each account's list answers; `base`: what plain agy answers. */
function runner({ accounts = {}, base = HELIUM }) {
  const calls = []
  const run = async (cmd, args) => {
    calls.push([cmd, ...args].join(' '))
    if (args[0] === '--version') return { code: 0, stdout: '1.6.4\n', stderr: '' }
    if (cmd === 'agys' && args[0] === 'list') return Object.keys(accounts).length ? { code: 0, stdout: LIST, stderr: '' } : { code: 127, stdout: '', stderr: 'not found' }
    if (cmd === 'agys') return accounts[args[1]] ?? { code: 1, stdout: '', stderr: 'boom' }
    return stdout(base)
  }
  run.calls = calls
  return run
}

const row = (profiles) => ({ agent: 'agy', error: null, checkedAt: new Date().toISOString(), models: [...new Set(Object.values(profiles).flat())].map((id) => ({ id })), profiles })
const ids = (answer) => answer.models.map((m) => m.id)

test('the agy catalog joins the models of every enabled account and remembers whose they are', async () => {
  const commandRunner = runner({ accounts: { home: stdout(HELIUM), work: stdout([...HELIUM, ...NEON]) } })
  const entry = await discoverCli('agy', { env: setup(), commandRunner })
  assert.equal(entry.error, null)
  assert.deepEqual(ids(entry), [...HELIUM, ...NEON])
  assert.deepEqual(entry.profiles, { home: HELIUM, work: [...HELIUM, ...NEON] })
  assert.deepEqual(DiscoveryEntry.parse(entry).profiles, entry.profiles)
  assert.ok(!commandRunner.calls.some((c) => c.includes('run old')), 'a disabled account is not asked')
  assert.ok(!commandRunner.calls.includes('agy models'))
})

test('a model only one account has passes its preflight', async () => {
  const commandRunner = runner({ accounts: { home: stdout(HELIUM), work: stdout(NEON) } })
  const entry = await runPreflight({ agent: 'agy', model: 'gemini-neon-low', cwd: '/tmp', env: setup(), commandRunner, level: 'L1' })
  assert.equal(entry.status, 'ready')
})

test('an account that does not answer keeps the models it had', async () => {
  const env = setup({ discovery: row({ home: HELIUM, work: NEON }) })
  const answer = await listAgentModels({ agent: 'agy', env, commandRunner: runner({ accounts: { home: stdout(HELIUM) } }) })
  assert.deepEqual(answer.profiles, { home: HELIUM, work: NEON })
  assert.deepEqual(ids(answer), [...HELIUM, ...NEON])
})

test('without agys, with it off, or with no account answering, plain agy is asked', async () => {
  const cases = [
    [setup(), runner({})],
    [setup({ mode: { mode: 'off' } }), runner({ accounts: { home: stdout(NEON) } })],
    [setup(), runner({ accounts: { nobody: stdout(NEON) } })],
  ]
  for (const [env, commandRunner] of cases) {
    const answer = await listAgentModels({ agent: 'agy', env, commandRunner })
    assert.deepEqual(ids(answer), HELIUM)
    assert.equal(answer.profiles, undefined)
  }
})

test('with one account pinned only its models count', async () => {
  const env = setup({ mode: { mode: 'profile', profile: 'work' } })
  const answer = await listAgentModels({ agent: 'agy', env, commandRunner: runner({ accounts: { home: stdout(HELIUM), work: stdout(NEON) } }) })
  assert.deepEqual(ids(answer), NEON)
})

test('a job goes to an account that has its model, in both resolvers', async () => {
  const env = setup({ discovery: row({ home: HELIUM, work: [...HELIUM, ...NEON] }) })
  const profiles = [{ name: 'home', active: true, priority: 2 }, { name: 'work', active: false, priority: 1 }]
  const common = { env, listJobsFn: () => [], reservations: new Map() }
  const later = (model) =>
    resolveAgyProfile({ ...common, model, runCommandFn: async () => ({ code: 0 }), listFn: async () => profiles, quotaFn: async () => ({}) })
  assert.equal((await later('gemini-neon-low')).profile, 'work')
  assert.equal((await later('gemini-helium-low')).profile, 'home')

  // One cache for both models: they share a quota group, not their accounts.
  const cache = new Map()
  const execFn = (_cmd, args) => (args[0] === 'list' ? LIST.replace(/old.*\n/, '') : '')
  const now = (model) => resolveAgyProfileSync({ ...common, model, cache, execFn })
  assert.equal(now('gemini-helium-low').profile, 'home')
  assert.equal(now('gemini-neon-low').profile, 'work')
  assert.equal(now('gemini-neon-low').profiles.find((p) => p.name === 'home').status, 'unavailable')
  assert.equal(now('gemini-helium-low').profile, 'home')
})

test('an account never listed, or a model no account lists, does not change the choice', async () => {
  const pick = (env, model) =>
    resolveAgyProfile({
      env, model, listJobsFn: () => [], reservations: new Map(), runCommandFn: async () => ({ code: 0 }), quotaFn: async () => ({}),
      listFn: async () => [{ name: 'home', active: true, priority: 2 }, { name: 'work', active: false, priority: 1 }],
    })
  assert.equal((await pick(setup({ discovery: row({ work: NEON }) }), 'gemini-neon-low')).profile, 'home')
  assert.equal((await pick(setup({ discovery: row({ home: HELIUM, work: HELIUM }) }), 'gemini-argon-low')).profile, 'home')
})

test('the dashboard says which accounts offer a line when not all do', () => {
  const env = setup({ discovery: row({ home: HELIUM, work: [...HELIUM, ...NEON] }) })
  assert.deepEqual(agyLineView({ env }).lines.map(({ id, accounts }) => [id, accounts]), [['gemini-helium', null], ['gemini-neon', ['work']]])
})
