/**
 * Which finished jobs still matter. The owner looks at the last day only;
 * the one reason to keep showing an older job is work that would be lost.
 */

export const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000

const FINISHED = new Set(['succeeded', 'failed', 'canceled'])

/** True when a scoped writer's in-scope patch was saved but never applied: it may be the only copy. */
export function holdsWork(job) {
  return job.scratchWrite?.applied === false && Boolean(job.scratchWrite.patchPath)
}

/** Active, finished within the window, or still holding work. `updatedAt` is only a fallback: later patches to a record move it. */
export function isCurrentJob(job, now = Date.now()) {
  if (!FINISHED.has(job.status) || holdsWork(job)) return true
  const finishedMs = Date.parse(job.finishedAt ?? job.updatedAt)
  return Number.isFinite(finishedMs) && now - finishedMs <= RECENT_WINDOW_MS
}
