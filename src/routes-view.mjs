import { DELEGATION_MAP, evaluateCandidate, resolveChain, route } from './router.mjs'
import { computeMetrics } from './metrics.mjs'
import { isPoolModel } from './model-policy.mjs'
import { readOverrides } from './overrides.mjs'

const key = (c) => `${c.agent}:${c.model}`

/**
 * One task's path as route() would walk it right now. route() decides; this
 * only lines its answer up with the steps, so the dashboard cannot disagree
 * with the hub.
 */
async function pathOf(taskType, { env, metrics }) {
  const answer = await route({ taskType, env, _computeMetrics: () => metrics })
  const { steps: resolved, chain } = resolveChain(taskType, env)
  // A successor can land in a chain that already has it: trying it twice is still one step.
  const steps = resolved.filter((step, i) => resolved.findIndex((s) => key(s) === key(step)) === i)
  const order = [answer.primary, ...answer.fallbacks].filter(Boolean).map(key)
  const reasons = new Map(answer.skipped.map((s) => [key(s), s.reason]))

  const rows = steps.map((step) => {
    const members = isPoolModel(step.model) ? chain.filter((c) => c.agent === step.agent && `@${c.pool}` === step.model) : [step]
    const usable = members.filter((m) => order.includes(key(m)))
    const at = usable.length ? Math.min(...usable.map((m) => order.indexOf(key(m)))) : -1
    const row = {
      agent: step.agent,
      model: step.model,
      state: at === 0 ? 'now' : at > 0 ? 'next' : 'skipped',
      reason: at >= 0 ? null : (reasons.get(key(step)) ?? members.map((m) => reasons.get(key(m))).find(Boolean) ?? 'pool_empty'),
      at,
    }
    if (isPoolModel(step.model)) row.models = usable.map((m) => m.model)
    if (step.parallelWith) {
      const { agent, model } = step.parallelWith
      row.parallel = { agent, model, reason: evaluateCandidate(step.parallelWith, env).reason }
    }
    return row
  })

  // A quota gate may promote a fallback: the usable steps keep their places, in the order route() tries them.
  const usable = rows.filter((r) => r.at >= 0).sort((a, b) => a.at - b.at)
  return rows.map((r) => (r.at >= 0 ? usable.shift() : r)).map(({ at: _at, ...row }) => row)
}

/** Every task type with its path, and the models the user took out of their tasks. */
export async function routesView({ env = process.env } = {}) {
  const metrics = computeMetrics({ env })
  const tasks = []
  for (const [taskType, { why }] of Object.entries(DELEGATION_MAP)) {
    tasks.push({ taskType, why, steps: await pathOf(taskType, { env, metrics }) })
  }
  const removed = Object.entries(readOverrides(env))
    .filter(([, override]) => override?.removed === true)
    .map(([id]) => {
      const [agent, model] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)]
      const names = (step) => step && step.agent === agent && step.model === model
      const from = Object.entries(DELEGATION_MAP).filter(([, { chain }]) => chain.some((s) => names(s) || names(s.parallelWith)))
      return { agent, model, tasks: from.map(([taskType]) => taskType) }
    })
  return { tasks, removed }
}
