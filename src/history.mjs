import fs from 'node:fs'
import path from 'node:path'
import { paths } from './config.mjs'
import { withJsonLock, writeTextAtomic } from './fsutil.mjs'
import { listLearnings } from './learnings.mjs'
import { listJobs, readResult, resultPath, updateResult } from './jobstore.mjs'
import { summarizeJob } from './metrics.mjs'
import { holdsWork, RECENT_WINDOW_MS } from './retention.mjs'
import { collectScopedChanges } from './scratchwrite.mjs'
import { removeScratchCopy } from './scratchcopy.mjs'
import { deleteJobRows, getDb, listOpenWork } from './storage/index.mjs'

/**
 * One day of history. A finished job older than that is deleted, folder and
 * database rows together, unless it may hold the only copy of some work.
 * Branches, worktrees and the caller's files are never touched. What the hub
 * learned from a deleted job stays as one small line in history.jsonl, which
 * computeMetrics reads next to the live jobs.
 */

const FINISHED = new Set(['succeeded', 'failed', 'canceled'])
const CLOUD_DONE = new Set(['COMPLETED', 'FAILED', 'CANCELED', 'CANCELLED'])
const RESCUE_AFTER_MS = 60 * 60 * 1000
const RESCUE_LOCK = { retries: 1, staleMs: 60 * 60 * 1000 }
/** About 0.4 KB a line, so the file stays under 10 MB. */
const MAX_SUMMARIES = 20_000

export const historyPurgeEnabled = (env = process.env) => env?.AGENT_HUB_HISTORY_PURGE === 'on'

const jobDir = (jobId, env) => path.dirname(resultPath(jobId, env))

/** Why a job must stay, or null when it can go. In doubt, it stays. */
function keepReason(job, { env, now, open }) {
  if (!FINISHED.has(job.status)) return 'not finished'
  const ended = Date.parse(job.finishedAt ?? job.updatedAt)
  if (!Number.isFinite(ended)) return 'unknown date'
  if (now - ended <= RECENT_WINDOW_MS) return 'recent'
  if (holdsWork(job)) return 'unapplied patch'
  if (job.scratchWrite?.applied !== true && fs.existsSync(path.join(jobDir(job.jobId, env), 'scope.patch'))) return 'unapplied patch'
  if (job.mode === 'write' && fs.existsSync(path.join(paths(env).home, 'scratch', job.jobId))) return 'unsaved copy'
  if (job.agent === 'jules' || job.remote) {
    const states = [job.remote_state, job.remote?.state].filter(Boolean).map((state) => String(state).toUpperCase())
    if (states.length === 0 || states.some((state) => !CLOUD_DONE.has(state))) return 'open cloud session'
    // Its patch exists only in the session, and this record is the way to it.
    if (states.includes('COMPLETED') && !job.remote?.prUrl) return 'cloud session without a pull request'
  }
  if (open.probes.has(job.jobId)) return 'undecided learning'
  if (open.jobs.has(job.jobId) || (job.sessionId && open.sessions.has(job.sessionId))) return 'open assignment'
  if (job.workflow_id && open.workflows.has(job.workflow_id)) return 'open workflow'
  return null
}

function openWork(ctx, env) {
  const undecided = listLearnings({}, env).filter((learning) => learning.status !== 'approved' && learning.status !== 'rejected')
  const probes = undecided.flatMap((learning) => learning.probes ?? []).flatMap((probe) => [probe.controlJobId, probe.treatmentJobId])
  return { ...listOpenWork(ctx), probes: new Set(probes) }
}

const jobFolders = (env) => {
  try {
    return fs.readdirSync(paths(env).runsDir).filter((name) => !name.startsWith('.'))
  } catch {
    return []
  }
}

/** Whether a job that started after `known` was listed replies to `jobId`. */
function hasNewReply(jobId, known, env) {
  return jobFolders(env).some((id) => {
    if (known.has(id)) return false
    try {
      return readResult(id, env).parentJobId === jobId
    } catch {
      return true // being created right now: it may be the reply
    }
  })
}

function dirBytes(dir) {
  let bytes = 0
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue
    try {
      bytes += fs.lstatSync(path.join(entry.parentPath, entry.name)).size
    } catch {
      // gone meanwhile
    }
  }
  return bytes
}

/** What a purge would do now: `{ remove, keep }`, each job with its size and, when kept, why. Changes nothing. */
export function historyReport({ env = process.env, now = Date.now() } = {}) {
  const ctx = getDb(env)
  const open = openWork(ctx, env)
  // A record without an id cannot be judged, so it is never touched.
  const jobs = listJobs(env).filter((job) => job?.jobId)
  const byId = new Map(jobs.map((job) => [job.jobId, job]))
  const reasons = new Map()
  for (const job of jobs) {
    const reason = keepReason(job, { env, now, open })
    if (reason) reasons.set(job.jobId, reason)
  }
  // A reply resumes the turn before it, so the chain behind a kept job stays.
  for (const id of [...reasons.keys()]) {
    for (let parent = byId.get(byId.get(id).parentJobId); parent && !reasons.has(parent.jobId); parent = byId.get(parent.parentJobId)) {
      reasons.set(parent.jobId, 'earlier turn of a kept job')
    }
  }
  const report = { remove: [], keep: [] }
  for (const job of jobs) {
    let bytes = 0
    try {
      bytes = dirBytes(jobDir(job.jobId, env))
    } catch {
      // a database row without its folder
    }
    const row = { jobId: job.jobId, title: job.title ?? null, agent: job.agent, createdAt: job.createdAt, bytes }
    const reason = reasons.get(job.jobId)
    if (reason) report.keep.push({ ...row, reason })
    else report.remove.push(row)
  }
  return report
}

/** Delete one job after checking it again under its own lock. */
function removeJob(jobId, { env, now, ctx, known }) {
  return withJsonLock(resultPath(jobId, env), () => {
    const job = readResult(jobId, env)
    if (keepReason(job, { env, now, open: openWork(ctx, env) }) || hasNewReply(jobId, known, env)) return false
    // The newline goes first: a line cut short by a crash then spoils only itself.
    fs.appendFileSync(paths(env).historyFile, '\n' + JSON.stringify(summarizeJob(job)))
    deleteJobRows(ctx, jobId)
    fs.rmSync(jobDir(jobId, env), { recursive: true, force: true })
    return true
  })
}

/**
 * Delete what historyReport() lists, at most `limit` jobs. Yields between jobs
 * so the dashboard keeps answering. One failure never stops the rest.
 */
export async function purgeHistory({ env = process.env, now = Date.now(), limit = Infinity } = {}) {
  const rescued = rescueWriterCopies({ env, now })
  const ctx = getDb(env)
  const known = new Set(jobFolders(env))
  const result = { removed: 0, bytes: 0, failed: [], rescued }
  for (const { jobId, bytes } of historyReport({ env, now }).remove.slice(0, limit)) {
    try {
      if (removeJob(jobId, { env, now, ctx, known })) {
        result.removed++
        result.bytes += bytes
      }
    } catch (error) {
      result.failed.push({ jobId, error: String(error?.message ?? error) })
    }
    await new Promise((resolve) => setImmediate(resolve))
  }
  trimSummaries(env)
  return result
}

function trimSummaries(env) {
  const { historyFile } = paths(env)
  let lines
  try {
    lines = fs.readFileSync(historyFile, 'utf8').split('\n').filter(Boolean)
  } catch {
    return
  }
  if (lines.length > MAX_SUMMARIES) writeTextAtomic(historyFile, lines.slice(-MAX_SUMMARIES).join('\n'))
}

/**
 * A hub that died while a scoped writer ran leaves its copy behind, with work
 * that was never saved. Export it as the job's patch, then drop the copy.
 * A copy that cannot be read stays where it is.
 */
export function rescueWriterCopies({ env = process.env, now = Date.now() } = {}) {
  const scratchRoot = path.join(paths(env).home, 'scratch')
  let ids = []
  try {
    ids = fs.readdirSync(scratchRoot)
  } catch {
    return []
  }
  const rescued = []
  for (const jobId of ids) {
    // Taking the lock would create the folder of a job that was deleted.
    if (!fs.existsSync(resultPath(jobId, env))) continue
    try {
      // One process at a time: a second one would read a copy that is being removed.
      if (withJsonLock(path.join(jobDir(jobId, env), 'rescue'), () => rescueCopy(jobId, path.join(scratchRoot, jobId), { env, now }), RESCUE_LOCK)) rescued.push(jobId)
    } catch {
      // no such job, another process has it, or an unreadable copy: leave it
    }
  }
  return rescued
}

function rescueCopy(jobId, dir, { env, now }) {
  const job = readResult(jobId, env)
  if (job.mode !== 'write' || !FINISHED.has(job.status) || job.scratchWrite || !job.scratchBase) return false
  // The hub that ran it may still be saving the changes itself.
  if (!(now - Date.parse(job.updatedAt) > RESCUE_AFTER_MS)) return false
  // Without its own .git, git would use whatever repository is above it.
  if (!fs.existsSync(path.join(dir, '.git'))) return false
  const { inScope, outOfScope, patch } = collectScopedChanges({ dir, base: job.scratchBase, writeScope: job.writeScope })
  const patchPath = patch.length > 0 ? path.join(jobDir(jobId, env), 'scope.patch') : null
  if (patchPath) fs.writeFileSync(patchPath, patch)
  updateResult(jobId, {
    scratchWrite: { base: job.scratchBase, applied: false, appliedPaths: [], unappliedPaths: inScope, discardedPaths: outOfScope, patchPath, reason: 'the hub stopped before this job ended; its changes were saved as a patch' },
  }, env)
  removeScratchCopy({ dir })
  return true
}

/**
 * Start a new event log once the current one is a day old. The previous one
 * is kept beside it, where readTail() still finds it. Renaming instead of
 * cutting means a watcher sees an empty file, not old events again.
 */
export function rotateEvents({ env = process.env, now = Date.now() } = {}) {
  const { eventsFile, previousEventsFile } = paths(env)
  // Two processes rotating at once would replace the previous day with nothing.
  return withJsonLock(eventsFile, () => {
    let first
    try {
      const fd = fs.openSync(eventsFile, 'r')
      const head = Buffer.alloc(8192)
      const read = fs.readSync(fd, head, 0, head.length, 0)
      fs.closeSync(fd)
      first = Date.parse(JSON.parse(head.toString('utf8', 0, read).split('\n')[0]).ts)
    } catch {
      return false
    }
    if (!(now - first > RECENT_WINDOW_MS)) return false
    fs.renameSync(eventsFile, previousEventsFile)
    fs.closeSync(fs.openSync(eventsFile, 'a'))
    return true
  })
}
