import fs from 'node:fs'
import path from 'node:path'
import { paths } from './config.mjs'

const MAX_LINE_BYTES = 4096
// Leave headroom for JSON escaping/quoting overhead of the summary field itself.
const MAX_SUMMARY_CHARS = 1500

const VALID_KINDS = new Set([
  'preflight',
  'job.queued',
  'job.started',
  'job.finished',
  'job.failed',
  'job.canceled',
  // Best-effort server-side session.interrupt cleanup fired on an opencode
  // timeout (E19) — see jobrunner.mjs attemptServerInterrupt. Opencode-only;
  // never emitted for an adapter without interruptArgv.
  'job.interrupted',
  'subagent.start',
  'subagent.stop',
  // Emitted on writes to proposals.json / learnings.json so the dashboard's
  // SSE stream refetches; those stores are not job events.
  'proposal.created',
  'proposal.decided',
  'learning.proposed',
  'learning.decided',
  'learning.probed',
  'harness.wake',
  'workflow.completed',
])

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true })
}

/**
 * Append one event as one JSON line. Uses a single fs.appendFileSync call so
 * that on POSIX, writes below PIPE_BUF-ish sizes interleave atomically across
 * concurrent processes (O_APPEND semantics) — never a partial/corrupted line.
 */
export function appendEvent(event, { env = process.env } = {}) {
  const { home, eventsFile } = paths(env)
  ensureDir(home)

  const normalized = {
    ts: new Date().toISOString(),
    source: 'hub',
    ...event,
  }

  if (typeof normalized.summary === 'string' && normalized.summary.length > MAX_SUMMARY_CHARS) {
    normalized.summary = normalized.summary.slice(0, MAX_SUMMARY_CHARS) + '…[truncated]'
  }

  let line = JSON.stringify(normalized)
  if (Buffer.byteLength(line, 'utf8') + 1 > MAX_LINE_BYTES) {
    // Fall back to dropping the summary entirely rather than emitting a
    // line so large it risks losing the atomic-append guarantee.
    const { summary, ...rest } = normalized
    line = JSON.stringify({ ...rest, summary: '[dropped: line too large]' })
  }

  fs.appendFileSync(eventsFile, line + '\n', { encoding: 'utf8' })
  return normalized
}

/** Last answers of readTail(), per log file and length, valid while the file has not changed. */
const tails = new Map()
const MAX_TAILS = 8

function fileStamp(file) {
  try {
    const { ino, size, mtimeNs } = fs.statSync(file, { bigint: true })
    return `${ino}:${size}:${mtimeNs}`
  } catch (error) {
    if (error.code === 'ENOENT') return 'none'
    throw error
  }
}

/**
 * Read the last N valid JSON lines from the event log, oldest-first, going on
 * into the day before when the current log is short (see history.mjs).
 * Malformed lines (partial writes, manual edits) are skipped, never thrown.
 *
 * The breakers ask this dozens of times for one route(), and the log grows to
 * several MB, so only the lines needed are parsed and an unchanged file is not
 * read again. Events are shared between calls: treat them as read-only.
 */
export function readTail({ n = 200, env = process.env } = {}) {
  const { eventsFile, previousEventsFile } = paths(env)
  const key = `${n}:${eventsFile}`
  const files = [eventsFile, previousEventsFile]
  const stamp = files.map(fileStamp).join('|')
  const known = tails.get(key)
  if (known?.stamp === stamp) return known.events.slice()

  const events = []
  for (const file of files) {
    if (events.length >= n) break
    let raw
    try {
      raw = fs.readFileSync(file, 'utf8')
    } catch (error) {
      if (error.code === 'ENOENT') continue
      throw error
    }
    const lines = raw.split('\n')
    for (let i = lines.length - 1; i >= 0 && events.length < n; i--) {
      if (lines[i].length === 0) continue
      try {
        events.push(JSON.parse(lines[i]))
      } catch {
        // skip malformed line
      }
    }
  }
  events.reverse()
  tails.delete(key)
  tails.set(key, { stamp, events })
  if (tails.size > MAX_TAILS) tails.delete(tails.keys().next().value)
  return events.slice()
}

export function eventsFilePath(env = process.env) {
  return paths(env).eventsFile
}

export { VALID_KINDS }
