import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { adapterFor } from '../src/adapters/index.mjs'
import { finishAbandonedJobs } from '../src/adopt.mjs'
import { readResult, reconcileOrphans, responsePath, updateResult } from '../src/jobstore.mjs'
import { closeDb } from '../src/storage/index.mjs'
import { acquireWriteLock } from '../src/worktree.mjs'

const SRC = new URL('../src/', import.meta.url).href

/**
 * A hub in its own process starts a job with a real child, and is then killed
 * the hard way. The "agent" is a shell script speaking codex's event stream.
 */
async function startThenKillHub({ script, mode = 'read', writeScope, timeoutS = 60, git = false }) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-adopt-')))
  const env = { ...process.env, AGENT_HUB_HOME: path.join(base, 'home') }
  const cwd = path.join(base, 'work')
  fs.mkdirSync(cwd)
  if (git) {
    const run = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'pipe' })
    run('init', '-q')
    fs.writeFileSync(path.join(cwd, 'a.txt'), 'before\n')
    run('add', '.')
    run('commit', '-qm', 'x')
  }
  const hub = spawn(process.execPath, ['--input-type=module', '-e', `
    const { startJob } = await import('${SRC}jobrunner.mjs')
    const codex = await import('${SRC}adapters/codex.mjs')
    const adapter = { ...codex, id: 'codex', cmd: 'sh', buildArgv: () => ['-c', process.env.SCRIPT], stdinFor: undefined }
    const { job } = await startJob({ agent: 'codex', model: 'default', task: 't', cwd: process.env.WORK, mode: '${mode}', timeoutS: ${timeoutS},
      ${writeScope ? `writeScope: ${JSON.stringify(writeScope)},` : ''} allowlist: [process.env.WORK], adapterFor: () => adapter })
    console.log(JSON.stringify(job))
    setInterval(() => {}, 1000)
  `], { env: { ...env, SCRIPT: script, WORK: cwd }, stdio: ['ignore', 'pipe', 'pipe'] })
  let errors = ''
  hub.stderr.on('data', (chunk) => { errors += chunk })
  const job = await new Promise((resolve, reject) => {
    let out = ''
    hub.stdout.on('data', (chunk) => {
      out += chunk
      if (out.includes('\n')) resolve(JSON.parse(out.split('\n')[0]))
    })
    hub.on('exit', () => reject(new Error(`hub ended early: ${errors}`)))
  })
  assert.equal(job.status, 'running', job.error)
  const kill = () => new Promise((resolve) => {
    hub.on('exit', resolve)
    hub.kill('SIGKILL')
  })
  return { env, cwd, jobId: job.jobId, pid: job.pid, kill, read: () => readResult(job.jobId, env) }
}

const ended = async (pid) => {
  for (let i = 0; i < 200; i++) {
    try { process.kill(pid, 0) } catch { return }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('the agent did not end')
}
const say = (text) => `echo '{"type":"item.completed","item":{"type":"agent_message","text":"${text}"}}'`
const DONE = `echo '{"type":"turn.completed","usage":{"input_tokens":5,"output_tokens":2}}'`

test('a job survives its hub being killed and another process saves its answer once', async () => {
  const job = await startThenKillHub({ script: `sleep 1; ${say('late answer')}; ${DONE}` })
  await job.kill()

  assert.deepEqual(await finishAbandonedJobs({ env: job.env }), [])
  assert.deepEqual(reconcileOrphans(job.env), [])
  assert.equal(job.read().status, 'running')

  await ended(job.pid)
  assert.deepEqual(reconcileOrphans(job.env), [])
  const both = await Promise.all([finishAbandonedJobs({ env: job.env }), finishAbandonedJobs({ env: job.env })])
  assert.deepEqual(both.flat(), [job.jobId])
  assert.equal(job.read().status, 'succeeded')
  assert.equal(fs.readFileSync(responsePath(job.jobId, job.env), 'utf8'), 'late answer')
  assert.equal(fs.readFileSync(path.join(job.env.AGENT_HUB_HOME, 'events.jsonl'), 'utf8').match(/job\.finished/g).length, 1)
  closeDb(job.env)
})

test('a job whose hub is alive is left to it, even when the agent already ended', async () => {
  const job = await startThenKillHub({ script: 'sleep 60' })
  try {
    updateResult(job.jobId, (cur) => ({ owner: { ...cur.owner, agent: { pid: 2 ** 22 - 1, started: null } }, pid: 2 ** 22 - 1 }), job.env)
    assert.deepEqual(await finishAbandonedJobs({ env: job.env }), [])
    assert.deepEqual(reconcileOrphans(job.env), [])
    assert.equal(job.read().status, 'running')
  } finally {
    await job.kill()
    process.kill(-job.pid, 'SIGKILL')
    closeDb(job.env)
  }
})

test('an agent that stopped half way is a failure that keeps what it said', async () => {
  const job = await startThenKillHub({ script: `${say('half')}; sleep 0.3` })
  await job.kill()
  await ended(job.pid)
  await finishAbandonedJobs({ env: job.env })
  const { status, errorKind } = job.read()
  assert.deepEqual({ status, errorKind }, { status: 'failed', errorKind: 'orphaned' })
  assert.equal(fs.readFileSync(responsePath(job.jobId, job.env), 'utf8'), 'half')
  closeDb(job.env)
})

test('an abandoned job is stopped at its timeout', async () => {
  const job = await startThenKillHub({ script: 'sleep 60', timeoutS: 5 })
  await job.kill()
  await finishAbandonedJobs({ env: job.env, now: Date.now() + 40_000 })
  await ended(job.pid)
  assert.equal(job.read().errorKind, 'timeout')
  closeDb(job.env)
})

test('a scoped writer without its hub still applies finished work, and only saves unfinished work', async () => {
  for (const finished of [true, false]) {
    const job = await startThenKillHub({ mode: 'write', writeScope: ['a.txt'], git: true, script: `sleep 0.5; echo after > a.txt; ${say('ok')}; ${finished ? DONE : 'true'}` })
    await job.kill()
    await ended(job.pid)
    await finishAbandonedJobs({ env: job.env })
    const record = job.read()
    assert.equal(record.status, finished ? 'succeeded' : 'failed', record.error)
    assert.equal(record.scratchWrite.applied, finished)
    assert.equal(fs.readFileSync(path.join(job.cwd, 'a.txt'), 'utf8'), finished ? 'after\n' : 'before\n')
    assert.match(fs.readFileSync(path.join(job.env.AGENT_HUB_HOME, 'runs', job.jobId, 'scope.patch'), 'utf8'), /\+after/)
    assert.equal(fs.existsSync(path.join(job.env.AGENT_HUB_HOME, 'scratch', job.jobId)), false)
    closeDb(job.env)
  }
})

test('a folder stays locked while an agent without its hub writes in it', async () => {
  const job = await startThenKillHub({ mode: 'write', script: 'sleep 1' })
  await job.kill()
  const later = Date.now() + 60 * 60 * 1000
  assert.equal(acquireWriteLock({ cwd: job.cwd, jobId: 'other', env: job.env, nowMs: later }).acquired, false)
  await ended(job.pid)
  assert.equal(acquireWriteLock({ cwd: job.cwd, jobId: 'other', env: job.env }).acquired, true)
  closeDb(job.env)
})

test('each agent marks the end of a run in its log', () => {
  const read = (file) => fs.readFileSync(new URL(`./fixtures/${file}`, import.meta.url), 'utf8')
  const ended = [['codex', 'codex/exec-pong.jsonl'], ['opencode', 'opencode/success.jsonl'], ['opencode', 'opencode/v2-no-step-finish.jsonl'], ['gentle-shell', 'gentle-shell/print-ok.jsonl']]
  for (const [agent, file] of ended) {
    const log = read(file)
    assert.equal(adapterFor(agent).ranToEnd(log), true, file)
    assert.equal(adapterFor(agent).ranToEnd(log.split('\n')[0]), false, file)
  }
  assert.equal(adapterFor('opencode').ranToEnd(read('opencode/empty.jsonl')), false)
})
