import { historyReport, purgeHistory, rotateEvents } from './history.mjs'

const USAGE = `Usage: agent-hub history [--json]        what a purge would delete and keep; changes nothing
       agent-hub history purge --yes   delete it

Finished jobs older than a day go, unless they may hold the only copy of some
work. AGENT_HUB_HISTORY_PURGE=on makes the dashboard service do it every hour.`

const size = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${(bytes / 1e6).toFixed(1)} MB`)
const jobs = (n) => `${n} job${n === 1 ? '' : 's'}`
const total = (rows) => rows.reduce((sum, row) => sum + row.bytes, 0)

/** @returns {Promise<number>} exit code */
export async function runHistoryCli(args, { env = process.env, log = console.log, logError = console.error } = {}) {
  const key = args.join(' ')
  if (key === '--help' || key === '-h') {
    log(USAGE)
    return 0
  }
  if (key === 'purge') {
    logError('agent-hub history purge deletes jobs for good. Look at "agent-hub history" first, then add --yes.')
    return 1
  }
  if (key === 'purge --yes') {
    const done = await purgeHistory({ env })
    rotateEvents({ env })
    log(`Deleted ${jobs(done.removed)} (${size(done.bytes)}).`)
    if (done.rescued.length) log(`Saved the changes of ${jobs(done.rescued.length)} whose hub stopped early.`)
    for (const { jobId, error } of done.failed) logError(`Could not delete ${jobId}: ${error}`)
    return done.failed.length ? 1 : 0
  }
  if (key !== '' && key !== '--json') {
    logError(USAGE)
    return 1
  }
  const report = historyReport({ env })
  if (key === '--json') {
    log(JSON.stringify(report, null, 2))
    return 0
  }
  log(`Would delete ${jobs(report.remove.length)} (${size(total(report.remove))}). Would keep ${jobs(report.keep.length)} (${size(total(report.keep))}).`)
  const kept = Map.groupBy(report.keep, (row) => row.reason)
  for (const [reason, rows] of kept) {
    log(`\n${reason}: ${rows.length}`)
    if (reason !== 'recent') for (const row of rows) log(`  ${(row.createdAt ?? 'no date').slice(0, 10)}  ${row.agent}  ${row.title ?? row.jobId}`)
  }
  log('\nNothing was changed. To delete: agent-hub history purge --yes')
  return 0
}
