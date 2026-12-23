import fs from 'node:fs'
import { adapterFor as defaultAdapterFor } from './adapters/index.mjs'
import { KILL_GRACE_S } from './config.mjs'
import { readJsonSafe } from './fsutil.mjs'
import { beforePath, failUnfinished, finishJob } from './jobrunner.mjs'
import { listJobs, updateResult } from './jobstore.mjs'
import { killProcessGroup } from './process.mjs'
import { identify, isRunning, ownsGroup } from './process-identity.mjs'
import { snapshotFromJson } from './readguard.mjs'
import { removeScratchCopy } from './scratchcopy.mjs'

/**
 * Jobs outlive the hub process that started them: the agent's output goes to a
 * logger process instead of through the hub, so closing the session does not stop it. Whichever hub process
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

function readBefore(jobId, env) {
  const { snapshot, scratchSnapshot } = readJsonSafe(beforePath(jobId, env), {})
  return { snapshot: snapshotFromJson(snapshot), scratchSnapshot: snapshotFromJson(scratchSnapshot) }
}

async function finishAdopted(job, { env, timedOut, adapterFor }) {
  const { jobId, agent, model, cwd, title, mode } = job
  const copy = job.owner.scratch && fs.existsSync(job.owner.scratch.dir) ? { ...job.owner.scratch, cwd: job.owner.scratch.cwd ?? job.owner.scratch.dir } : null
  const writeCopy = job.scratchBase ? { ...job.owner.scratch, base: job.scratchBase, writeScope: job.writeScope } : null
  const adapter = adapterFor(agent)
  try {
    await finishJob({
      jobId, agent, model, cwd, title, mode, env, timedOut, writeCopy,
      taskType: job.taskType ?? null,
      // Changes already applied mean its own hub saw the agent succeed.
      adapter: job.scratchWrite?.applied ? adapter : strictAdapter(adapter),
      ...readBefore(jobId, env),
      scratch: mode === 'read' ? copy : null,
      // Not a failure: the caller may have edited files since the agent ended.
      readGuardLevel: 'warn',
    })
  } catch (error) {
    failUnfinished(jobId, error, env)
    if (writeCopy) return // rescueWriterCopies() still needs the copy
  }
  if (copy) removeScratchCopy({ dir: copy.dir })
}

/** The agent, or something it left working in the background. */
const isWorking = (owner) => isRunning(owner.agent) || isRunning(owner.logger)

async function stopAgent(owner, killFn) {
  if (ownsGroup(owner.agent)) await killFn(owner.agent.pid)
  // What it had to say is written once the logger ends.
  for (let i = 0; i < 50 && isRunning(owner.logger); i++) await new Promise((resolve) => setTimeout(resolve, 100))
  if (isRunning(owner.logger)) process.kill(owner.logger.pid, 'SIGTERM')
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
    const alive = isWorking(owner)
    const overdue = timeoutS > 0 && now - Date.parse(owner.at) > (timeoutS + KILL_GRACE_S) * 1000
    if (alive && !overdue) continue
    try {
      const job = claim(jobId, env)
      if (!job) continue
      if (alive) await stopAgent(owner, killFn)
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
