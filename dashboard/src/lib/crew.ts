/**
 * What the crew in the band is doing, from the same facts the page shows in
 * words. No drawing and no clock of its own, so every rule is testable.
 */
import type { DoneJob, LiveJob, Provider } from "./hub"

export type Friend = "bisel" | "cuna" | "pixel" | "muesca" | "alero"
export type Kind = "key" | Friend

const FRIENDS = new Map<string, Friend>([
  ["agy", "bisel"],
  ["opencode", "cuna"],
  ["copilot", "pixel"],
  ["codex", "muesca"],
  ["gentle-shell", "alero"],
])
export const CREW_AGENTS = [...FRIENDS.keys()]
/** The character of an agent, or null when it has none. */
export const friendOf = (agent: string): Friend | null => FRIENDS.get(agent) ?? null

/** `scared` hides at the edges; `spent` has no quota left and cannot even run; `away` went home: its CLI is off. */
export type Rest = "work" | "slow" | "free" | "scared" | "spent" | "away"
export type Part = { rest: Rest; tired: number }

/** How tired it is at the low mark: from there on it sweats and stops to breathe. */
export const LOW_TIRED = 0.6

/** 0 is fresh, 1 has nothing left. Grows all the way down, so it can be seen coming. */
export function tiredness(left: number | null, low: number): number {
  if (left === null) return 0
  if (left <= 0) return 1
  if (left <= low) return LOW_TIRED + (1 - LOW_TIRED) * (1 - left / low)
  const start = low + (100 - low) * 0.4
  return Math.max(0, (LOW_TIRED * (start - left)) / (start - low))
}

export function crewParts({ live, providers, off = [], lost, low }: { live: LiveJob[]; providers: Provider[]; off?: string[]; lost: boolean; low: number }): Record<Kind, Part> {
  const working = live.filter((j) => !j.queued)
  // Being out of quota is not a failure: only its own agent stops.
  const scared = lost || working.some((j) => j.quietFor !== null) || providers.some((p) => p.status === "down")
  const doing = (jobs: LiveJob[]): Rest => (scared ? "scared" : !jobs.length ? "free" : jobs.every((j) => j.slow) ? "slow" : "work")

  const parts = { key: { rest: scared ? "scared" : working.length ? "work" : "free", tired: 0 } } as Record<Kind, Part>
  for (const [agent, kind] of FRIENDS) {
    const own = working.filter((j) => j.job.agent === agent)
    // A job that was already running is still worth showing.
    if (off.includes(agent) && !own.length) {
      parts[kind] = { rest: "away", tired: 0 }
      continue
    }
    const provider = providers.find((p) => p.id === agent)
    const tired = provider?.status === "out" ? 1 : tiredness(provider?.left ?? null, low)
    parts[kind] = { rest: tired >= 1 ? "spent" : doing(own), tired }
  }
  return parts
}

export type News = { started: Friend[]; wrote: Friend[]; finished: Friend[]; failed: number }

/** What changed between two looks at the jobs. The first look is not news. */
export function crewNews(before: LiveJob[] | null, live: LiveJob[], done: DoneJob[]): News {
  const news: News = { started: [], wrote: [], finished: [], failed: 0 }
  if (!before) return news
  const add = (list: Friend[], agent: string) => {
    const kind = friendOf(agent)
    if (kind) list.push(kind)
  }
  const old = new Map(before.map((j) => [j.id, j]))
  for (const j of live) {
    const was = old.get(j.id)
    if (j.queued) continue
    if (!was || was.queued) add(news.started, j.job.agent)
    else if (was.lastOutput !== j.lastOutput) add(news.wrote, j.job.agent)
  }
  for (const d of done) {
    if (!old.has(d.id)) continue
    if (d.tone === "bad") news.failed++
    else if (d.tone !== "stop") add(news.finished, d.job.agent)
  }
  return news
}

const HOUR = 3_600_000
/** Rows of full-width pieces that fit in the wall's height. */
const ROWS = 3.5

/** Finished jobs by hour, the last hour at the end. `across` is how many pieces share a row so the busiest hour fits. */
export function wallOf(done: DoneJob[], now: number): { hours: DoneJob[][]; across: number } {
  const hours: DoneJob[][] = Array.from({ length: 24 }, () => [])
  for (const d of [...done].sort((a, b) => a.end - b.end)) {
    hours[23 - Math.min(23, Math.max(0, Math.floor((now - d.end) / HOUR)))].push(d)
  }
  const most = Math.max(...hours.map((h) => h.length))
  let across = 1
  while (Math.floor(ROWS * across) * across < most) across++
  return { hours, across }
}
