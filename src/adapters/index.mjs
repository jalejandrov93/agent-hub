import * as agy from './agy.mjs'
import * as opencode from './opencode.mjs'
import * as copilot from './copilot.mjs'
import * as codex from './codex.mjs'
import * as gentleShell from './gentle-shell.mjs'

export const ADAPTERS = { agy, opencode, copilot, codex, 'gentle-shell': gentleShell }

export function adapterFor(agent) {
  const adapter = ADAPTERS[agent]
  if (!adapter) throw new Error(`unknown agent: ${agent}`)
  return adapter
}

/** Argv for the "list models" command per agent, used by preflight L1. */
export function modelsArgv(agent, model) {
  if (agent === 'agy') return ['models']
  // v2 dropped the provider positional and --verbose (E8): the catalog is now
  // one server-side call that returns every provider's models in one shot
  // (E9), so the model argument goes unused here.
  if (agent === 'opencode') return ['api', 'model.list']
  if (agent === 'copilot') return ['help', 'config']
  // Codex has no model-list command; listModels() ignores stdout and returns
  // the single CLI default, so a harmless argv keeps preflight L1 from failing.
  if (agent === 'codex') return ['--version']
  // Everything after `--` goes to pi; the list covers every signed-in provider.
  if (agent === 'gentle-shell') return ['--', '--list-models']
  throw new Error(`unknown agent: ${agent}`)
}
