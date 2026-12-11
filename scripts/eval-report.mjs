#!/usr/bin/env node
/**
 * Summarize agent-hub job records over a time window and optional title prefix.
 *
 * Usage:
 *   node scripts/eval-report.mjs [--since <iso>] [--until <iso>] [--label-prefix <p>] [--json]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { listJobs } from '../src/jobstore.mjs'

const TERMINAL_STATUSES = new Set(['succeeded', 'failed', 'canceled'])

function roundTo(value, decimals) {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

function parseOptionalIso(value, flagName) {
  if (value == null || value === '') return null
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) {
    throw new Error(`Invalid ${flagName} timestamp: ${value}`)
  }
  return ms
}

function nearestRankPercentile(sorted, p) {
  if (sorted.length === 0) return null
  const rank = Math.ceil((p / 100) * sorted.length)
  const index = Math.min(Math.max(rank - 1, 0), sorted.length - 1)
  return sorted[index]
}

function extractTokenCount(tokens) {
  if (typeof tokens === 'number' && Number.isFinite(tokens)) return tokens
  if (tokens && typeof tokens === 'object' && !Array.isArray(tokens)) {
    const input = typeof tokens.input === 'number' && Number.isFinite(tokens.input) ? tokens.input : 0
    const output = typeof tokens.output === 'number' && Number.isFinite(tokens.output) ? tokens.output : 0
    if (typeof tokens.input === 'number' || typeof tokens.output === 'number') {
      return input + output
    }
  }
  return 0
}

function sortObjectKeys(obj) {
  const out = {}
  for (const key of Object.keys(obj).sort((a, b) => a.localeCompare(b))) {
    out[key] = obj[key]
  }
  return out
}

function filterJobs(jobs, { since, until, labelPrefix }) {
  const sinceMs = parseOptionalIso(since, 'since')
  const untilMs = parseOptionalIso(until, 'until')
  const hasPrefix = typeof labelPrefix === 'string' && labelPrefix.length > 0

  return jobs.filter((job) => {
    if (!job || typeof job !== 'object') return false
    if (sinceMs != null || untilMs != null) {
      const createdMs = Date.parse(job.createdAt)
      if (!Number.isFinite(createdMs)) return false
      if (sinceMs != null && createdMs < sinceMs) return false
      if (untilMs != null && createdMs > untilMs) return false
    }
    if (hasPrefix) {
      if (typeof job.title !== 'string' || !job.title.startsWith(labelPrefix)) return false
    }
    return true
  })
}

/**
 * Pure aggregation over an array of job records.
 *
 * @param {object[]} jobs
 * @param {object} [options]
 * @param {string|null} [options.since]
 * @param {string|null} [options.until]
 * @param {string|null} [options.labelPrefix]
 */
export function summarize(jobs, { since = null, until = null, labelPrefix = null } = {}) {
  const list = Array.isArray(jobs) ? jobs : []
  const matched = filterJobs(list, { since, until, labelPrefix })

  const buckets = new Map()
  let tokens = 0
  let costSum = 0
  let costKnown = false
  const verification = { ran: 0, passed: 0, failed: 0, skipped: 0 }
  const errorKinds = {}
  const profiles = {}
  const elapsedSamples = []
  let discardedPaths = 0

  for (const job of matched) {
    const agent = typeof job.agent === 'string' ? job.agent : ''
    const model = typeof job.model === 'string' ? job.model : ''
    const bucketKey = `${agent}\0${model}`
    let bucket = buckets.get(bucketKey)
    if (!bucket) {
      bucket = { agent, model, count: 0, succeeded: 0, failed: 0, canceled: 0, nonTerminal: 0 }
      buckets.set(bucketKey, bucket)
    }
    bucket.count += 1
    if (job.status === 'succeeded') bucket.succeeded += 1
    else if (job.status === 'failed') bucket.failed += 1
    else if (job.status === 'canceled') bucket.canceled += 1
    else bucket.nonTerminal += 1 // queued/running: explains count > succeeded+failed+canceled

    tokens += extractTokenCount(job.tokens)

    if (typeof job.costUsd === 'number' && Number.isFinite(job.costUsd)) {
      costSum += job.costUsd
      costKnown = true
    }

    if (job.verification && typeof job.verification === 'object') {
      if (job.verification.skipped === true) {
        verification.skipped += 1
      } else if (job.verification.ok === true) {
        verification.ran += 1
        verification.passed += 1
      } else if (job.verification.ok === false) {
        verification.ran += 1
        verification.failed += 1
      }
    }

    if (typeof job.errorKind === 'string' && job.errorKind.length > 0) {
      errorKinds[job.errorKind] = (errorKinds[job.errorKind] ?? 0) + 1
    }

    if (typeof job.profile === 'string' && job.profile.length > 0) {
      profiles[job.profile] = (profiles[job.profile] ?? 0) + 1
    }

    if (TERMINAL_STATUSES.has(job.status)) {
      const startMs = Date.parse(job.createdAt)
      const endMs = Date.parse(job.finishedAt ?? job.updatedAt)
      if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
        elapsedSamples.push((endMs - startMs) / 1000)
      }
    }

    if (Array.isArray(job.scratchWrite?.discardedPaths)) {
      discardedPaths += job.scratchWrite.discardedPaths.length
    }
  }

  const byAgentModel = Array.from(buckets.values())
    .map((b) => ({
      ...b,
      successRate: b.count === 0 ? null : roundTo(b.succeeded / b.count, 4),
    }))
    .sort((a, b) => {
      const agentCmp = a.agent.localeCompare(b.agent)
      return agentCmp !== 0 ? agentCmp : a.model.localeCompare(b.model)
    })

  elapsedSamples.sort((a, b) => a - b)
  const p50Raw = nearestRankPercentile(elapsedSamples, 50)
  const p95Raw = nearestRankPercentile(elapsedSamples, 95)

  return {
    window: {
      since: since || null,
      until: until || null,
      labelPrefix: labelPrefix || null,
    },
    totalJobs: matched.length,
    byAgentModel,
    tokens,
    // null when no matched job reported a numeric cost, so "unknown" is not shown as $0.
    costUsd: costKnown ? roundTo(costSum, 6) : null,
    verification,
    errorKinds: sortObjectKeys(errorKinds),
    profiles: sortObjectKeys(profiles),
    elapsed: {
      p50: p50Raw == null ? null : roundTo(p50Raw, 3),
      p95: p95Raw == null ? null : roundTo(p95Raw, 3),
      samples: elapsedSamples.length,
    },
    discardedPaths,
  }
}

function formatTable(rows, columns) {
  const widths = columns.map((col) =>
    Math.max(col.header.length, ...rows.map((r) => String(col.value(r)).length))
  )
  const renderRow = (cells) => cells.map((c, i) => String(c).padEnd(widths[i])).join('  ')
  const header = renderRow(columns.map((c) => c.header))
  const divider = widths.map((w) => '-'.repeat(w)).join('  ')
  const body = rows.map((r) => renderRow(columns.map((c) => c.value(r))))
  return [header, divider, ...body].join('\n')
}

function formatHistogram(record) {
  const entries = Object.entries(record)
  if (entries.length === 0) return 'none'
  return entries.map(([k, v]) => `${k}=${v}`).join(', ')
}

export function formatHumanReport(report) {
  const lines = []
  lines.push('Agent Hub Evaluation Report')
  lines.push(
    `Window: since=${report.window.since ?? '*'}  until=${report.window.until ?? '*'}  labelPrefix=${report.window.labelPrefix ?? '*'}`
  )
  lines.push(`Total jobs: ${report.totalJobs}`)

  if (report.totalJobs === 0) {
    lines.push('No matching jobs found.')
    return lines.join('\n')
  }

  lines.push(`Tokens: ${report.tokens}  Cost USD: ${report.costUsd == null ? 'unknown' : '$' + report.costUsd.toFixed(4)}`)
  lines.push(
    `Elapsed (terminal n=${report.elapsed.samples}): p50=${report.elapsed.p50 ?? '-'}s  p95=${report.elapsed.p95 ?? '-'}s`
  )
  lines.push(
    `Verification: ran=${report.verification.ran} (passed=${report.verification.passed}, failed=${report.verification.failed}), skipped=${report.verification.skipped}`
  )
  lines.push(`Scoped-writer discardedPaths: ${report.discardedPaths}`)
  lines.push(`Error kinds: ${formatHistogram(report.errorKinds)}`)
  lines.push(`Agys profiles: ${formatHistogram(report.profiles)}`)
  lines.push('')
  lines.push(
    formatTable(report.byAgentModel, [
      { header: 'Agent', value: (r) => r.agent || '-' },
      { header: 'Model', value: (r) => r.model || '-' },
      { header: 'Count', value: (r) => r.count },
      { header: 'Succeeded', value: (r) => r.succeeded },
      { header: 'Failed', value: (r) => r.failed },
      { header: 'Running', value: (r) => r.nonTerminal },
      { header: 'SuccessRate', value: (r) => (r.successRate == null ? '-' : `${(r.successRate * 100).toFixed(1)}%`) },
    ])
  )
  return lines.join('\n')
}

function realpathSafe(targetPath) {
  try {
    return fs.realpathSync(targetPath)
  } catch {
    return path.resolve(targetPath)
  }
}

function isDirectExecution() {
  if (!process.argv[1]) return false
  return realpathSafe(process.argv[1]) === realpathSafe(fileURLToPath(import.meta.url))
}

function runCli(argv = process.argv.slice(2), env = process.env) {
  const { values } = parseArgs({
    args: argv,
    options: {
      since: { type: 'string' },
      until: { type: 'string' },
      'label-prefix': { type: 'string' },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  })

  if (values.help) {
    console.log(
      'Usage: node scripts/eval-report.mjs [--since <iso>] [--until <iso>] [--label-prefix <p>] [--json]'
    )
    return
  }

  const jobs = listJobs(env)
  const report = summarize(jobs, {
    since: values.since ?? null,
    until: values.until ?? null,
    labelPrefix: values['label-prefix'] ?? null,
  })

  if (values.json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log(formatHumanReport(report))
  }
}

if (isDirectExecution()) {
  try {
    runCli()
  } catch (error) {
    console.error(`eval-report: ${error?.message ?? error}`)
    process.exitCode = 1
  }
}
