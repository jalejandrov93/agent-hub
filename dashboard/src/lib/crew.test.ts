import { describe, expect, it } from "vitest"
import { crewNews, crewParts, friendOf, tiredness, wallOf } from "./crew"
import { buildProviders, doneJobs, liveJobs, type Provider } from "./hub"
import type { AgentRow, Job } from "./types"

const NOW = Date.parse("2026-12-22T12:00:00Z")
const MIN = 60_000
const ago = (min: number) => new Date(NOW - min * MIN).toISOString()
const job = (x: Partial<Job>) =>
  ({ jobId: "j", agent: "agy", model: "m", title: "Job", cwd: "/w/shop", mode: "read", status: "running", timeoutS: 1800, createdAt: ago(12), updatedAt: ago(12), lastActivityAt: ago(0), ...x }) as Job
const live = (...jobs: Job[]) => liveJobs(jobs, [], NOW, 10 * MIN)
const done = (...jobs: Job[]) => doneJobs(jobs, NOW)
const provider = (id: string, x: Partial<Provider> = {}): Provider => ({ id, name: id, status: "ready", reason: null, bars: [], accounts: [], models: [], left: null, ...x })
const parts = (x: Partial<Parameters<typeof crewParts>[0]>) => crewParts({ live: [], providers: [], lost: false, low: 20, ...x })

describe("what each character does", () => {
  it("works for its own agent only, and Key works while anybody does", () => {
    const p = parts({ live: live(job({ agent: "codex" })) })
    expect([p.muesca.rest, p.key.rest, p.bisel.rest]).toEqual(["work", "work", "free"])
    expect(parts({ live: live(job({ status: "queued", lastActivityAt: null })) }).bisel.rest).toBe("free")
  })

  it("goes home when its CLI is turned off, once its last job is done", () => {
    expect(parts({ off: ["codex"] }).muesca).toEqual({ rest: "away", tired: 0 })
    expect(parts({ off: ["codex"], lost: true }).muesca.rest).toBe("away")
    expect(parts({ off: ["codex"], live: live(job({ agent: "codex" })) }).muesca.rest).toBe("work")
    expect(parts({ off: ["codex"] }).bisel.rest).toBe("free")
  })

  it("slows down halfway to the quiet limit, unless another job of that agent is writing", () => {
    const slow = job({ jobId: "a", lastActivityAt: ago(6) })
    expect(parts({ live: live(slow) }).bisel.rest).toBe("slow")
    expect(parts({ live: live(slow, job({ jobId: "b" })) }).bisel.rest).toBe("work")
    expect(parts({ live: live(job({ lastActivityAt: null })) }).bisel.rest).toBe("work")
  })

  it("scares everybody when a job is stuck, a provider is down or the hub does not answer", () => {
    for (const x of [{ live: live(job({ lastActivityAt: ago(11) })) }, { providers: [provider("codex", { status: "down" })] }, { lost: true }]) {
      expect(Object.values(parts(x)).map((p) => p.rest)).toEqual(Array(6).fill("scared"))
    }
  })

  it("leaves only the agent without quota collapsed, and nobody scared", () => {
    const providers = buildProviders({
      agents: [{ agent: "copilot", model: "auto", status: "ready" } as AgentRow],
      quota: [{ agent: "copilot", model: "auto", quota: { windows: [{ id: "w", label: "Primary", usedPercent: 100, usageKnown: true, resetsAt: ago(-300), windowMinutes: 10_080 }] } }] as never,
      now: NOW,
    })
    const p = parts({ providers, live: live(job({})) })
    expect([p.pixel, p.bisel.rest]).toEqual([{ rest: "spent", tired: 1 }, "work"])
    // Too tired to run even when something else breaks.
    expect(parts({ providers, lost: true }).pixel.rest).toBe("spent")
  })
})

describe("tiredness", () => {
  it("grows step by step, shows clearly at the low mark and is complete at zero", () => {
    const steps = [100, 52, 40, 30, 20, 10, 0].map((left) => tiredness(left, 20))
    expect(steps[0]).toBe(0)
    expect(steps[1]).toBe(0)
    expect(steps[4]).toBeCloseTo(0.6)
    expect(steps[6]).toBe(1)
    for (let i = 2; i < steps.length; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1])
  })

  it("follows the limit chosen in Preferences, and never tires an agent without a reading", () => {
    expect(tiredness(50, 80)).toBeGreaterThan(0.6)
    expect(tiredness(0, 0)).toBe(1)
    expect(tiredness(null, 20)).toBe(0)
    expect(parts({ providers: [provider("codex", { left: 20 })] })).toMatchObject({ muesca: { tired: 0.6 }, bisel: { tired: 0 }, key: { tired: 0 } })
  })
})

describe("news", () => {
  it("says nothing on the first look, then who started, wrote, finished and failed", () => {
    const before = live(job({ jobId: "a", lastActivityAt: ago(2) }), job({ jobId: "b", agent: "codex" }), job({ jobId: "c", agent: "opencode" }), job({ jobId: "d", agent: "copilot" }))
    expect(crewNews(null, before, [])).toEqual({ started: [], wrote: [], finished: [], failed: 0 })
    const after = live(job({ jobId: "a", lastActivityAt: ago(1) }), job({ jobId: "e", agent: "gentle-shell" }))
    const ended = done(job({ jobId: "b", agent: "codex", status: "succeeded" }), job({ jobId: "c", agent: "opencode", status: "failed" }), job({ jobId: "d", agent: "copilot", status: "canceled" }))
    expect(crewNews(before, after, ended)).toEqual({ started: ["alero"], wrote: ["bisel"], finished: ["muesca"], failed: 1 })
  })

  it("throws a queued job when it starts, not when it arrives", () => {
    const queued = live(job({ status: "queued", lastActivityAt: null }))
    expect(crewNews([], queued, []).started).toEqual([])
    expect(crewNews(queued, live(job({})), []).started).toEqual(["bisel"])
  })

  it("has no character for agents it does not know", () => {
    expect([friendOf("agy"), friendOf("jules"), friendOf("toString")]).toEqual(["bisel", null, null])
    expect(crewNews([], live(job({ agent: "jules" as Job["agent"] })), []).started).toEqual([])
  })
})

describe("the 24-hour wall", () => {
  it("puts each finished job in its hour, oldest at the bottom, and sizes the pieces for the busiest hour", () => {
    const at = (id: string, min: number, status = "succeeded") => job({ jobId: id, status: status as Job["status"], finishedAt: ago(min) })
    const wall = wallOf(done(at("new", 5), at("old", 50, "failed"), at("early", 23 * 60 + 30)), NOW)
    expect(wall.hours).toHaveLength(24)
    expect(wall.hours[23].map((d) => d.id)).toEqual(["old", "new"])
    expect(wall.hours[0].map((d) => d.id)).toEqual(["early"])
    expect(wall.across).toBe(1)
    const busy = wallOf(done(...Array.from({ length: 11 }, (_, i) => at(`n${i}`, i))), NOW)
    expect(busy.across).toBe(2)
  })

  it("keeps a job that ended after the last clock tick", () => {
    expect(wallOf(done(job({ status: "succeeded", finishedAt: ago(-0.5) })), NOW).hours[23]).toHaveLength(1)
  })
})
