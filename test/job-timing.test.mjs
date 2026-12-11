import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createJob, resultPath, updateResult } from '../src/jobstore.mjs'

function tmpHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-job-timing-'))
}

async function fresh(home) {
  process.env.AGENT_HUB_HOME = home
  return import('../src/tools/jobs.mjs?t=' + Date.now() + Math.random())
}

function patchResultFile(jobId, patch, env) {
  const file = resultPath(jobId, env)
  const current = JSON.parse(fs.readFileSync(file, 'utf8'))
  const next = { ...current, ...patch }
  if (patch.timeoutS === undefined && 'timeoutS' in patch) {
    delete next.timeoutS
  }
  fs.writeFileSync(file, JSON.stringify(next, null, 2), 'utf8')
}

test('running job reports timing.elapsedS > 0 and timing.timeoutS from the record', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { jobStatusTool, jobWaitTool } = await fresh(home)

  const job = createJob({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', title: 't', mode: 'read', timeoutS: 120, env })
  updateResult(job.jobId, { status: 'running' }, env)
  patchResultFile(job.jobId, { createdAt: new Date(Date.now() - 2500).toISOString() }, env)

  const status = jobStatusTool({ jobId: job.jobId })
  assert.ok(status.timing && typeof status.timing === 'object')
  assert.ok(status.timing.elapsedS > 0 && status.timing.elapsedS >= 2.0, `expected elapsedS >= 2.0, got ${status.timing.elapsedS}`)
  assert.equal(status.timing.elapsedS, Number(status.timing.elapsedS.toFixed(1)))
  assert.equal(status.timing.timeoutS, 120)

  const waited = await jobWaitTool({ jobId: job.jobId, timeoutS: 1 })
  assert.equal(waited.timedOut, true)
  assert.ok(waited.timing.elapsedS >= 2.0)
  assert.equal(waited.timing.timeoutS, 120)
})

test('terminal job freezes timing.elapsedS at finish time', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { jobStatusTool, jobWaitTool } = await fresh(home)

  const job = createJob({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', title: 't', mode: 'read', timeoutS: 60, env })
  updateResult(job.jobId, { status: 'succeeded' }, env)
  patchResultFile(
    job.jobId,
    {
      createdAt: '2026-01-01T00:00:00.000Z',
      finishedAt: '2026-01-01T00:00:12.340Z',
    },
    env
  )

  const status = jobStatusTool({ jobId: job.jobId })
  assert.deepEqual(status.timing, { elapsedS: 12.3, timeoutS: 60 })

  const waited = await jobWaitTool({ jobId: job.jobId, timeoutS: 5 })
  assert.equal(waited.done, true)
  assert.deepEqual(waited.timing, { elapsedS: 12.3, timeoutS: 60 })
})

test('timing.elapsedS prefers startedAt over createdAt when present', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { jobStatusTool } = await fresh(home)

  const job = createJob({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', title: 't', mode: 'read', timeoutS: 30, env })
  updateResult(job.jobId, { status: 'failed' }, env)
  patchResultFile(
    job.jobId,
    {
      createdAt: '2026-01-01T00:00:00.000Z',
      startedAt: '2026-01-01T00:00:05.000Z',
      finishedAt: '2026-01-01T00:00:09.240Z',
    },
    env
  )

  const status = jobStatusTool({ jobId: job.jobId })
  assert.deepEqual(status.timing, { elapsedS: 4.2, timeoutS: 30 })
})

test('record with no timeoutS reports timing.timeoutS as null', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { jobStatusTool } = await fresh(home)

  const job = createJob({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', title: 't', mode: 'read', env })
  updateResult(job.jobId, { status: 'canceled' }, env)
  patchResultFile(
    job.jobId,
    {
      createdAt: '2026-01-01T00:00:00.000Z',
      finishedAt: '2026-01-01T00:00:01.000Z',
      timeoutS: undefined,
    },
    env
  )

  const status = jobStatusTool({ jobId: job.jobId })
  assert.deepEqual(status.timing, { elapsedS: 1, timeoutS: null })
})

test('job_wait fan-out entries carry timing on each job', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { jobWaitTool } = await fresh(home)

  const terminal = createJob({ agent: 'agy', model: 'x', task: 't1', cwd: '/tmp', title: 't1', mode: 'read', timeoutS: 45, env })
  updateResult(terminal.jobId, { status: 'succeeded' }, env)
  patchResultFile(
    terminal.jobId,
    {
      createdAt: '2026-01-01T00:00:00.000Z',
      finishedAt: '2026-01-01T00:00:03.500Z',
    },
    env
  )

  const running = createJob({ agent: 'agy', model: 'x', task: 't2', cwd: '/tmp', title: 't2', mode: 'read', timeoutS: 90, env })
  updateResult(running.jobId, { status: 'running' }, env)
  patchResultFile(running.jobId, { createdAt: new Date(Date.now() - 2000).toISOString() }, env)

  const res = await jobWaitTool({ jobIds: [terminal.jobId, running.jobId], until: 'any', timeoutS: 5 })
  assert.equal(res.done, true)
  assert.equal(res.jobs.length, 2)
  assert.deepEqual(res.jobs[0].timing, { elapsedS: 3.5, timeoutS: 45 })
  assert.ok(res.jobs[1].timing.elapsedS > 0 && res.jobs[1].timing.elapsedS >= 1.5)
  assert.equal(res.jobs[1].timing.timeoutS, 90)
})

test('terminal elapsedS stays frozen when the record is patched after it finished (finishedAt set once)', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { jobStatusTool } = await fresh(home)

  const job = createJob({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', title: 't', mode: 'read', timeoutS: 60, env })
  updateResult(job.jobId, { status: 'running' }, env)
  const finished = updateResult(job.jobId, { status: 'succeeded' }, env)
  assert.ok(finished.finishedAt, 'the first terminal transition records finishedAt')
  const before = jobStatusTool({ jobId: job.jobId }).timing.elapsedS

  await new Promise((resolve) => setTimeout(resolve, 250))
  const patched = updateResult(job.jobId, { verification: { ok: true, checks: [] } }, env)
  assert.equal(patched.finishedAt, finished.finishedAt, 'a post-terminal patch must not move finishedAt')
  assert.equal(jobStatusTool({ jobId: job.jobId }).timing.elapsedS, before)
})

test('a non-terminal patch does not set finishedAt', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const job = createJob({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', title: 't', mode: 'read', env })
  const running = updateResult(job.jobId, { status: 'running' }, env)
  assert.equal(running.finishedAt, undefined)
})

test('a legacy terminal record without finishedAt freezes on updatedAt', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { jobStatusTool } = await fresh(home)

  const job = createJob({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', title: 't', mode: 'read', timeoutS: 10, env })
  updateResult(job.jobId, { status: 'succeeded' }, env)
  const file = resultPath(job.jobId, env)
  const record = JSON.parse(fs.readFileSync(file, 'utf8'))
  delete record.finishedAt
  record.createdAt = '2026-01-01T00:00:00.000Z'
  record.updatedAt = '2026-01-01T00:00:03.000Z'
  fs.writeFileSync(file, JSON.stringify(record, null, 2), 'utf8')

  assert.deepEqual(jobStatusTool({ jobId: job.jobId }).timing, { elapsedS: 3, timeoutS: 10 })
})
