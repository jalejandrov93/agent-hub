import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createJob, listJobs, readResult, updateResult } from '../src/jobstore.mjs'
import { computeMetrics } from '../src/metrics.mjs'
import { appendEvent, readTail } from '../src/eventlog.mjs'
import { historyReport, purgeHistory, rescueWriterCopies, rotateEvents } from '../src/history.mjs'
import { closeDb, getDb, getJob } from '../src/storage/index.mjs'
import { createScratchCopy } from '../src/scratchcopy.mjs'
import { startScheduler } from '../src/scheduler.mjs'
import { withJsonLock } from '../src/fsutil.mjs'
import { recordScratchBase } from '../src/scratchwrite.mjs'

const BIN = path.join(import.meta.dirname, '..', 'bin', 'agent-hub')
const HOUR = 3600_000

function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-history-'))
  return { AGENT_HUB_HOME: home }
}

/** A finished job that ended `hours` ago. */
function job(env, title, hours, extra = {}) {
  const { jobId } = createJob({ agent: 'agy', model: 'm', task: 't', cwd: '/w/app', mode: 'read', taskType: 'recon', title, env })
  updateResult(jobId, { status: 'succeeded', tokens: 10, ...extra }, env)
  const file = path.join(env.AGENT_HUB_HOME, 'runs', jobId, 'result.json')
  const at = (h) => new Date(Date.now() - h * HOUR).toISOString()
  const record = { ...JSON.parse(fs.readFileSync(file, 'utf8')), createdAt: at(hours + 0.1), updatedAt: at(hours), finishedAt: at(hours) }
  fs.writeFileSync(file, JSON.stringify(record))
  return jobId
}

const exists = (env, id) => fs.existsSync(path.join(env.AGENT_HUB_HOME, 'runs', id))
const reasons = (report) => Object.fromEntries(report.keep.map((k) => [k.jobId, k.reason]))

test('jobs older than a day go; recent ones and any that may hold work stay', async () => {
  const env = setup()
  try {
    const old = job(env, 'old', 30)
    const recent = job(env, 'recent', 2)
    const running = job(env, 'running', 30, { status: 'running' })
    const patch = job(env, 'patch', 30, { status: 'failed', scratchWrite: { base: 'x', applied: false, appliedPaths: [], discardedPaths: [], patchPath: '/p' } })
    const loose = job(env, 'patch without a record', 30, { status: 'failed' })
    fs.writeFileSync(path.join(env.AGENT_HUB_HOME, 'runs', loose, 'scope.patch'), 'diff')
    const applied = job(env, 'applied', 30, { scratchWrite: { base: 'x', applied: true, appliedPaths: ['a'], discardedPaths: [], patchPath: '/p' } })
    fs.writeFileSync(path.join(env.AGENT_HUB_HOME, 'runs', applied, 'scope.patch'), 'diff')
    const cloud = job(env, 'cloud', 30, { agent: 'jules', remote_state: 'AWAITING_USER_FEEDBACK' })
    const cloudDone = job(env, 'cloud done', 30, { agent: 'jules', remote_state: 'COMPLETED', remote: { state: 'COMPLETED', prUrl: 'https://example.com/pr/1' } })
    const cloudPatch = job(env, 'cloud patch', 30, { agent: 'jules', remote_state: 'COMPLETED' })
    const cloudStale = job(env, 'cloud stale', 30, { agent: 'jules', remote_state: 'COMPLETED', remote: { state: 'IN_PROGRESS', prUrl: 'x' } })
    const probe = job(env, 'probe', 30)
    fs.writeFileSync(path.join(env.AGENT_HUB_HOME, 'learnings.json'), JSON.stringify({ version: 1, learnings: [{ id: 'l', status: 'pending', probes: [{ probeId: 'p', controlJobId: probe, treatmentJobId: 'gone' }] }] }))
    const parent = job(env, 'parent of a recent reply', 30)
    updateResult(recent, { parentJobId: parent }, env)

    const report = historyReport({ env })
    assert.deepEqual(reasons(report), {
      [recent]: 'recent',
      [running]: 'not finished',
      [patch]: 'unapplied patch',
      [loose]: 'unapplied patch',
      [cloud]: 'open cloud session',
      [cloudStale]: 'open cloud session',
      [cloudPatch]: 'cloud session without a pull request',
      [probe]: 'undecided learning',
      [parent]: 'earlier turn of a kept job',
    })
    assert.deepEqual(report.remove.map((r) => r.jobId).sort(), [old, applied, cloudDone].sort())
    assert.equal(listJobs(env).length, 12, 'a report deletes nothing')

    const done = await purgeHistory({ env })
    assert.equal(done.removed, 3)
    for (const id of [old, applied, cloudDone]) assert.equal(exists(env, id), false)
    for (const id of [recent, running, patch, loose, cloud, cloudStale, cloudPatch, probe, parent]) assert.equal(exists(env, id), true)
    assert.equal(getJob(getDb(env), old), null, 'the database row goes with the folder')
  } finally { closeDb(env) }
})

test('a job that gets a reply during the purge stays', async () => {
  const env = setup()
  try {
    const parent = job(env, 'parent', 40)
    const first = job(env, 'deleted first', 30)
    const purge = purgeHistory({ env })
    assert.equal(exists(env, first), false)
    const { jobId: reply } = createJob({ agent: 'agy', model: 'm', task: 't', cwd: '/w/app', mode: 'read', parentJobId: parent, env })
    assert.equal(readResult(reply, env).parentJobId, parent)
    assert.equal((await purge).removed, 1)
    assert.equal(exists(env, parent), true)
  } finally { closeDb(env) }
})

test('a damaged record is left alone and does not stop the rest', async () => {
  const env = setup()
  try {
    const old = job(env, 'old', 30)
    const broken = { empty: '{}', noDates: '{"jobId":"noDates","status":"running","agent":"agy"}', garbage: '{"jobId":' }
    for (const [id, text] of Object.entries(broken)) {
      fs.mkdirSync(path.join(env.AGENT_HUB_HOME, 'runs', id))
      fs.writeFileSync(path.join(env.AGENT_HUB_HOME, 'runs', id, 'result.json'), text)
    }
    // A purge killed half way through a line must not take the next one with it.
    fs.writeFileSync(path.join(env.AGENT_HUB_HOME, 'history.jsonl'), '{"jobId":"cut sh')
    execFileSync(process.execPath, [BIN, 'history'], { env: { ...process.env, ...env } })
    const { removed, failed } = await purgeHistory({ env })
    assert.deepEqual({ removed, failed }, { removed: 1, failed: [] })
    assert.equal(exists(env, old), false)
    for (const id of Object.keys(broken)) assert.equal(exists(env, id), true)
    assert.equal(computeMetrics({ env }).rows.find((row) => row.agent === 'agy' && row.model === 'm').samples, 1)
  } finally { closeDb(env) }
})

test('jobs of an open workflow or assignment stay', () => {
  const env = setup()
  try {
    const step = job(env, 'step', 30, { workflow_id: 'wf-open' })
    const closed = job(env, 'closed step', 30, { workflow_id: 'wf-done' })
    const turn = job(env, 'turn', 30)
    const { db } = getDb(env)
    const now = new Date().toISOString()
    for (const [id, status] of [['wf-open', 'running'], ['wf-done', 'succeeded']]) {
      db.prepare('INSERT INTO workflows (id, name, created_at, definition_json, status, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, id, now, '{}', status, now)
    }
    db.prepare("INSERT INTO assignments (id, agent, brief, status, head_job_id, created_at, updated_at) VALUES ('a1', 'agy', 'b', 'active', ?, ?, ?)").run(turn, now, now)
    const report = historyReport({ env })
    assert.deepEqual(reasons(report), { [step]: 'open workflow', [turn]: 'open assignment' })
    assert.deepEqual(report.remove.map((r) => r.jobId), [closed])
  } finally { closeDb(env) }
})

test('metrics are the same before and after a purge, and a job is never counted twice', async () => {
  const env = setup()
  try {
    job(env, 'a', 30, { costUsd: 0.5, verified: true, verification: { ok: false, checks: [{ ok: false, outcome: 'failed' }] } })
    const twice = job(env, 'b', 40, { status: 'failed', errorKind: 'quota', attempt: 2, revision: 1, judge_verdict: 'pass' })
    job(env, 'c', 1)
    const rows = () => computeMetrics({ env }).rows
    const before = rows()
    const saved = fs.readFileSync(path.join(env.AGENT_HUB_HOME, 'runs', twice, 'result.json'), 'utf8')
    assert.equal((await purgeHistory({ env })).removed, 2)
    assert.deepEqual(rows(), before)
    // As after a crash between writing the summary and removing the folder.
    fs.mkdirSync(path.join(env.AGENT_HUB_HOME, 'runs', twice))
    fs.writeFileSync(path.join(env.AGENT_HUB_HOME, 'runs', twice, 'result.json'), saved)
    assert.deepEqual(rows(), before)
  } finally { closeDb(env) }
})

test('a crashed writer copy is saved as a patch before anything removes it', () => {
  const env = setup()
  try {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-history-repo-'))
    const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' })
    git('init', '-q'); fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n'); git('add', '.'); git('commit', '-qm', 'x')
    const id = job(env, 'crashed', 30, { mode: 'write', status: 'failed', errorKind: 'orphaned', writeScope: ['*.txt'] })
    const copy = createScratchCopy({ cwd: repo, id, env })
    const { base } = recordScratchBase({ dir: copy.dir })
    updateResult(id, { scratchBase: base }, env)
    fs.writeFileSync(path.join(copy.dir, 'a.txt'), 'two\n')
    fs.utimesSync(copy.dir, new Date(0), new Date(0))

    // Making another copy sweeps old ones: only this one must survive it.
    const read = job(env, 'crashed reader', 30, { status: 'failed', errorKind: 'orphaned' })
    const readCopy = createScratchCopy({ cwd: repo, id: read, env })
    fs.utimesSync(readCopy.dir, new Date(0), new Date(0))
    createScratchCopy({ cwd: repo, id: 'other', env })
    assert.equal(fs.existsSync(copy.dir), true)
    assert.equal(fs.existsSync(readCopy.dir), false)

    // The copy of a job that was deleted already: looking at it must not bring its folder back.
    fs.mkdirSync(path.join(env.AGENT_HUB_HOME, 'scratch', 'deleted-job'))
    rescueWriterCopies({ env })
    assert.equal(fs.existsSync(path.join(env.AGENT_HUB_HOME, 'runs', 'deleted-job')), false)

    // Just ended: the hub that ran it may still be saving the changes itself.
    const ended = readResult(id, env).updatedAt
    assert.deepEqual(rescueWriterCopies({ env, now: Date.parse(ended) + 60_000 }), [])
    assert.equal(fs.existsSync(copy.dir), true)

    // Another session is already saving it: reading a copy that is being removed would save deletions.
    withJsonLock(path.join(env.AGENT_HUB_HOME, 'runs', id, 'rescue'), () => {
      assert.deepEqual(rescueWriterCopies({ env, now: Date.parse(ended) + 2 * HOUR }), [])
    })
    assert.equal(readResult(id, env).scratchWrite, undefined)

    assert.deepEqual(rescueWriterCopies({ env, now: Date.parse(ended) + 2 * HOUR }), [id])
    const { scratchWrite } = readResult(id, env)
    assert.equal(scratchWrite.applied, false)
    assert.deepEqual(scratchWrite.unappliedPaths, ['a.txt'])
    assert.match(fs.readFileSync(scratchWrite.patchPath, 'utf8'), /\+two/)
    assert.equal(fs.existsSync(copy.dir), false)
    assert.equal(reasons(historyReport({ env }))[id], 'unapplied patch')
  } finally { closeDb(env) }
})

test('events rotate once a day and recent ones can still be read', () => {
  const env = setup()
  const file = path.join(env.AGENT_HUB_HOME, 'events.jsonl')
  fs.writeFileSync(file, JSON.stringify({ ts: new Date(Date.now() - 25 * HOUR).toISOString(), kind: 'preflight', n: 1 }) + '\n')
  appendEvent({ kind: 'preflight', n: 2 }, { env })
  assert.equal(rotateEvents({ env }), true)
  assert.equal(fs.readFileSync(file, 'utf8'), '')
  appendEvent({ kind: 'preflight', n: 3 }, { env })
  assert.deepEqual(readTail({ n: 2, env }).map((e) => e.n), [2, 3])
  assert.equal(rotateEvents({ env }), false, 'the new log is not a day old')
  assert.deepEqual(readTail({ n: 9, env }).map((e) => e.n), [1, 2, 3])
})

test('the dashboard service purges only when it is turned on', async () => {
  const calls = []
  const start = (extra) => startScheduler({ env: { ...setup(), ...extra }, intervalMs: 60_000, historyMs: 5, purgeHistoryFn: async (o) => { calls.push(o.env.AGENT_HUB_HISTORY_PURGE); return { removed: 0, failed: [] } } })
  const running = [start({}), start({ AGENT_HUB_HISTORY_PURGE: 'off' }), start({ AGENT_HUB_HISTORY_PURGE: 'on' })]
  await new Promise((resolve) => setTimeout(resolve, 60))
  running.forEach((s) => s.stop())
  assert.ok(calls.length > 0)
  assert.ok(calls.every((value) => value === 'on'))
})

test('agent-hub history only reports; purge needs --yes', () => {
  const env = setup()
  try {
    const old = job(env, 'old', 30)
    const run = (...args) => {
      try { return { code: 0, out: execFileSync(process.execPath, [BIN, 'history', ...args], { env: { ...process.env, ...env }, encoding: 'utf8', stdio: 'pipe' }) } }
      catch (error) { return { code: error.status, out: error.stdout + error.stderr } }
    }
    const report = run()
    assert.equal(report.code, 0)
    assert.match(report.out, /Would delete 1 job/)
    assert.equal(JSON.parse(run('--json').out).remove[0].jobId, old)
    const refused = run('purge')
    assert.equal(refused.code, 1)
    assert.match(refused.out, /--yes/)
    assert.equal(run('wat').code, 1)
    assert.equal(exists(env, old), true)
    const done = run('purge', '--yes')
    assert.equal(done.code, 0)
    assert.match(done.out, /Deleted 1 job/)
    assert.equal(exists(env, old), false)
  } finally { closeDb(env) }
})
