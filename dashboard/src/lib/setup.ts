/**
 * Pure view model for the Setup pages. The hub decides who takes each task
 * (GET /api/routes); this only names it. No React and no clock of its own.
 */
import { accountsOf, cliOff, mainBar, percent, plural, providerName, type Account, type QuotaBar, type Verdict } from "./hub"
import type { AgentRow, AgysSnapshotResponseT, BreakerStateT, ConfigResponseT, Job, OverrideT, ProposalT, RouteStepT, RoutesResponseT } from "./types"

export const pairKey = (agent: string, model: string) => `${agent}:${model}`

const TASKS: Record<string, [name: string, why: string]> = {
  recon: ["Explore code", "Squeezes a lot of code into a short answer, on quota that renews"],
  "call-chain-trace": ["Trace a call chain", "Needs several reasoning steps and a long context"],
  research: ["Research", "Costs nothing and reads long pages"],
  triage: ["Triage", "The fastest answer wins"],
  "second-opinion": ["Second opinion", "A different family of models than Claude Code"],
  "adversarial-review": ["Adversarial review", "Two reviewers who cannot see each other"],
  "github-context": ["GitHub context", "Copilot has GitHub built in"],
  "mechanical-edit": ["Mechanical edit", "Cheap, and allowed to write files"],
  "implementation-with-repo-rules": ["Build with repo rules", "Only Claude Code loads your rules, skills and hooks"],
  architecture: ["Architecture", "The strongest reasoning available"],
  "structured-mechanical": ["Structured edit", "The cheapest Claude"],
  "ui-test": ["UI test", "Drives a real browser"],
}
const spaced = (id: string) => id.replaceAll(/[-_]/g, " ")
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
export const taskName = (id: string) => TASKS[id]?.[0] ?? capital(spaced(id))

/** agy writes this effort "XHigh". */
export const effortName = (id: string) => (id === "xhigh" ? "XHigh" : capital(id))

/** "gemini-4-hydrogen-high" reads "Gemini 4 Hydrogen High"; OpenCode ids stay as its catalog spells them. */
export function modelName(agent: string, model: string): string {
  if (model === "*") return providerName(agent)
  if (model === "@free") return "Free models"
  if (model === "@go") return "Go models"
  const id = model.slice(model.lastIndexOf("/") + 1)
  if (model === "auto" || model === "default") return `${providerName(agent)} ${model}`
  if (agent === "opencode") return id
  if (agent === "claude") return `Claude ${capital(model)}`
  return id.split("-").map(effortName).join(" ").replaceAll(/(\d) (?=\d)/g, "$1.")
}

const REASONS: Record<string, string> = {
  held: "You turned it off",
  cli_off: "You turned it off",
  cli_not_found: "Command not found",
  cached_unavailable: "Did not answer its last check",
  breaker_open: "Resting after failures",
  pool_empty: "No model picked",
  model_blocked: "Not picked",
  missing_capabilities: "Cannot drive a browser",
}
const isGone = (row: AgentRow | undefined) => row?.status === "unavailable" && /not listed/i.test(row.reason ?? "")

/** Why a step is skipped, in plain words. */
export function reasonText(reason: string, row?: AgentRow): string {
  if (isGone(row)) return "No longer offered"
  if (reason === "cached_unavailable" && row?.reason) return capital(row.reason)
  if (reason.includes("quota") || reason.includes("exhausted")) return "Out of quota"
  return REASONS[reason.split(":")[0]] ?? capital(spaced(reason))
}

// ---------- routing ----------

export type Step = { key: string; title: string; state: "now" | "next" | "skipped"; note: string; keys: string[] }
export type Task = {
  id: string
  name: string
  why: string
  steps: Step[]
  /** ok: its first choice takes it. weak: a later choice, or one reviewer of two. dead: nobody. */
  state: "ok" | "weak" | "dead"
  note: string
  takers: string[]
  next: string[]
}
export type Model = {
  key: string
  agent: string
  model: string
  name: string
  /** Empty when it can take work. */
  problem: string
  off: boolean
  gone: boolean
  removed: boolean
  /** Runs inside the user's own Claude Code session: nothing to switch or check. */
  own: boolean
  pool: "free" | "go" | null
  row: AgentRow | undefined
  limitS: number | null
  breaker: BreakerStateT | null
  tasks: string[]
}
export type Group = { agent: string; name: string; note: string; /** The whole CLI is turned off: it gets no work and its models are not listed. */ off: boolean; /** null: the hub looked and did not find it. */ bin: string | null | undefined; models: Model[] }
export type Board = { tasks: Task[]; groups: Group[] }

const and = (names: string[]) => names.join(" and ")

function toTask(raw: RoutesResponseT["tasks"][number], rows: Map<string, AgentRow>): Task {
  const name = (s: { agent: string; model: string }) => modelName(s.agent, s.model)
  const why = (s: { agent: string; model: string }, reason: string | null | undefined) => reasonText(reason ?? "", rows.get(pairKey(s.agent, s.model)))
  const steps = raw.steps.map((s: RouteStepT): Step => {
    const pair = s.parallel
    const joined = pair && !pair.reason && s.state !== "skipped"
    const missing = s.state === "now" && pair?.reason ? `, ${name(pair)} is missing` : ""
    return {
      key: pairKey(s.agent, s.model),
      title: and([name(s), ...(pair && (joined || s.state === "skipped") ? [name(pair)] : [])]),
      state: s.state,
      note: s.state === "now" ? `Takes it now${missing}` : s.state === "next" ? "Next if that fails" : `${name(s)}: ${why(s, s.reason).toLowerCase()}`,
      keys: [pairKey(s.agent, s.model), ...(pair && joined ? [pairKey(pair.agent, pair.model)] : [])],
    }
  })
  for (const [i, s] of raw.steps.entries()) if (s.state === "skipped" && !s.parallel) steps[i].note = why(s, s.reason)

  const at = steps.findIndex((s) => s.state === "now")
  const now = steps[at]
  const alone = now && raw.steps[at].parallel?.reason
  return {
    id: raw.taskType,
    name: taskName(raw.taskType),
    why: TASKS[raw.taskType]?.[1] ?? capital(raw.why),
    steps,
    state: !now ? "dead" : at > 0 || alone ? "weak" : "ok",
    note: !now ? "No model can take it" : alone ? `${now.title} only, one reviewer of two` : at > 0 ? `${now.title}, choice ${at + 1}` : now.title,
    takers: now?.keys ?? [],
    next: steps.filter((s) => s.state === "next").flatMap((s) => s.keys),
  }
}

const overridesOf = (config: ConfigResponseT | undefined) =>
  (config?.overrides && !Array.isArray(config.overrides) ? config.overrides : {}) as Record<string, OverrideT>

const GROUP_ORDER = ["agy", "opencode", "copilot", "codex", "claude", "gentle-shell"]

export function buildBoard(input: { routes: RoutesResponseT; agents: AgentRow[]; config?: ConfigResponseT }): Board {
  const { routes, agents, config } = input
  const rows = new Map(agents.map((a) => [pairKey(a.agent, a.model), a]))
  const tasks = routes.tasks.map((t) => toTask(t, rows))
  const overrides = overridesOf(config)
  const removed = new Map(routes.removed.map((r) => [pairKey(r.agent, r.model), r.tasks]))

  const pairs = new Map<string, { agent: string; model: string; reason: string | null | undefined }>()
  const add = (p: { agent: string; model: string }, reason: string | null | undefined) => {
    const key = pairKey(p.agent, p.model)
    if (!pairs.has(key)) pairs.set(key, { agent: p.agent, model: p.model, reason })
  }
  for (const step of routes.tasks.flatMap((t) => t.steps)) {
    add(step, step.state === "skipped" ? step.reason : null)
    if (step.parallel) add(step.parallel, step.parallel.reason)
  }
  // OpenCode's own models are picked one by one further down the page: here they are their two pools.
  for (const a of agents) if (a.agent !== "opencode") add(a, a.status === "unavailable" ? "cached_unavailable" : null)
  for (const r of routes.removed) add(r, null)

  const models = [...pairs].map(([key, p]): Model => {
    const row = rows.get(key)
    const breaker = config?.breakerState.find((b) => b.agent === p.agent && b.model === p.model) ?? null
    const off = overrides[key]?.hold === true
    const isRemoved = removed.has(key)
    // A browser is what one task asks for, not something wrong with the model.
    const reason = off ? "held" : p.reason?.startsWith("missing_capabilities") ? null : p.reason
    return {
      key,
      agent: p.agent,
      model: p.model,
      name: modelName(p.agent, p.model),
      problem: isRemoved ? "Removed from its tasks" : reason ? reasonText(reason, reason === "held" ? undefined : row) : breaker?.open ? REASONS.breaker_open : "",
      off,
      gone: isGone(row),
      removed: isRemoved,
      own: p.agent === "claude",
      pool: p.model === "@free" ? "free" : p.model === "@go" ? "go" : null,
      row,
      limitS: config?.timeouts[p.agent]?.[p.model] ?? null,
      breaker,
      tasks: isRemoved
        ? (removed.get(key) as string[]).map(taskName)
        : routes.tasks.filter((t) => t.steps.some((s) => key === pairKey(s.agent, s.model) || (s.parallel && key === pairKey(s.parallel.agent, s.parallel.model)))).map((t) => taskName(t.taskType)),
    }
  })

  const rank = (id: string) => (GROUP_ORDER.includes(id) ? GROUP_ORDER.indexOf(id) : GROUP_ORDER.length)
  // Every CLI has its row, even with no model to list: that is where it is turned off and on.
  const clis = config ? GROUP_ORDER.filter((agent) => agent !== "claude") : []
  const groups = [...new Set([...models.map((m) => m.agent), ...clis])]
    .sort((a, b) => rank(a) - rank(b))
    .map((agent): Group => {
      const found = config?.discovery[agent]
      const version = found?.version?.match(/\d+(\.\d+)+/)?.[0]
      const isOff = agent !== "claude" && cliOff(config, agent)
      const own = isOff ? [] : models.filter((m) => m.agent === agent)
      const unused = own.every((m) => m.tasks.length === 0)
      return {
        agent,
        name: agent === "claude" ? "Claude Code" : providerName(agent),
        off: isOff,
        note: isOff ? "Off, gets no work" : agent === "claude" ? "Runs in your session" : !own.length ? (found && !found.binPath ? "Command not found" : "No models") : unused ? "Only when you ask for it" : version ? `Version ${version}` : "",
        bin: found?.binPath,
        models: own.sort((a, b) => Number(a.gone || a.removed) - Number(b.gone || b.removed)),
      }
    })
  return { tasks, groups }
}

/** The task to look at after `key` stopped taking work: one left with nobody, else one that had to move. */
export const hitBy = (tasks: Task[], key: string) => {
  const mine = tasks.filter((t) => t.steps.some((s) => s.keys.includes(key) || s.key === key))
  return (mine.find((t) => t.state === "dead") ?? mine.find((t) => t.state === "weak"))?.id ?? null
}

/** Moves `id` one place among the picked models, keeping every other model where it is. */
export function moved(all: string[], picked: string[], id: string, by: -1 | 1): string[] {
  const other = picked[picked.indexOf(id) + by]
  if (!other) return all
  return all.map((m) => (m === id ? other : m === other ? id : m))
}

// ---------- accounts ----------

export type Tank = Account & { bar: QuotaBar }
export const tanksOf = (snapshot: AgysSnapshotResponseT | undefined, now: number): Tank[] =>
  accountsOf(snapshot, now).map((a) => ({ ...a, bar: mainBar(a) }))

// ---------- preferences ----------

/** Minutes of the longest silence of each job that has a reading. */
export const silences = (jobs: Job[]): number[] =>
  jobs.flatMap((j) => (typeof j.longestQuietMs === "number" ? [j.longestQuietMs / 60_000] : [])).sort((a, b) => a - b)

// ---------- approvals ----------

export function proposalTitle(p: ProposalT): string {
  const task = taskName(p.taskType).toLowerCase()
  if (p.kind === "add_candidate" && p.addCandidate) return `Let ${modelName(p.addCandidate.agent, p.addCandidate.model)} help with ${task}`
  const [from, to] = [p.fromOrder[0], p.toOrder[0]]
  if (to && (from?.agent !== to.agent || from?.model !== to.model)) return `Try ${modelName(to.agent, to.model)} first for ${task}`
  return `Change who comes next for ${task}`
}

// ---------- the sentence at the top ----------

export type Orb = { id: string; title: string; frac: number; stuck: boolean }
export type Scene = Verdict & { orbs: Orb[] }
const WAIT: Scene = { tone: "idle", title: "Connecting", sub: "Reading your setup.", glyph: "", orbs: [] }

export function routingScene(board: Board | null): Scene {
  if (!board) return WAIT
  const { tasks, groups } = board
  const dead = tasks.filter((t) => t.state === "dead")
  const weak = tasks.filter((t) => t.state === "weak")
  const ok = tasks.length - dead.length - weak.length
  return {
    tone: dead.length ? "bad" : "run",
    title: dead.length > 1 ? `${dead.length} tasks have no model` : dead.length ? `${dead[0].name} has no model` : weak.length ? `${ok} of ${tasks.length} tasks have their first choice` : "Every task has its first choice",
    sub: dead.length ? "Claude Code has to do this work itself until a model can take it." : weak.length ? `${weak[0].name}: ${weak[0].note}.` : "Nothing to fix here.",
    glyph: dead.length ? "!" : `${ok}/${tasks.length}`,
    orbs: groups.flatMap((g) => {
      const n = tasks.filter((t) => t.takers.some((k) => k.startsWith(`${g.agent}:`))).length
      return n ? [{ id: g.agent, title: `${g.name} takes ${plural(n, "task")}`, frac: n / tasks.length, stuck: false }] : []
    }),
  }
}

export function accountsScene(snapshot: AgysSnapshotResponseT | undefined, tanks: Tank[], off = false): Scene {
  if (!snapshot) return WAIT
  if (off) return { ...WAIT, title: "Antigravity is turned off", sub: "Its accounts get no work. Turn it on in Routing." }
  if (!tanks.length) return { ...WAIT, title: "No accounts to show", sub: snapshot.reason ?? "Antigravity reported no account with quota." }
  const average = Math.round(tanks.reduce((sum, t) => sum + t.bar.left, 0) / tanks.length)
  const low = tanks.reduce((a, b) => (b.bar.left < a.bar.left ? b : a))
  const next = tanks.find((t) => t.selected)
  return {
    tone: "run",
    title: snapshot.mode === "off" || !next ? "Accounts are not switched" : `Next job goes to ${next.name}`,
    sub: `${average}% left on average across ${plural(tanks.length, "Antigravity account")}. The lowest is ${low.name}, ${percent(low.bar.left)}%.`,
    glyph: `${average}%`,
    orbs: tanks.map((t) => ({ id: t.name, title: `${t.name}, ${percent(t.bar.left)}% left`, frac: t.bar.left / 100, stuck: false })),
  }
}

export const approvalsScene = (waiting: number): Scene => ({
  tone: "run",
  title: waiting ? `${plural(waiting, "decision")} for you` : "Nothing to decide",
  sub: waiting ? "The hub changes nothing until you answer." : "The hub asks here when it learns something.",
  glyph: waiting ? String(waiting) : "",
  orbs: [],
})

export const PREFERENCES_SCENE: Scene = { tone: "run", title: "Tell me when it matters", sub: "Drag a limit and see what it would have caught.", glyph: "", orbs: [] }
