import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { EventEmitter } from 'node:events'

function tmpHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-scratch-guard-'))
}

async function freshJobrunner(home) {
  process.env.AGENT_HUB_HOME = home
  const tag = Date.now() + Math.random()
  const jobrunner = await import('../src/jobrunner.mjs?t=' + tag)
  const jobstore = await import('../src/jobstore.mjs?t=' + tag)
  return { ...jobrunner, jobstore }
}

function fakeChild(pid = 4242) {
  const child = new EventEmitter()
  child.pid = pid
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  process.nextTick(() => child.emit('close', 0, null))
  return child
}

function makeFakeAdapter(captured) {
  return {
    id: 'fake',
    cmd: process.execPath,
    buildArgv: (args) => {
      captured.buildArgvArgs = args
      return ['-e', '']
    },
    stdinFor: (args) => {
      captured.stdinForArgs = args
      return args.prompt
    },
    parseResult: () => ({ ok: true, text: 'ok', tokens: null, sessionId: null }),
    classifyError: () => null,
    listModels: () => [],
  }
}

async function runWithGuardHarness({ mode, writeScope = null, task, sessionId, turnDepth }) {
  const home = tmpHome()
  const env = { ...process.env, AGENT_HUB_HOME: home }
  const { startJob, SCRATCH_WRITER_GUARD, jobstore } = await freshJobrunner(home)
  const captured = { buildArgvArgs: null, stdinForArgs: null }
  const adapter = makeFakeAdapter(captured)

  const { job, done } = startJob({
    agent: 'fake',
    model: 'x',
    task,
    cwd: home,
    mode,
    writeScope,
    sessionId,
    turnDepth,
    allowlist: [home],
    isolation: 'in-place',
    env,
    adapterFor: () => adapter,
    spawn: () => fakeChild(),
    selectLearningsFn: () => [],
    captureRepoInfoFn: () => null,
    captureDiffBaseFn: () => null,
    takeSnapshotFn: () => null,
    createScratchCopyFn: () => ({ ok: true, root: home, dir: home, cwd: home }),
    recordScratchBaseFn: () => ({ ok: true, base: '0'.repeat(40) }),
    finalizeScratchWriteFn: () => ({
      scratchWrite: { appliedPaths: [], discardedPaths: [], base: '0'.repeat(40), patchPath: null },
      diffStats: null,
      canceled: false,
      failure: null,
    }),
    removeScratchCopyFn: () => {},
  })
  await done

  const result = jobstore.readResult(job.jobId, env)
  assert.equal(result.status, 'succeeded', result.error)
  const workingCopy = `Your working copy is ${home}. Write only inside it, even if this conversation mentioned another path before.`
  return { captured, SCRATCH_WRITER_GUARD, workingCopy }
}

test('scoped writer adapter receives task prepended with SCRATCH_WRITER_GUARD and its working copy', async () => {
  const { captured, SCRATCH_WRITER_GUARD, workingCopy } = await runWithGuardHarness({
    mode: 'write',
    writeScope: ['src/**'],
    task: 'Edit src/app.mjs',
  })

  assert.equal(typeof SCRATCH_WRITER_GUARD, 'string')
  assert.ok(SCRATCH_WRITER_GUARD.length > 0)
  assert.match(SCRATCH_WRITER_GUARD, /git reset/)
  assert.match(SCRATCH_WRITER_GUARD, /git checkout --/)
  assert.match(SCRATCH_WRITER_GUARD, /git stash/)
  assert.equal(captured.buildArgvArgs.prompt, `${SCRATCH_WRITER_GUARD}\n\n${workingCopy}\n\nEdit src/app.mjs`)
  assert.equal(captured.stdinForArgs.prompt, `${SCRATCH_WRITER_GUARD}\n\n${workingCopy}\n\nEdit src/app.mjs`)
})

test('read job task is unchanged (no SCRATCH_WRITER_GUARD)', async () => {
  const { captured } = await runWithGuardHarness({
    mode: 'read',
    task: 'Inspect src/app.mjs',
  })

  assert.equal(captured.buildArgvArgs.prompt, 'Inspect src/app.mjs')
  assert.equal(captured.stdinForArgs.prompt, 'Inspect src/app.mjs')
})

test('write job without writeScope is unchanged (no SCRATCH_WRITER_GUARD)', async () => {
  const { captured } = await runWithGuardHarness({
    mode: 'write',
    writeScope: null,
    task: 'Edit in secondary worktree',
  })

  assert.equal(captured.buildArgvArgs.prompt, 'Edit in secondary worktree')
  assert.equal(captured.stdinForArgs.prompt, 'Edit in secondary worktree')
})

test('guard is not duplicated when task already starts with SCRATCH_WRITER_GUARD', async () => {
  const home = tmpHome()
  const { SCRATCH_WRITER_GUARD } = await freshJobrunner(home)
  assert.equal(typeof SCRATCH_WRITER_GUARD, 'string')

  const alreadyGuarded = `${SCRATCH_WRITER_GUARD}\n\nEdit src/app.mjs`
  const { captured, workingCopy } = await runWithGuardHarness({
    mode: 'write',
    writeScope: ['src/**'],
    task: alreadyGuarded,
  })

  assert.equal(captured.buildArgvArgs.prompt, `${SCRATCH_WRITER_GUARD}\n\n${workingCopy}\n\nEdit src/app.mjs`)
  assert.equal(captured.buildArgvArgs.prompt.split(SCRATCH_WRITER_GUARD).length - 1, 1)
})
