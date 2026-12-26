import fs from 'node:fs'
import { paths } from './config.mjs'
import { updateJsonLocked } from './fsutil.mjs'
import { readModelPolicy } from './model-policy.mjs'
import { findSuccessor, hasGoodCatalog } from './model-successors.mjs'

/**
 * Which Antigravity model line the tasks use. DELEGATION_MAP pins one line
 * (`gemini-4-hydrogen`) at the effort each task needs; Google replaces lines
 * under new names (`gemini-helium`), which no version rule can connect. So the
 * user picks the line in the dashboard and every task keeps its effort.
 *
 * Stored as { "agy": { "line": "<line id>" } } in model-policy.json.
 */
export const DEFAULT_AGY_LINE = 'gemini-4-hydrogen'

/** The efforts DELEGATION_MAP asks for: a line without one of them cannot take every task. */
const TASK_EFFORTS = ['low', 'medium', 'high']
const EFFORTS = [...TASK_EFFORTS, 'xhigh']
const MODEL_ID = new RegExp(`^(.+)-(${EFFORTS.join('|')})$`)

/** discovery.json read directly: discovery.mjs imports this module. */
function readAgyCatalog(env) {
  try {
    return JSON.parse(fs.readFileSync(paths(env).discoveryFile, 'utf8')).agy ?? null
  } catch {
    return null
  }
}

/** The lines agy lists that can take every task, in catalog order. */
function linesOf(row) {
  if (!hasGoodCatalog(row)) return []
  const efforts = new Map()
  for (const { id } of row.models) {
    const [, line, effort] = String(id).match(MODEL_ID) ?? []
    if (line) efforts.set(line, [...(efforts.get(line) ?? []), effort])
  }
  return [...efforts]
    .filter(([, has]) => TASK_EFFORTS.every((effort) => has.includes(effort)))
    .map(([id, has]) => ({ id, efforts: EFFORTS.filter((effort) => has.includes(effort)) }))
}

const chosenLine = (env) => {
  const line = readModelPolicy(env).agy?.line
  return typeof line === 'string' && line ? line : null
}

/**
 * The user's line, or the pinned one. A line agy no longer lists gives way:
 * the choice to the pinned line, the pinned line to a newer version of itself
 * (left to model-successors.mjs), and last to the first Gemini line listed.
 * Without a catalog there is no evidence, so nothing gives way.
 */
function lineInUse(row, chosen) {
  if (!hasGoodCatalog(row)) return chosen ?? DEFAULT_AGY_LINE
  const lines = linesOf(row).map(({ id }) => id)
  if (chosen && lines.includes(chosen)) return chosen
  if (row.models.some(({ id }) => String(id).startsWith(`${DEFAULT_AGY_LINE}-`))) return DEFAULT_AGY_LINE
  if (findSuccessor({ agent: 'agy', model: `${DEFAULT_AGY_LINE}-low`, discovery: { agy: row } })) return DEFAULT_AGY_LINE
  return lines.find((id) => id.startsWith('gemini-')) ?? DEFAULT_AGY_LINE
}

/** `chain` with every step of the pinned line moved to the line in use, at the same effort. */
export function applyAgyLine(chain, { env = process.env } = {}) {
  const line = lineInUse(readAgyCatalog(env), chosenLine(env))
  if (line === DEFAULT_AGY_LINE) return chain
  const move = (step) => {
    const [, from, effort] = (step?.agent === 'agy' && String(step.model).match(MODEL_ID)) || []
    return from === DEFAULT_AGY_LINE ? { ...step, model: `${line}-${effort}` } : step
  }
  return chain.map((step) => (step.parallelWith ? { ...move(step), parallelWith: move(step.parallelWith) } : move(step)))
}

/** What the dashboard shows: the lines to pick from, the user's choice and the one in use. */
export function agyLineView({ env = process.env } = {}) {
  const row = readAgyCatalog(env)
  const chosen = chosenLine(env)
  return { catalogAvailable: hasGoodCatalog(row), lines: linesOf(row), chosen, inUse: lineInUse(row, chosen) }
}

/** Choose a listed line, or null to go back to the pinned one. */
export function setAgyLine({ line, env = process.env }) {
  if (line !== null && !linesOf(readAgyCatalog(env)).some(({ id }) => id === line)) {
    throw new Error(`agy does not list the line "${line}" at every effort the tasks use`)
  }
  updateJsonLocked(
    paths(env).modelPolicyFile,
    (policy) => {
      policy.agy = { ...(policy.agy ?? {}), line }
    },
    { defaultValue: {} }
  )
  return agyLineView({ env })
}
