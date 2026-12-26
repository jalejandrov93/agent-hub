import { historyPurgeEnabled, purgeHistory, rotateEvents } from './history.mjs'
import { quotaRefreshMs, quotaRoutingMode, refreshQuota } from './routing/quota-gate.mjs'

/**
 * Periodic upkeep: the quota refresh and the history purge. It belongs to the
 * DASHBOARD process, the only long-lived process in agent-hub (startDashboard
 * calls startScheduler); the MCP server is a per-session stdio process that
 * dies with the Claude session, so index.mjs does not start it.
 */

const HISTORY_INTERVAL_MS = 60 * 60 * 1000
// Enough for a busy hour, small enough not to keep the disk busy.
const HISTORY_BATCH = 500

const defaultLog = (...args) => console.error(...args)

function message(error) {
  return String(error?.message ?? error)
}

/**
 * Start the timers. Returns { stop() }. They are unref()ed so they can never be
 * the reason the process stays alive. AGENT_HUB_QUOTA_ROUTING=skip refreshes
 * quota and clears exhaustion marks every AGENT_HUB_QUOTA_REFRESH_S (0 disables
 * it). AGENT_HUB_HISTORY_PURGE=on deletes old history every hour.
 */
export function startScheduler({
  env = process.env,
  logFn = defaultLog,
  refreshQuotaFn = refreshQuota,
  purgeHistoryFn = purgeHistory,
  historyMs = HISTORY_INTERVAL_MS,
} = {}) {
  const quotaMs = quotaRoutingMode(env) === 'skip' ? quotaRefreshMs(env) : 0
  const quotaTimer = quotaMs > 0
    ? setInterval(() => {
        refreshQuotaFn({ env }).catch((error) => logFn(`[agent-hub] quota refresh failed: ${message(error)}`))
      }, quotaMs)
    : null
  quotaTimer?.unref?.()

  const historyTimer = historyPurgeEnabled(env)
    ? setInterval(async () => {
        try {
          rotateEvents({ env })
          const { removed, failed } = await purgeHistoryFn({ env, limit: HISTORY_BATCH })
          if (removed || failed.length) logFn(`[agent-hub] history: deleted ${removed} job(s), ${failed.length} failed`)
        } catch (error) {
          logFn(`[agent-hub] history purge failed: ${message(error)}`)
        }
      }, historyMs)
    : null
  historyTimer?.unref?.()

  return {
    stop() {
      if (quotaTimer) clearInterval(quotaTimer)
      if (historyTimer) clearInterval(historyTimer)
    },
  }
}
