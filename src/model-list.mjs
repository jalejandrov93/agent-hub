import { adapterFor, modelsArgv } from './adapters/index.mjs'
import { listAccountModels } from './providers/agy-accounts.mjs'

const SETTLE_ATTEMPTS = 8
const SETTLE_DELAY_MS = 300

/**
 * Run one agent's models-list command and return the raw command result.
 *
 * opencode loads providers lazily per location. The first request after a
 * location was unloaded gets a valid but empty list, the next can get every
 * known model, and only later ones get the models this account can use
 * (observed on v2.5.1: 0, 98, 46). So an empty answer starts a retry until two
 * answers in a row match. If none do, stdout comes back empty, which callers
 * already treat as "no answer" rather than "no models".
 */
async function runModelList({ agent, model, cwd, env, commandRunner }) {
  const adapter = adapterFor(agent)
  const run = () => commandRunner(adapter.cmd, modelsArgv(agent, model), { ...(cwd ? { cwd } : {}), env, timeoutMs: 60_000 })
  const idsOf = (result) => adapter.listModels(result.stdout).map((m) => m.id).join('\n')

  const first = await run()
  if (agent !== 'opencode' || first?.timedOut || !first?.stdout || idsOf(first)) return first

  let previous = ''
  for (let attempt = 0; attempt < SETTLE_ATTEMPTS; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, SETTLE_DELAY_MS))
    const result = await run()
    if (result?.timedOut || !result?.stdout) return result
    const ids = idsOf(result)
    if (ids && ids === previous) return result
    previous = ids
  }
  return { ...first, stdout: '' }
}

/**
 * The models one agent can use: { models, timedOut, empty }. For agy they come
 * from every agys account jobs can run on, with `profiles` saying whose each is.
 */
export async function listAgentModels({ agent, model, cwd, env, commandRunner }) {
  if (agent === 'agy') {
    const accounts = await listAccountModels({ env, commandRunner })
    if (accounts) return { ...accounts, timedOut: false, empty: false }
  }
  const result = await runModelList({ agent, model, cwd, env, commandRunner })
  return { models: adapterFor(agent).listModels(result?.stdout ?? ''), timedOut: Boolean(result?.timedOut), empty: !result?.stdout }
}
