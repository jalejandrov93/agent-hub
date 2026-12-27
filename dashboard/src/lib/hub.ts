/**
 * Pure view model for the Now view: turns the raw API payloads into what the
 * screen says. No React and no clock of its own, so every rule is testable.
 */
import type {
  AgentQuotaRowT,
  AgentRow,
  AgysSnapshotResponseT,
  ConfigResponseT,
  Job,
  MetricsRowT,
} from "./types"

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

/** Jobs shorter than this many samples have no trustworthy "usual" time. */
const MIN_SAMPLES = 3

const PROVIDER_NAMES: Record<string, string> = {
  agy: "Antigravity",
  opencode: "OpenCode",
  copilot: "Copilot",
  codex: "Codex",
  "gentle-shell": "Gentle Shell",
  claude: "Claude",
  jules: "Jules",
}
export const providerName = (agent: string) => PROVIDER_NAMES[agent] ?? agent

// ---------- time ----------

/** "4 h 53 min", "5 d 11 h", "22 d". */
export function span(ms: number): string {
  const m = Math.max(0, Math.round(ms / MIN))
  const h = Math.floor(m / 60)
  const d = Math.floor(h / 24)
  if (d >= 9) return `${Math.round(m / 1440)} d`
  if (d) return `${d} d ${h % 24} h`
  if (h) return `${h} h ${m % 60} min`
  return `${m} min`
}

/** "12:07", "1:02:07". */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const pad = (n: number) => String(n).padStart(2, "0")
  const h = Math.floor(s / 3600)
  return h ? `${h}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

// ---------- quota ----------

export type QuotaBar = {
  key: string
  label: string
  /** Percent left, 0 to 100. */
  left: number
  resetsAt: number | null
  /** Percent of the window's time still to go, when its length is known. */
  timeLeft: number | null
  /** The account the hub is using now (accounts only). */
  selected?: boolean
}

function windowLabel(label: string, minutes: number | null): string {
  if (minutes === 300) return "5-hour"
  if (minutes === 10_080) return "Weekly"
  if (minutes !== null && minutes >= 40_000 && minutes <= 45_000) return "Monthly"
  return label === "Primary" ? "Quota" : label
}

function bar(key: string, label: string, used: number, reset: string | null | undefined, minutes: number | null, now: number): QuotaBar {
  const at = reset ? Date.parse(reset) : NaN
  const resetsAt = Number.isNaN(at) ? null : at
  // Past its reset the reading is old news: the window has refilled.
  const left = resetsAt !== null && resetsAt <= now ? 100 : Math.min(100, Math.max(0, 100 - used))
  return {
    key,
    label,
    left,
    resetsAt,
    timeLeft: resetsAt !== null && minutes ? Math.min(100, Math.max(0, ((resetsAt - now) / (minutes * MIN)) * 100)) : null,
  }
}

function meteredBars(rows: AgentQuotaRowT[], now: number): QuotaBar[] {
  const seen = new Set<string>()
  const out: QuotaBar[] = []
  for (const w of rows.flatMap((r) => r.quota?.windows ?? [])) {
    if (!w.usageKnown || w.usedPercent == null) continue
    // One CLI reports the same window for each model, and again as "Primary".
    const same = `${w.windowMinutes}|${w.resetsAt}|${w.usedPercent}`
    if (seen.has(same)) continue
    seen.add(same)
    out.push(bar(w.id, windowLabel(w.label, w.windowMinutes ?? null), w.usedPercent, w.resetsAt, w.windowMinutes ?? null, now))
  }
  return out.sort((a, b) => (a.resetsAt ?? Infinity) - (b.resetsAt ?? Infinity))
}

const BUCKET_MINUTES: Record<string, number> = { "5h": 300, weekly: 10_080 }

export type Account = { name: string; selected: boolean; bars: QuotaBar[] }

/** Antigravity accounts with a real quota reading; the CLI's header line parses as an account with no buckets. */
export function accountsOf(snapshot: AgysSnapshotResponseT | undefined, now: number): Account[] {
  if (!snapshot?.available) return []
  const inUse = snapshot.mode === "profile" ? snapshot.pinnedProfile : snapshot.selected?.name
  return snapshot.profiles
    .map((p) => ({
      name: p.name,
      selected: p.name === inUse,
      bars: (p.quota?.buckets ?? [])
        .filter((b) => b.usedPercent != null)
        .map((b) => {
          const family = b.id.startsWith("3p") ? "Claude" : "Gemini"
          const minutes = BUCKET_MINUTES[b.window ?? ""] ?? null
          return bar(b.id, `${family} ${windowLabel(b.label ?? "", minutes).toLowerCase()}`, b.usedPercent as number, b.resetTime, minutes, now)
        }),
    }))
    .filter((a) => a.bars.length > 0)
}

const tightest = (bars: QuotaBar[]) => bars.reduce<QuotaBar | null>((a, b) => (!a || b.left < a.left ? b : a), null)

/** The window that runs out first. Gemini's decide: the hub's Antigravity work runs on Gemini models. */
export function mainBar(account: Account): QuotaBar {
  const own = account.bars.filter((b) => b.label.startsWith("Gemini"))
  return tightest(own.length ? own : account.bars) as QuotaBar
}

// ---------- providers ----------

export type ProviderStatus = "ready" | "out" | "down" | "empty"
export type Provider = {
  id: string
  name: string
  status: ProviderStatus
  /** Why it is down, in the CLI's own words. */
  reason: string | null
  bars: QuotaBar[]
  accounts: Account[]
  models: { model: string; ok: boolean; note: string }[]
  /** Percent left before new work has to go elsewhere; null when not metered. */
  left: number | null
}

type Overrides = Pick<ConfigResponseT, "overrides">
/** The whole CLI is turned off: the hub acts as if it were not installed. */
export const cliOff = (config: Overrides | undefined, agent: string) =>
  !!config && !Array.isArray(config.overrides) && (config.overrides as Record<string, { hold?: boolean }>)?.[`${agent}:*`]?.hold === true

const ORDER = ["agy", "opencode", "copilot", "codex", "gentle-shell"]

export function buildProviders(input: {
  agents: AgentRow[]
  quota: AgentQuotaRowT[]
  accounts?: AgysSnapshotResponseT
  config?: ConfigResponseT
  now: number
}): Provider[] {
  const { agents, quota, config, now } = input
  const resolved = (config?.process.resolvedBins ?? {}) as Record<string, string | null>
  const ids = new Set([...agents.map((a) => a.agent), ...quota.map((q) => q.agent), ...Object.keys(resolved)])
  ids.delete("claude")
  for (const id of ids) if (cliOff(config, id)) ids.delete(id)
  const rank = (id: string) => (ORDER.includes(id) ? ORDER.indexOf(id) : ORDER.length)

  return [...ids].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map((id) => {
    const rows = agents.filter((a) => a.agent === id)
    const accounts = id === "agy" ? accountsOf(input.accounts, now) : []
    const pinned = input.accounts?.mode === "profile"
    let bars: QuotaBar[]
    let left: number | null
    if (accounts.length > 0) {
      bars = accounts.map((a) => ({ ...mainBar(a), key: a.name, label: a.name, selected: a.selected }))
      const usable = pinned ? bars.filter((b) => b.selected) : bars
      left = usable.length ? Math.max(...usable.map((b) => b.left)) : null
    } else {
      bars = meteredBars(quota.filter((q) => q.agent === id), now)
      left = tightest(bars)?.left ?? null
    }
    const works = rows.some((r) => r.status === "ready" || r.status === "degraded")
    const missing = id in resolved && resolved[id] === null
    const status: ProviderStatus =
      missing || (rows.length > 0 && !works) ? "down" : rows.length === 0 ? "empty" : left !== null && left <= 0 ? "out" : "ready"
    return {
      id,
      name: providerName(id),
      status,
      reason: missing ? "Command not found" : status === "down" ? (rows.find((r) => r.reason)?.reason ?? null) : null,
      bars,
      accounts,
      left,
      models: rows.map((r) => ({
        model: r.model,
        ok: r.status === "ready",
        note: r.status === "ready" ? "Ready" : (r.reason ?? r.status),
      })),
    }
  })
}

// ---------- jobs ----------

export const isActive = (job: Job) => job.status === "running" || job.status === "queued"

export type LiveJob = {
  job: Job
  id: string
  title: string
  project: string
  queued: boolean
  elapsed: number
  /** Time limit in ms, or null when the job has none on record. */
  limit: number | null
  usual: number | null
  /** Ms without output once past the quiet threshold, else null. */
  quietFor: number | null
  /** Halfway to the quiet threshold: not a problem yet. */
  slow: boolean
  lastOutput: number | null
}

export const jobTitle = (job: Job) => job.title || "Untitled job"

export function projectOf(job: Job): string {
  const repo = job.repo as { name?: string } | null | undefined
  return repo?.name ?? job.cwd?.split("/").filter(Boolean).pop() ?? job.remote?.source ?? ""
}

/** Median time of finished jobs of the same kind, from the closest match that has enough samples. */
export function usualMs(job: Job, rows: MetricsRowT[]): number | null {
  const enough = rows.filter((r) => r.p50Ms != null && r.succeeded >= MIN_SAMPLES && r.mode === job.mode && r.agent === job.agent)
  const hit =
    enough.find((r) => r.model === job.model && r.taskType === (job.taskType ?? null)) ??
    enough.filter((r) => r.taskType === (job.taskType ?? null)).sort((a, b) => b.samples - a.samples)[0]
  return hit?.p50Ms ?? null
}

/** `asOf` is when the data was read: a tab that slept must not mistake its own stale data for a quiet job. */
export function liveJobs(jobs: Job[], rows: MetricsRowT[], now: number, quietMs: number, asOf = now): LiveJob[] {
  return jobs
    .filter(isActive)
    .map((job): LiveJob => {
      const queued = job.status === "queued"
      const last = job.lastActivityAt ? Date.parse(job.lastActivityAt) : null
      const silent = !queued && last !== null ? asOf - last : 0
      return {
        job,
        id: job.jobId,
        title: jobTitle(job),
        project: projectOf(job),
        queued,
        elapsed: queued ? 0 : Math.max(0, now - Date.parse(job.createdAt)),
        limit: job.timeoutS ? job.timeoutS * 1000 : null,
        usual: usualMs(job, rows),
        quietFor: silent > quietMs ? silent : null,
        slow: silent > quietMs / 2,
        lastOutput: last,
      }
    })
    .sort((a, b) => Number(b.quietFor !== null) - Number(a.quietFor !== null) || Number(a.queued) - Number(b.queued) || b.elapsed - a.elapsed)
}

/** Share of the time limit used, 0 to 1. A job without a limit is measured against its usual time. */
export const usedShare = (j: LiveJob) => Math.min(1, j.elapsed / (j.limit ?? j.usual ?? HOUR))

/** Shared axis for the running bars: round steps that fit the longest limit. */
export function axisFor(jobs: LiveJob[]): { max: number; ticks: number[] } {
  const need = Math.max(10 * MIN, ...jobs.map((j) => Math.max(j.limit ?? 0, j.elapsed)))
  const step = [5, 10, 15, 20, 30, 60, 120, 240, 480].map((m) => m * MIN).find((s) => need / s <= 4) ?? DAY
  const max = Math.ceil(need / step) * step
  return { max, ticks: Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step) }
}

export type DoneTone = "ok" | "bad" | "warn" | "stop"
export type DoneJob = { job: Job; id: string; title: string; tone: DoneTone; word: string; note: string; took: number; end: number }

const ERRORS: Record<string, string> = {
  timeout: "Hit its time limit",
  apply_conflict: "Its changes did not apply",
  quota: "Ran out of quota",
  auth: "Not signed in",
  crash: "Crashed",
  orphaned: "The hub stopped while it ran",
}

export function doneJobs(jobs: Job[], now: number): DoneJob[] {
  return jobs
    .filter((j) => !isActive(j))
    .map((job): DoneJob => {
      const finished = job.finishedAt as string | null | undefined
      const end = Date.parse(finished ?? job.updatedAt)
      const base = { job, id: job.jobId, title: jobTitle(job), took: Math.max(0, end - Date.parse(job.createdAt)), end }
      if (job.status === "canceled") return { ...base, tone: "stop", word: "Canceled", note: "Canceled" }
      if (job.status === "failed") {
        const kind = job.errorKind ?? ""
        const limit = kind === "timeout" && job.timeoutS ? `Hit its ${span(job.timeoutS * 1000)} limit` : null
        return { ...base, tone: "bad", word: "Failed", note: limit ?? ERRORS[kind] ?? (kind ? kind.replaceAll("_", " ") : "Failed") }
      }
      if (job.verification?.outcome === "failed") return { ...base, tone: "bad", word: "Finished, checks failed", note: "Checks failed" }
      const scratch = job.scratchWrite as { appliedPaths?: string[]; applied?: boolean } | null | undefined
      if (job.mode === "write" && scratch && (scratch.appliedPaths ?? []).length === 0) {
        return { ...base, tone: "warn", word: "Finished without changes", note: "No changes applied" }
      }
      return { ...base, tone: "ok", word: "Succeeded", note: projectOf(job) }
    })
    .filter((d) => now - d.end < DAY)
    .sort((a, b) => b.end - a.end)
}

export type HeldPatch = { id: string; title: string; project: string; path: string; end: number }

/** Finished jobs whose changes were kept as a patch because they could not be applied. */
export function heldPatches(jobs: Job[]): HeldPatch[] {
  return jobs
    .filter((j) => !isActive(j))
    .flatMap((job) => {
      const scratch = job.scratchWrite as { applied?: boolean; patchPath?: string | null } | null | undefined
      if (!scratch?.patchPath || scratch.applied) return []
      return [{ id: job.jobId, title: jobTitle(job), project: projectOf(job), path: scratch.patchPath, end: Date.parse(job.updatedAt) }]
    })
    .sort((a, b) => b.end - a.end)
}

export const percent = (left: number) => (left > 0 ? Math.max(1, Math.round(left)) : 0)

// ---------- the sentence at the top ----------

export type Verdict = { tone: "run" | "idle" | "bad"; title: string; sub: string; glyph: string }

export function verdict(live: LiveJob[], providers: Provider[]): Verdict {
  const working = live.filter((j) => !j.queued)
  const queued = live.length - working.length
  const quiet = working.filter((j) => j.quietFor !== null)
  const down = providers.filter((p) => p.status === "down")
  const out = providers.filter((p) => p.status === "out")
  const bad = [
    quiet.length ? `${plural(quiet.length, "job")} stuck` : "",
    ...down.map((p) => `${p.name} down`),
    ...out.map((p) => `${p.name} out of quota`),
  ].filter(Boolean)

  const sub: string[] = []
  if (bad.length) {
    const fine = working.length - quiet.length
    if (fine) sub.push(`${plural(fine, quiet.length ? "other job" : "job")} running normally.`)
  } else if (working.length) {
    const longest = working.reduce((a, b) => (b.elapsed > a.elapsed ? b : a))
    const ran = Math.floor(longest.elapsed / MIN)
    sub.push(`Longest is “${longest.title}”, ${longest.limit ? `${ran} of ${Math.round(longest.limit / MIN)} min` : `${ran} min`}.`)
  }
  if (queued) sub.push(`${queued} waiting to start.`)
  const ready = providers.filter((p) => p.status === "ready")
  if (!bad.length && providers.length) {
    sub.push(ready.length === providers.length ? `All ${providers.length} providers ready.` : `${ready.length} of ${providers.length} providers ready.`)
  }
  const low = ready.filter((p) => p.left !== null).sort((a, b) => (a.left as number) - (b.left as number))[0]
  if (low) sub.push(`Tightest quota is ${low.name}, ${percent(low.left as number)}% left.`)

  return {
    tone: bad.length ? "bad" : working.length ? "run" : "idle",
    title: bad.length ? bad.join(", ") : working.length ? `${working.length} running, nothing stuck` : "Nothing running",
    sub: sub.join(" "),
    glyph: bad.length ? "!" : working.length ? String(working.length) : "",
  }
}
