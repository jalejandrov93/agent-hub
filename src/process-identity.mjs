import fs from 'node:fs'

/**
 * Which process a pid meant when it was written down. Pids are reused, so on
 * Linux the start time goes with it. Elsewhere the pid alone has to do.
 */

function stat(pid) {
  try {
    const text = fs.readFileSync(`/proc/${pid}/stat`, 'utf8')
    // The command name may hold spaces and parentheses: read after the last one.
    const fields = text.slice(text.lastIndexOf(')') + 2).split(' ')
    return { state: fields[0], started: fields[19] }
  } catch {
    return null
  }
}

export function identify(pid) {
  return { pid, started: stat(pid)?.started ?? null }
}

/** @param {{ pid: number, started: string | null } | null | undefined} identity */
export function isRunning(identity) {
  if (!Number.isInteger(identity?.pid) || identity.pid <= 0) return false
  try {
    process.kill(identity.pid, 0)
  } catch (error) {
    if (error.code !== 'EPERM') return false
  }
  const now = stat(identity.pid)
  if (!now) return true
  return now.state !== 'Z' && (!identity.started || identity.started === now.started)
}
