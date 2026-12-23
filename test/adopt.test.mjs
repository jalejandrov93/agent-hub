import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { adapterFor } from '../src/adapters/index.mjs'
import { finishAbandonedJobs } from '../src/adopt.mjs'
import { startJob } from '../src/jobrunner.mjs'
import { readResult, reconcileOrphans, responsePath, updateResult } from '../src/jobstore.mjs'
import { isRunning, statWithPs } from '../src/process-identity.mjs'
import { closeDb } from '../src/storage/index.mjs'
import { acquireWriteLock } from '../src/worktree.mjs'

const SRC = new URL('../src/', import.meta.url).href

/**
 * A hub in its own process starts a job with a real child, and is then killed
 * the hard way. The "agent" is a shell script speaking codex's event stream.
 */
async function startThenKillHub({ script, mode = 'read', writeScope, timeoutS = 60, git = false, original = 'before\n', verify, isolation }) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-adopt-')))
  const env = { ...process.env, AGENT_HUB_HOME: path.join(base, 'home') }
  const cwd = path.join(base, 'work')
  fs.mkdirSync(cwd)
  if (git) {
    const run = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'pipe' })
    run('init', '-q')
    fs.writeFileSync(path.join(cwd, 'a.txt'), original)
    run('add', '.')
    run('commit', '-qm', 'x')
  }
  const hub = spawn(process.execPath, ['--input-type=module', '-e', `
    const { startJob } = await import('${SRC}jobrunner.mjs')
    const codex = await import('${SRC}adapters/codex.mjs')
    const adapter = { ...codex, id: 'codex', cmd: 'sh', buildArgv: () => ['-c', process.env.SCRIPT], stdinFor: undefined }
    const { job } = await startJob({ agent: 'codex', model: 'default', task: 't', cwd: process.env.WORK, mode: '${mode}', timeoutS: ${timeoutS},
      ${writeScope ? `writeScope: ${JSON.stringify(writeScope)},` : ''} ${verify ? `verify: ${JSON.stringify(verify)},` : ''} ${isolation ? `isolation: '${isolation}',` : ''} allowlist: [process.env.WORK], adapterFor: () => adapter })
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

const until = async (check, what) => {
  for (let i = 0; i < 400; i++) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`timed out waiting for ${what}`)
}
/** The agent and whatever it left in the background are done. */
const quiet = (job) => until(() => !isRunning(job.read().owner.logger), 'the logger')
const say = (text) => `echo '{"type":"item.completed","item":{"type":"agent_message","text":"${text}"}}'`
const DONE = `echo '{"type":"turn.completed","usage":{"input_tokens":5,"output_tokens":2}}'`

test('a job survives its hub being killed and another process saves its answer once', async () => {
  const job = await startThenKillHub({ script: `sleep 1; ${say('late answer')}; ${DONE}` })
  await job.kill()

  assert.deepEqual(await finishAbandonedJobs({ env: job.env }), [])
  assert.deepEqual(reconcileOrphans(job.env), [])
  assert.equal(job.read().status, 'running')

  await quiet(job)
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
    updateResult(job.jobId, (cur) => ({ owner: { ...cur.owner, agent: { pid: 2 ** 22 - 1, started: null }, logger: null }, pid: 2 ** 22 - 1 }), job.env)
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
  await quiet(job)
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
  await quiet(job)
  assert.equal(job.read().errorKind, 'timeout')
  closeDb(job.env)
})

test('a scoped writer without its hub still applies finished work, and only saves unfinished work', async () => {
  for (const finished of [true, false]) {
    const job = await startThenKillHub({ mode: 'write', writeScope: ['a.txt'], git: true, script: `sleep 0.5; echo after > a.txt; ${say('ok')}; ${finished ? DONE : 'true'}` })
    await job.kill()
    await quiet(job)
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
  await quiet(job)
  assert.equal(acquireWriteLock({ cwd: job.cwd, jobId: 'other', env: job.env }).acquired, true)
  closeDb(job.env)
})

test('changes already in the tree are never applied again when the hub dies during the checks', async () => {
  // Inserting a line among equal ones applies cleanly any number of times.
  const job = await startThenKillHub({ mode: 'write', writeScope: ['a.txt'], git: true, original: 'x\n'.repeat(20), script: `sed -i '10a NEW' a.txt; ${say('ok')}; ${DONE}`, verify: [{ name: 'slow', argv: ['sleep', '1'] }] })
  const lines = () => fs.readFileSync(path.join(job.cwd, 'a.txt'), 'utf8').split('\n').filter((line) => line === 'NEW').length
  await until(() => job.read().scratchWrite?.applied, 'the apply')
  await job.kill()
  await finishAbandonedJobs({ env: job.env })
  assert.equal(job.read().status, 'succeeded', job.read().error)
  assert.equal(job.read().scratchWrite.applied, true)
  assert.equal(lines(), 1)
  closeDb(job.env)
})

test('an apply cut short is finished, recognized or reported, and never repeated', async () => {
  const x = 'x\n'.repeat(20)
  const applied = 'x\n'.repeat(10) + 'NEW\n' + 'x\n'.repeat(10)
  const edited = applied.replace('NEW\nx', 'NEW\nedited')
  // Inserting among equal lines: git alone cannot tell any of these apart.
  for (const [moment, left, status, after] of [['before', x, 'succeeded', applied], ['after', applied, 'succeeded', applied], ['after', edited, 'failed', edited]]) {
    const job = await startThenKillHub({ mode: 'write', writeScope: ['a.txt'], git: true, original: x, script: `sleep 0.3; sed -i '10a NEW' a.txt; ${say('ok')}; ${DONE}` })
    await job.kill()
    await quiet(job)
    // A git that dies with its hub at that moment of the real apply.
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-adopt-bin-'))
    const git = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
    fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh
case "$*" in *--check*) ;; *" apply "*|"apply "*) ${moment === 'after' ? `"${git}" "$@"; ` : ''}kill -9 $PPID; exit 1;; esac
exec "${git}" "$@"
`, { mode: 0o755 })
    await new Promise((resolve) => spawn(process.execPath, ['--input-type=module', '-e', `
      const codex = await import('${SRC}adapters/codex.mjs')
      const { finishAbandonedJobs } = await import('${SRC}adopt.mjs')
      await finishAbandonedJobs({ adapterFor: () => codex })
    `], { env: { ...job.env, PATH: `${bin}:${process.env.PATH}` }, stdio: 'ignore' }).on('exit', resolve))
    assert.equal(job.read().status, 'running', 'it died in the middle')
    const file = path.join(job.cwd, 'a.txt')
    assert.equal(fs.readFileSync(file, 'utf8'), moment === 'after' ? applied : x)

    fs.writeFileSync(file, left)
    await finishAbandonedJobs({ env: job.env })
    const record = job.read()
    assert.deepEqual([record.status, record.scratchWrite.applied], [status, status === 'succeeded'], record.error)
    if (status === 'failed') assert.match(record.error, /may be there already/)
    assert.equal(fs.readFileSync(file, 'utf8'), after)
    closeDb(job.env)
  }
})

test('files a read job made in its copy are kept when another process finishes it', async () => {
  const job = await startThenKillHub({ git: true, isolation: 'scratch', script: `sleep 0.5; mkdir .playwright-mcp; echo shot > .playwright-mcp/a.md; ${say('ok')}; ${DONE}` })
  await job.kill()
  await quiet(job)
  await finishAbandonedJobs({ env: job.env })
  const { isolation } = job.read()
  assert.deepEqual(isolation.discardedPaths, ['.playwright-mcp/a.md'])
  assert.equal(fs.readFileSync(isolation.artifacts[0], 'utf8'), 'shot\n')
  assert.equal(fs.existsSync(isolation.dir), false)
  closeDb(job.env)
})

/** Run a job to its end in this process, its hub alive all along. */
async function runToEnd(options) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-adopt-live-')))
  const env = { ...process.env, AGENT_HUB_HOME: path.join(base, 'home') }
  const adapter = { ...adapterFor('codex'), cmd: 'sh', buildArgv: () => ['-c', options.script] }
  const { job, done } = startJob({ agent: 'codex', model: 'default', task: 't', cwd: base, mode: options.mode ?? 'read', allowlist: [base], timeoutS: options.timeoutS ?? 60, adapterFor: () => adapter, env })
  options.started?.(job, env)
  const error = await done.then(() => null, (cause) => cause)
  return { base, env, error, job: readResult(job.jobId, env) }
}

test('writing to /dev/stderr never empties the log', async () => {
  const { job, env } = await runToEnd({ script: `${say('ok')}; ${DONE}; echo bye > /dev/stderr; true` })
  assert.equal(job.status, 'succeeded', job.error)
  closeDb(env)
})

test('a job waits for what the agent left working in the background', async () => {
  const spoke = await runToEnd({ script: `(sleep 0.5; ${say('late')}; ${DONE}) & exit 0` })
  assert.equal(spoke.job.status, 'succeeded', spoke.job.error)
  closeDb(spoke.env)
})

test('a result that cannot be saved closes the job instead of leaving it running', async () => {
  const { job, error, env } = await runToEnd({ script: `sleep 0.2; ${say('ok')}; ${DONE}`, started: ({ jobId }, e) => fs.mkdirSync(responsePath(jobId, e)) })
  assert.ok(error)
  assert.deepEqual([job.status, job.errorKind], ['failed', 'crash'])
  closeDb(env)
})

test('ps tells processes apart where there is no /proc', () => {
  assert.equal(statWithPs(process.pid).started, statWithPs(process.pid).started)
  assert.match(statWithPs(process.pid).started, /\d{4}$/)
  assert.equal(statWithPs(2 ** 22 - 1), null)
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
