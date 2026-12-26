import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createJob } from '../src/jobstore.mjs'

function tmpHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-tools-jobs-'))
}

async function fresh(home) {
  process.env.AGENT_HUB_HOME = home
  return import('../src/tools/jobs.mjs?t=' + Date.now() + Math.random())
}

test('job_reply rejects a parent that is not yet terminal', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { jobReplyTool } = await fresh(home)

  const job = createJob({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', title: 't', mode: 'read', env })
  // status stays 'queued' — never marked terminal

  const result = await jobReplyTool({ jobId: job.jobId, message: 'follow up' })
  assert.equal(result.status, 'failed')
  assert.equal(result.errorKind, 'not_terminal')
  assert.equal(result.parentJobId, job.jobId)
})

test('job_reply rejects a terminal parent with no recorded sessionId', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { updateResult } = await import('../src/jobstore.mjs?t=' + Date.now())
  const { jobReplyTool } = await fresh(home)

  const job = createJob({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', title: 't', mode: 'read', env })
  updateResult(job.jobId, { status: 'succeeded' }, env)

  const result = await jobReplyTool({ jobId: job.jobId, message: 'follow up' })
  assert.equal(result.status, 'failed')
  assert.equal(result.errorKind, 'no_session')
})

test('job_reply refuses copilot without spawning anything (copilot has no session resume)', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { updateResult } = await import('../src/jobstore.mjs?t=' + Date.now())
  const { jobReplyTool } = await fresh(home)

  const job = createJob({ agent: 'copilot', model: 'auto', task: 't', cwd: '/tmp', title: 't', mode: 'read', sessionId: 'sess-copilot', env })
  updateResult(job.jobId, { status: 'succeeded' }, env)

  const result = await jobReplyTool({ jobId: job.jobId, message: 'follow up' })
  assert.equal(result.status, 'failed')
  assert.equal(result.errorKind, 'unsupported')
})

test('job_reply starts a new job carrying the parent sessionId, agent, model and cwd, with a "(reply)" title by default', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { updateResult } = await import('../src/jobstore.mjs?t=' + Date.now())
  const { jobReplyTool } = await fresh(home)

  const parent = createJob({
    agent: 'agy',
    model: 'gemini-3.8-flash-medium',
    task: 't',
    cwd: '/tmp',
    title: 'my plan',
    mode: 'read',
    sessionId: 'sess-parent',
    env,
  })
  updateResult(parent.jobId, { status: 'succeeded' }, env)

  let capturedArgs = null
  const fakeStartJob = (args) => {
    capturedArgs = args
    return { job: { jobId: 'reply-job-1', status: 'running', errorKind: null } }
  }

  const result = await jobReplyTool({ jobId: parent.jobId, message: 'looks good, execute it', startJobFn: fakeStartJob })

  assert.equal(result.jobId, 'reply-job-1')
  assert.equal(result.status, 'running')
  assert.equal(result.parentJobId, parent.jobId)
  assert.equal(capturedArgs.agent, 'agy')
  assert.equal(capturedArgs.model, 'gemini-3.8-flash-medium')
  assert.equal(capturedArgs.cwd, '/tmp')
  assert.equal(capturedArgs.sessionId, 'sess-parent')
  assert.equal(capturedArgs.mode, 'read', 'defaults to the parent job mode')
  assert.equal(capturedArgs.title, 'my plan (reply)')
  assert.equal(capturedArgs.parentJobId, parent.jobId)
  assert.equal(capturedArgs.task, 'looks good, execute it')
})

test('delegate rejects an unknown taskType with a clear error', async () => {
  const home = tmpHome()
  const { delegateTool } = await fresh(home)
  assert.throws(
    () => delegateTool({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', taskType: 'not-a-task' }),
    /unknown taskType: not-a-task/
  )
})

test('delegate with an explicit valid profile on agent "agy" starts the job pinned', async () => {
  const home = tmpHome()
  const { delegateTool } = await fresh(home)

  let capturedArgs = null
  const startJobFn = (args) => {
    capturedArgs = args
    return { job: { jobId: 'j-pinned-1', status: 'queued', errorKind: null } }
  }
  const listAgysProfilesFn = () => ({ available: true, profiles: [{ name: 'work1' }, { name: 'work2' }] })

  const result = delegateTool({
    agent: 'agy',
    model: 'gemini-3.8-flash',
    task: 't',
    cwd: '/tmp',
    profile: 'work1',
    startJobFn,
    listAgysProfilesFn,
  })

  assert.equal(result.jobId, 'j-pinned-1')
  assert.ok(capturedArgs, 'startJobFn was called')
  assert.equal(capturedArgs.profile, 'work1')
  assert.equal(capturedArgs.profileStatus, 'pinned')
})

// D2 (agy-hub-verification): delegate() accepts an optional `verify` array
// (docs/verification.md). Invalid input fails fast, before any job is
// created; valid input is forwarded to startJobFn untouched.

test('delegate rejects an invalid verify check before startJobFn is ever called', async () => {
  const home = tmpHome()
  const { delegateTool } = await fresh(home)
  let called = false
  const startJobFn = () => {
    called = true
    return { job: { jobId: 'never', status: 'queued', errorKind: null } }
  }

  assert.throws(
    () => delegateTool({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', startJobFn, verify: [{ name: 'bad', argv: [] }] }),
    /argv must be a non-empty array of non-empty strings/
  )
  assert.equal(called, false)
})

test('delegate forwards a valid verify array to startJobFn', async () => {
  const home = tmpHome()
  const { delegateTool } = await fresh(home)
  let capturedArgs = null
  const startJobFn = (args) => {
    capturedArgs = args
    return { job: { jobId: 'j-verify-1', status: 'queued', errorKind: null } }
  }

  const result = delegateTool({
    agent: 'agy',
    model: 'x',
    task: 't',
    cwd: '/tmp',
    startJobFn,
    verify: [{ name: 'tests', argv: ['npm', 'test'] }],
  })

  assert.equal(result.jobId, 'j-verify-1')
  assert.deepEqual(capturedArgs.verify, [{ name: 'tests', argv: ['npm', 'test'] }])
})

test('job_status and job_result surface the persisted verification field', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { updateResult } = await import('../src/jobstore.mjs?t=' + Date.now())
  const { jobStatusTool, jobResultTool } = await fresh(home)

  const job = createJob({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', title: 't', mode: 'read', env })
  const verification = { ok: false, checks: [{ name: 'tests', ok: false, exitCode: 1, durationMs: 5, outputTail: 'FAIL' }] }
  updateResult(job.jobId, { status: 'succeeded', verification }, env)

  const statusView = jobStatusTool({ jobId: job.jobId })
  assert.deepEqual(statusView.verification, verification)

  const resultView = jobResultTool({ jobId: job.jobId })
  assert.deepEqual(resultView.verification, verification)
})

test('job_status and job_result report verification as null when nothing was requested', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { jobStatusTool, jobResultTool } = await fresh(home)

  const job = createJob({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', title: 't', mode: 'read', env })

  assert.equal(jobStatusTool({ jobId: job.jobId }).verification, null)
  assert.equal(jobResultTool({ jobId: job.jobId }).verification, null)
})

test('delegate rejects an unknown explicit profile with a clear error naming the valid profiles', async () => {
  const home = tmpHome()
  const { delegateTool } = await fresh(home)

  const startJobFn = () => {
    throw new Error('startJobFn must never be called for an unknown profile')
  }
  const listAgysProfilesFn = () => ({ available: true, profiles: [{ name: 'work1' }, { name: 'work2' }] })

  assert.throws(
    () => delegateTool({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', profile: 'nope', startJobFn, listAgysProfilesFn }),
    /unknown agys profile "nope".*work1, work2/
  )
})

test('delegate rejects an explicit profile on a non-agy agent', async () => {
  const home = tmpHome()
  const { delegateTool } = await fresh(home)

  const startJobFn = () => {
    throw new Error('startJobFn must never be called for a rejected agent')
  }

  assert.throws(
    () => delegateTool({ agent: 'opencode', model: 'x', task: 't', cwd: '/tmp', profile: 'work1', startJobFn }),
    /profile is only meaningful for agent "agy"/
  )
})

test('delegate with an explicit profile fails fast when agys is unavailable', async () => {
  const home = tmpHome()
  const { delegateTool } = await fresh(home)

  const startJobFn = () => {
    throw new Error('startJobFn must never be called when agys is unavailable')
  }
  const listAgysProfilesFn = () => ({ available: false, profiles: [], reason: 'unavailable' })

  assert.throws(
    () => delegateTool({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', profile: 'work1', startJobFn, listAgysProfilesFn }),
    /agys is unavailable/
  )
})

test('job_reply rejects an unknown taskType', async () => {
  const home = tmpHome()
  const { jobReplyTool } = await fresh(home)
  await assert.rejects(
    () => jobReplyTool({ jobId: 'whatever', message: 'x', taskType: 'not-a-task' }),
    /unknown taskType: not-a-task/
  )
})

test('job_reply inherits the parent taskType when omitted and lets it be overridden explicitly', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { updateResult } = await import('../src/jobstore.mjs?t=' + Date.now())
  const { jobReplyTool } = await fresh(home)

  const parent = createJob({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', title: 'p', mode: 'read', sessionId: 'sess', taskType: 'recon', env })
  updateResult(parent.jobId, { status: 'succeeded' }, env)

  let captured = null
  const fakeStartJob = (args) => {
    captured = args
    return { job: { jobId: 'r', status: 'running', errorKind: null } }
  }

  await jobReplyTool({ jobId: parent.jobId, message: 'go', startJobFn: fakeStartJob })
  assert.equal(captured.taskType, 'recon')

  await jobReplyTool({ jobId: parent.jobId, message: 'go', taskType: 'triage', startJobFn: fakeStartJob })
  assert.equal(captured.taskType, 'triage')
})

test('job_reply reports turnDepth = parent + 1 and warns once the conversation is deep', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { updateResult } = await import('../src/jobstore.mjs?t=' + Date.now())
  const { jobReplyTool } = await fresh(home)
  const fakeStartJob = () => ({ job: { jobId: 'r', status: 'running', errorKind: null } })

  const shallow = createJob({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', title: 'p', mode: 'read', sessionId: 's1', env })
  updateResult(shallow.jobId, { status: 'succeeded' }, env)
  const first = await jobReplyTool({ jobId: shallow.jobId, message: 'go', startJobFn: fakeStartJob })
  assert.equal(first.turnDepth, 1)
  assert.equal(first.warning, null)

  const deep = createJob({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', title: 'p', mode: 'read', sessionId: 's2', turnDepth: 4, env })
  updateResult(deep.jobId, { status: 'succeeded' }, env)
  const fifth = await jobReplyTool({ jobId: deep.jobId, message: 'go', startJobFn: fakeStartJob })
  assert.equal(fifth.turnDepth, 5)
  assert.equal(fifth.warning, 'conversation is 5 turns deep; consider a fresh delegate with a short summary')
})

test('job_result adds tail, totalLines and tailTruncated without changing the head fields', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { responsePath } = await import('../src/jobstore.mjs?t=' + Date.now())
  const { jobResultTool } = await fresh(home)

  const job = createJob({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', title: 't', env })

  fs.writeFileSync(responsePath(job.jobId, env), ['a', 'b', 'c'].join('\n'), 'utf8')
  const short = jobResultTool({ jobId: job.jobId, maxLines: 20, tailLines: 10 })
  assert.equal(short.text, 'a\nb\nc')
  assert.equal(short.totalLines, 3)
  assert.equal(short.tail, '')
  assert.equal(short.tailTruncated, false)

  fs.writeFileSync(responsePath(job.jobId, env), Array.from({ length: 40 }, (_, i) => `L${i}`).join('\n'), 'utf8')
  const long = jobResultTool({ jobId: job.jobId, maxLines: 20, tailLines: 10 })
  assert.equal(long.totalLines, 40)
  assert.equal(long.text, Array.from({ length: 20 }, (_, i) => `L${i}`).join('\n'))
  assert.equal(long.tail, Array.from({ length: 10 }, (_, i) => `L${30 + i}`).join('\n'))
  assert.equal(long.tailTruncated, true)
})

test('job_reply lets mode/title/timeoutS be overridden explicitly (e.g. switching read -> write for the approved-plan turn)', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { updateResult } = await import('../src/jobstore.mjs?t=' + Date.now())
  const { jobReplyTool } = await fresh(home)

  const parent = createJob({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', title: 'plan', mode: 'read', sessionId: 'sess-parent', env })
  updateResult(parent.jobId, { status: 'succeeded' }, env)

  let capturedArgs = null
  const fakeStartJob = (args) => {
    capturedArgs = args
    return { job: { jobId: 'reply-job-2', status: 'running', errorKind: null } }
  }

  await jobReplyTool({ jobId: parent.jobId, message: 'execute the approved plan', mode: 'write', title: 'explicit title', timeoutS: 900, startJobFn: fakeStartJob })

  assert.equal(capturedArgs.mode, 'write')
  assert.equal(capturedArgs.title, 'explicit title')
  assert.equal(capturedArgs.timeoutS, 900)
})

test('job_reply rejects a missing message for an agy parent instead of spawning with an undefined prompt', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { updateResult } = await import('../src/jobstore.mjs?t=' + Date.now())
  const { jobReplyTool } = await fresh(home)

  const parent = createJob({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', title: 'p', mode: 'read', sessionId: 'sess-agy', env })
  updateResult(parent.jobId, { status: 'succeeded' }, env)

  let startJobCalls = 0
  const startJobFn = () => {
    startJobCalls++
    return { job: { jobId: 'r', status: 'running', errorKind: null } }
  }

  const missing = await jobReplyTool({ jobId: parent.jobId, startJobFn })
  assert.equal(missing.status, 'failed')
  assert.equal(missing.errorKind, 'invalid')
  assert.match(missing.error, /requires message text/)

  const blank = await jobReplyTool({ jobId: parent.jobId, message: '   ', startJobFn })
  assert.equal(blank.status, 'failed')
  assert.equal(blank.errorKind, 'invalid')

  assert.equal(startJobCalls, 0, 'a message-less reply must never spawn a local CLI')
})

test('job_reply rejects a missing message for an opencode parent instead of spawning with an undefined prompt', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { updateResult } = await import('../src/jobstore.mjs?t=' + Date.now())
  const { jobReplyTool } = await fresh(home)

  const parent = createJob({ agent: 'opencode', model: 'x', task: 't', cwd: '/tmp', title: 'p', mode: 'read', sessionId: 'sess-oc', env })
  updateResult(parent.jobId, { status: 'succeeded' }, env)

  let startJobCalls = 0
  const startJobFn = () => {
    startJobCalls++
    return { job: { jobId: 'r', status: 'running', errorKind: null } }
  }

  const missing = await jobReplyTool({ jobId: parent.jobId, startJobFn })
  assert.equal(missing.status, 'failed')
  assert.equal(missing.errorKind, 'invalid')
  assert.match(missing.error, /requires message text/)

  const blank = await jobReplyTool({ jobId: parent.jobId, message: '   ', startJobFn })
  assert.equal(blank.status, 'failed')
  assert.equal(blank.errorKind, 'invalid')

  assert.equal(startJobCalls, 0, 'a message-less reply must never spawn a local CLI')
})


test('job_wait returns done immediately on a terminal job', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { jobWaitTool } = await fresh(home)
  const { updateResult } = await import('../src/jobstore.mjs?t=' + Date.now())

  const job = createJob({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', title: 't', mode: 'read', env })
  updateResult(job.jobId, { status: 'succeeded' }, env)

  const res = await jobWaitTool({ jobId: job.jobId, timeoutS: 5 })
  assert.equal(res.status, 'succeeded')
  assert.equal(res.done, true)
  assert.equal(res.waiting, false)
  assert.equal(res.timedOut, false)
})

test('job_wait returns timedOut when the budget elapses on a still-working job', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { jobWaitTool } = await fresh(home)
  const { updateResult } = await import('../src/jobstore.mjs?t=' + Date.now() + 2)

  const job = createJob({ agent: 'agy', model: 'x', task: 't', cwd: '/tmp', title: 't', mode: 'read', env })
  updateResult(job.jobId, { status: 'running' }, env)

  const res = await jobWaitTool({ jobId: job.jobId, timeoutS: 1 })
  assert.equal(res.status, 'running')
  assert.equal(res.done, false)
  assert.equal(res.waiting, false)
  assert.equal(res.timedOut, true)
})

test('an old Jules job still reads and waits, and cannot be continued', async () => {
  const home = tmpHome()
  const env = { AGENT_HUB_HOME: home }
  const { updateResult } = await import('../src/jobstore.mjs?t=' + Date.now() + 101)
  const { jobReplyTool, jobStatusTool, jobWaitTool } = await fresh(home)
  const remote = { provider: 'jules', sessionId: 'sess-9', state: 'COMPLETED', prUrl: 'https://example.com/pr/1' }
  const job = createJob({ agent: 'jules', model: 'jules', task: 't', cwd: null, title: 't', mode: 'write', env })
  updateResult(job.jobId, { status: 'succeeded', sessionId: 'sess-9', remote }, env)

  assert.equal((await jobStatusTool({ jobId: job.jobId })).status, 'succeeded')
  assert.equal((await jobWaitTool({ jobId: job.jobId, timeoutS: 1 })).done, true)
  const reply = await jobReplyTool({ jobId: job.jobId, message: 'go on', startJobFn: () => assert.fail('must not start a job') })
  assert.equal(reply.status, 'failed')
  assert.equal(reply.errorKind, 'unsupported')
})
