import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

/**
 * Which process a pid meant when it was written down. Pids are reused, so the
 * start time goes with it.
 */

function stat(pid) {
  try {
    const text = fs.readFileSync(`/proc/${pid}/stat`, 'utf8')
    // The command name may hold spaces and parentheses: read after the last one.
    const fields = text.slice(text.lastIndexOf(')') + 2).split(' ')
    return { state: fields[0], started: fields[19] }
  } catch {
    return fs.existsSync('/proc/self/stat') ? null : statWithPs(pid)
  }
}

/** For systems without /proc, such as macOS. */
export function statWithPs(pid) {
  try {
    const line = execFileSync('ps', ['-o', 'stat=', '-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { PATH: process.env.PATH, LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    const [state, ...started] = line.split(/\s+/)
    return started.length ? { state: state[0], started: started.join(' ') } : null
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

/** Whether signalling the group this process led cannot reach a stranger that got its pid. */
export function ownsGroup(identity) {
  return isRunning(identity) || !isRunning({ pid: identity?.pid, started: null })
}
