import { paths } from '../config.mjs'
import { readJsonSafe } from '../fsutil.mjs'
import { listModels } from '../adapters/agy.mjs'
import { agysRunArgv, getAgysMode, listAgysProfiles } from './agys.mjs'

/**
 * Which models each agys account can use. Accounts can be on different plans,
 * so the agy row of discovery.json carries `profiles` ({ "<account>": [ids] })
 * next to `models`, which joins them all. An account missing from `profiles`
 * was never listed: nothing is assumed about it.
 */

/** Each list is an agy process of about 290 MB, so they do not all run at once. */
const CONCURRENCY = 3

const agyRow = (env) => readJsonSafe(paths(env || {}).discoveryFile, {})?.agy ?? {}

/** False only when the account was listed and the model is not in its list. */
export function accountHasModel(account, model, env = process.env, row = agyRow(env)) {
  const ids = row.profiles?.[account]
  return !Array.isArray(ids) || ids.includes(model)
}

/**
 * `candidates` with the accounts that lack `model` marked 'unavailable'. When
 * no account has it the lists prove nothing useful, and all stay as they were.
 */
export function markAccountsWithout(candidates, model, env = process.env) {
  const row = agyRow(env)
  if (!model || !row.profiles) return candidates
  const has = candidates.map(({ name }) => accountHasModel(name, model, env, row))
  if (!has.includes(true)) return candidates
  return candidates.map((candidate, i) => (has[i] ? candidate : { ...candidate, state: 'unavailable' }))
}

/**
 * Ask every account jobs can run on for its models: { models, profiles }.
 * Null when agys is off or missing, or no account answered, so the caller asks
 * plain agy. An account that fails while others answer keeps its last list.
 */
export async function listAccountModels({ env = process.env, commandRunner }) {
  const { mode, profile } = getAgysMode(env)
  if (mode === 'off') return null
  const names =
    mode === 'profile'
      ? [profile]
      : (await listAgysProfiles({ runCommandFn: commandRunner, env })).filter((p) => !/disabled/i.test(p.status ?? '')).map((p) => p.name)

  const answers = new Map()
  const queue = [...names]
  const worker = async () => {
    for (let name = queue.shift(); name; name = queue.shift()) {
      try {
        const result = await commandRunner('agys', agysRunArgv({ profile: name, agyArgv: ['models'] }), { env, timeoutMs: 60_000 })
        const models = result?.code === 0 && !result.timedOut ? listModels(result.stdout ?? '') : []
        if (models.length > 0) answers.set(name, models)
      } catch {
        // Same as an account that answers nothing.
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  if (answers.size === 0) return null

  const before = agyRow(env)
  const known = new Map((before.models ?? []).map((m) => [m.id, m]))
  const models = new Map()
  const profiles = {}
  for (const name of names) {
    const own = answers.get(name) ?? before.profiles?.[name]?.map((id) => known.get(id) ?? { id })
    if (!own) continue
    profiles[name] = own.map((m) => m.id)
    for (const m of own) if (!models.has(m.id)) models.set(m.id, m)
  }
  return { models: [...models.values()], profiles }
}
