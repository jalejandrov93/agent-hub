import fs from 'node:fs'
import { adapterFor as defaultAdapterFor } from './adapters/index.mjs'
import { KILL_GRACE_S } from './config.mjs'
import { appendEvent } from './eventlog.mjs'
import { appendWarning, finishJob } from './jobrunner.mjs'
import { listJobs, updateResult } from './jobstore.mjs'
import { killProcessGroup } from './process.mjs'
import { identify, isRunning } from './process-identity.mjs'
import { removeScratchCopy } from './scratchcopy.mjs'

/**
 * Jobs outlive the hub process that started them: the agent writes straight to
 * its log file, so closing the session does not stop it. Whichever hub process
 * notices first takes the job over and finishes it as its own hub would have.
 */

const WATCH_INTERVAL_MS = 30_000
const NO_ANSWER = 'the hub that started this job stopped, and the agent ended without a final answer'

/** Take the job over, unless its hub is alive or another process got here first. */
function claim(jobId, env) {
  let claimed = null
  updateResult(jobId, (job) => {
    if (job.status !== 'running' || !job.owner || isRunning(job.owner.hub)) return {}
    claimed = { ...job, owner: { ...job.owner, hub: identify(process.pid) } }
    return { owner: claimed.owner }
  }, env)
  return claimed
}

/**
 * The exit code went with the old hub, so success needs the adapter's own mark
 * of a finished run in the log. Half an answer is kept, but not called success.
 */
function strictAdapter(adapter) {
  return {
    ...adapter,
    classifyError(stdout, exitInfo) {
      const error = adapter.classifyError(stdout, exitInfo)
      if (error && error.kind !== 'empty') return error
      if (!error && (adapter.ranToEnd?.(stdout) ?? true)) return null
      const { text, sessionId } = adapter.parseResult(stdout)
      return { kind: 'orphaned', retriable: true, message: NO_ANSWER, partialText: error?.partialText || text, sessionId: error?.sessionId ?? sessionId }
    },
  }
}

async function finishAdopted(job, { env, timedOut, adapterFor }) {
  const { jobId, agent, model, cwd, title, mode } = job
  const scratchDir = job.isolation?.dir ?? job.owner.scratch?.dir
  const writeCopy = job.scratchBase ? { ...job.owner.scratch, base: job.scratchBase, writeScope: job.writeScope } : null
  try {
    if (mode === 'read' && !scratchDir) {
      appendWarning(jobId, 'the hub that started this job stopped, so it was not checked whether the agent changed files', env)
    }
    await finishJob({ jobId, agent, model, cwd, title, adapter: strictAdapter(adapterFor(agent)), mode, env, timedOut, taskType: job.taskType ?? null, writeCopy })
  } catch (error) {
    const message = `could not finish a job whose hub stopped: ${String(error?.message ?? error)}`
    updateResult(jobId, { status: 'failed', errorKind: 'orphaned', error: message }, env)
    appendEvent({ kind: 'job.failed', agent, model, cwd, title, jobId, errorKind: 'orphaned', summary: message }, { env })
    if (writeCopy) return // rescueWriterCopies() still needs the copy
  }
  if (scratchDir && fs.existsSync(scratchDir)) removeScratchCopy({ dir: scratchDir })
}

/**
 * Finish the jobs whose hub is gone: those whose agent ended, and those past
 * their timeout, which are stopped first. One failure never stops the rest.
 * @returns {Promise<string[]>} the jobs finished here
 */
export async function finishAbandonedJobs({ env = process.env, now = Date.now(), adapterFor = defaultAdapterFor, killFn = killProcessGroup } = {}) {
  const finished = []
  for (const { jobId, status, owner, timeoutS } of listJobs(env)) {
    if (status !== 'running' || !owner || isRunning(owner.hub)) continue
    const alive = isRunning(owner.agent)
    const overdue = timeoutS > 0 && now - Date.parse(owner.at) > (timeoutS + KILL_GRACE_S) * 1000
    if (alive && !overdue) continue
    try {
      const job = claim(jobId, env)
      if (!job) continue
      if (alive) await killFn(owner.agent.pid)
      await finishAdopted(job, { env, timedOut: alive, adapterFor })
      finished.push(jobId)
    } catch (error) {
      console.error(`[agent-hub] could not take over job ${jobId}: ${String(error?.message ?? error)}`)
    }
  }
  return finished
}

/** Look for abandoned jobs now and then again and again, one pass at a time. */
export function watchAbandonedJobs({ env = process.env, intervalMs = WATCH_INTERVAL_MS, finishFn = finishAbandonedJobs } = {}) {
  let busy = false
  const pass = async () => {
    if (busy) return
    busy = true
    try {
      await finishFn({ env })
    } catch (error) {
      console.error(`[agent-hub] looking for abandoned jobs failed: ${String(error?.message ?? error)}`)
    } finally {
      busy = false
    }
  }
  pass()
  const timer = setInterval(pass, intervalMs)
  timer.unref?.()
  return { stop: () => clearInterval(timer) }
}
