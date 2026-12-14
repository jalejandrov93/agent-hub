import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createJob, updateResult } from '../src/jobstore.mjs'
import { summarize } from '../scripts/eval-report.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT_PATH = path.join(REPO_ROOT, 'scripts', 'eval-report.mjs')

test('summarize returns empty summary on empty input', () => {
  const result = summarize([])
  assert.deepEqual(result, {
    window: { since: null, until: null, labelPrefix: null },
    totalJobs: 0,
    byAgentModel: [],
    tokens: 0,
    costUsd: null,
    verification: { ran: 0, passed: 0, failed: 0, skipped: 0 },
    errorKinds: {},
    profiles: {},
    elapsed: { p50: null, p95: null, samples: 0 },
    discardedPaths: 0,
  })
})

test('summarize filters by since/until window and labelPrefix on title', () => {
  const jobs = [
    {
      jobId: 'before-window',
      agent: 'agy',
      model: 'gemini-4-hydrogen-low',
      title: 'eval-p3:recon-1',
      mode: 'read',
      status: 'succeeded',
      tokens: 999,
      createdAt: '2026-12-10T23:59:59.000Z',
      finishedAt: '2026-12-11T00:00:05.000Z',
      updatedAt: '2026-12-11T00:00:05.000Z',
    },
    {
      jobId: 'in-window-match',
      agent: 'agy',
      model: 'gemini-4-hydrogen-low',
      title: 'eval-p3:recon-2',
      mode: 'read',
      status: 'succeeded',
      tokens: 500,
      createdAt: '2026-12-11T00:00:00.000Z',
      finishedAt: '2026-12-11T00:00:10.000Z',
      updatedAt: '2026-12-11T00:00:10.000Z',
    },
    {
      jobId: 'in-window-wrong-label',
      agent: 'agy',
      model: 'gemini-4-hydrogen-low',
      title: 'other:recon-3',
      mode: 'read',
      status: 'succeeded',
      tokens: 700,
      createdAt: '2026-12-11T00:10:00.000Z',
      finishedAt: '2026-12-11T00:10:10.000Z',
      updatedAt: '2026-12-11T00:10:10.000Z',
    },
    {
      jobId: 'after-window',
      agent: 'agy',
      model: 'gemini-4-hydrogen-low',
      title: 'eval-p3:recon-4',
      mode: 'read',
      status: 'succeeded',
      tokens: 800,
      createdAt: '2026-12-11T01:00:01.000Z',
      finishedAt: '2026-12-11T01:00:11.000Z',
      updatedAt: '2026-12-11T01:00:11.000Z',
    },
  ]

  const result = summarize(jobs, {
    since: '2026-12-11T00:00:00.000Z',
    until: '2026-12-11T01:00:00.000Z',
    labelPrefix: 'eval-p3:',
  })

  assert.equal(result.totalJobs, 1)
  assert.equal(result.tokens, 500)
  assert.deepEqual(result.window, {
    since: '2026-12-11T00:00:00.000Z',
    until: '2026-12-11T01:00:00.000Z',
    labelPrefix: 'eval-p3:',
  })
})

test('summarize computes byAgentModel, tokens, costUsd with nulls, verification, errorKinds, profiles, and discardedPaths', () => {
  const jobs = [
    {
      jobId: 'j1',
      agent: 'agy',
      model: 'gemini-4-hydrogen-low',
      title: 'eval:1',
      mode: 'read',
      status: 'succeeded',
      tokens: 1200,
      costUsd: null,
      profile: 'alpha',
      isolation: { discardedPaths: ['ignored-read-scratch.txt'] },
      createdAt: '2026-12-11T00:00:00.000Z',
      finishedAt: '2026-12-11T00:00:04.000Z',
      updatedAt: '2026-12-11T00:00:20.000Z',
    },
    {
      jobId: 'j2',
      agent: 'agy',
      model: 'gemini-4-hydrogen-low',
      title: 'eval:2',
      mode: 'write',
      status: 'failed',
      errorKind: 'timeout',
      tokens: 800,
      costUsd: null,
      profile: 'beta',
      verification: { ok: null, checks: [], skipped: true, reason: 'job ended failed' },
      createdAt: '2026-12-11T00:01:00.000Z',
      updatedAt: '2026-12-11T00:01:10.000Z',
    },
    {
      jobId: 'j3',
      agent: 'agy',
      model: 'gemini-4-hydrogen-medium',
      title: 'eval:3',
      mode: 'write',
      status: 'succeeded',
      tokens: 1500,
      costUsd: 0.1,
      profile: 'alpha',
      verification: { ok: true, checks: [{ name: 'tests', ok: true }] },
      scratchWrite: { applied: true, appliedPaths: ['src/a.mjs'], discardedPaths: ['README.md', 'src/b.mjs'] },
      createdAt: '2026-12-11T00:02:00.000Z',
      finishedAt: '2026-12-11T00:02:06.000Z',
      updatedAt: '2026-12-11T00:02:08.000Z',
    },
    {
      jobId: 'j4',
      agent: 'codex',
      model: 'default',
      title: 'eval:4',
      mode: 'write',
      status: 'succeeded',
      tokens: { input: 400, output: 100 },
      costUsd: 0.2,
      verification: { ok: false, checks: [{ name: 'tests', ok: false }] },
      scratchWrite: { applied: true, appliedPaths: ['src/c.mjs'], discardedPaths: ['src/d.mjs'] },
      createdAt: '2026-12-11T00:03:00.000Z',
      finishedAt: '2026-12-11T00:03:12.000Z',
      updatedAt: '2026-12-11T00:03:12.000Z',
    },
    {
      jobId: 'j5',
      agent: 'codex',
      model: 'default',
      title: 'eval:5',
      mode: 'read',
      status: 'running',
      tokens: null,
      costUsd: null,
      createdAt: '2026-12-11T00:04:00.000Z',
      updatedAt: '2026-12-11T00:04:50.000Z',
    },
  ]

  const result = summarize(jobs)
  assert.equal(result.totalJobs, 5)
  assert.equal(result.tokens, 4000)
  assert.equal(result.costUsd, 0.3)
  assert.deepEqual(result.verification, { ran: 2, passed: 1, failed: 1, skipped: 1 })
  assert.deepEqual(result.errorKinds, { timeout: 1 })
  assert.deepEqual(result.profiles, { alpha: 2, beta: 1 })
  assert.equal(result.discardedPaths, 3)

  assert.deepEqual(result.byAgentModel, [
    {
      agent: 'agy',
      model: 'gemini-4-hydrogen-low',
      count: 2,
      succeeded: 1,
      failed: 1,
      canceled: 0,
      nonTerminal: 0,
      successRate: 0.5,
    },
    {
      agent: 'agy',
      model: 'gemini-4-hydrogen-medium',
      count: 1,
      succeeded: 1,
      failed: 0,
      canceled: 0,
      nonTerminal: 0,
      successRate: 1,
    },
    {
      agent: 'codex',
      model: 'default',
      count: 2,
      succeeded: 1,
      failed: 0,
      canceled: 0,
      nonTerminal: 1,
      successRate: 0.5,
    },
  ])

  // Terminal durations: j1=4s (finishedAt wins over updatedAt), j3=6s, j2=10s (updatedAt fallback), j4=12s; j5 running excluded
  // Sorted: [4, 6, 10, 12] -> ceil(0.5*4)=2 -> 6; ceil(0.95*4)=4 -> 12
  assert.deepEqual(result.elapsed, { p50: 6, p95: 12, samples: 4 })
})

test('summarize computes nearest-rank p50 and p95 percentiles accurately across 20 terminal jobs', () => {
  const jobs = Array.from({ length: 20 }, (_, idx) => {
    const secs = idx + 1
    const createdAt = new Date(Date.UTC(2026, 11, 11, 0, 0, 0)).toISOString()
    const finishedAt = new Date(Date.UTC(2026, 11, 11, 0, 0, secs)).toISOString()
    return {
      jobId: `p-${secs}`,
      agent: 'agy',
      model: 'gemini-4-hydrogen-low',
      mode: 'read',
      status: secs === 20 ? 'canceled' : 'succeeded',
      createdAt,
      finishedAt,
      updatedAt: finishedAt,
    }
  })

  const result = summarize(jobs)
  // 20 values 1..20: p50 = ceil(0.5*20)=10 -> 10s, p95 = ceil(0.95*20)=19 -> 19s
  assert.deepEqual(result.elapsed, { p50: 10, p95: 19, samples: 20 })
})

test('CLI reads jobs from AGENT_HUB_HOME via jobstore and outputs JSON with --json', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-eval-report-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))

  const env = { ...process.env, AGENT_HUB_HOME: home, AGENT_HUB_STORE: 'json' }
  const windowStart = new Date(Date.now() - 60_000).toISOString()

  const j1 = createJob({
    agent: 'agy',
    model: 'gemini-4-hydrogen-low',
    task: 'recon task',
    cwd: REPO_ROOT,
    title: 'eval-run:recon-1',
    mode: 'read',
    taskType: 'recon',
    profile: 'acct1',
    env,
  })
  updateResult(
    j1.jobId,
    {
      status: 'succeeded',
      tokens: 450,
      costUsd: null,
      verification: { ok: true, checks: [{ name: 'tests', ok: true }] },
      scratchWrite: { applied: true, appliedPaths: ['src/a.mjs'], discardedPaths: ['src/other.mjs'] },
    },
    env
  )

  const j2 = createJob({
    agent: 'opencode',
    model: 'minimax-m2.5-free',
    task: 'ignored label',
    cwd: REPO_ROOT,
    title: 'unrelated:job',
    mode: 'read',
    taskType: 'triage',
    env,
  })
  updateResult(j2.jobId, { status: 'failed', errorKind: 'quota', tokens: 9999 }, env)

  const windowEnd = new Date(Date.now() + 60_000).toISOString()

  const stdout = execFileSync(
    process.execPath,
    [SCRIPT_PATH, '--since', windowStart, '--until', windowEnd, '--label-prefix', 'eval-run:', '--json'],
    { env, encoding: 'utf8' }
  )
  const parsed = JSON.parse(stdout)

  assert.equal(parsed.totalJobs, 1)
  assert.equal(parsed.tokens, 450)
  assert.equal(parsed.costUsd, null, 'no job reported a numeric cost, so cost is unknown rather than $0')
  assert.deepEqual(parsed.verification, { ran: 1, passed: 1, failed: 0, skipped: 0 })
  assert.deepEqual(parsed.profiles, { acct1: 1 })
  assert.equal(parsed.discardedPaths, 1)
  assert.equal(parsed.byAgentModel.length, 1)
  assert.equal(parsed.byAgentModel[0].agent, 'agy')
  assert.equal(parsed.byAgentModel[0].successRate, 1)
  assert.equal(parsed.elapsed.samples, 1)

  // Empty-match invocation still exits 0 with an empty summary
  const emptyStdout = execFileSync(
    process.execPath,
    [SCRIPT_PATH, '--label-prefix', 'does-not-exist:', '--json'],
    { env, encoding: 'utf8' }
  )
  const emptyParsed = JSON.parse(emptyStdout)
  assert.equal(emptyParsed.totalJobs, 0)
  assert.deepEqual(emptyParsed.byAgentModel, [])
})
