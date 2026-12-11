/**
 * Opt-in MCP toolset profiles.
 *
 * Some hosts/models degrade with a large tool list. `AGENT_HUB_TOOLSET` selects
 * a subset at server-build time:
 *   - full (default when unset): every tool, unchanged behaviour.
 *   - core: the routing/job essentials plus Jules delegation and learning
 *     proposals, for hosts without tool search or smaller orchestrator models.
 *
 * Any other value falls back to full and logs one warning line.
 */
export const TOOLSETS = Object.freeze({
  full: null,
  core: Object.freeze([
    'agents_status',
    'agents_quota',
    'route',
    'dispatch',
    'delegate',
    'job_wait',
    'job_status',
    'job_result',
    'job_cancel',
    'job_reply',
    'jules_delegate',
    'learning_propose',
  ]),
})

/**
 * Resolve the toolset selected by AGENT_HUB_TOOLSET.
 *
 * @param {object} [env] environment to read (defaults to process.env)
 * @param {object} [options]
 * @param {Function} [options.warn] one-line warning sink for invalid values
 * @returns {{ name: string, allow: Set<string> | null }} allow is null for full
 */
export function resolveToolset(env = process.env, { warn = console.error } = {}) {
  const requested = env?.AGENT_HUB_TOOLSET
  if (requested === undefined || requested === 'full') return { name: 'full', allow: null }
  if (requested === 'core') return { name: 'core', allow: new Set(TOOLSETS.core) }
  warn(
    `[agent-hub] unknown AGENT_HUB_TOOLSET value "${requested}" — valid values are "full" and "core"; falling back to full`
  )
  return { name: 'full', allow: null }
}

/** Whether a tool is enabled by the resolved toolset (full enables everything). */
export function isToolEnabled(toolset, name) {
  return toolset?.allow == null ? true : toolset.allow.has(name)
}
