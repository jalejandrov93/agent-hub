import { describe, expect, it } from "vitest"
import { axisFor, buildProviders, clock, doneJobs, heldPatches, liveJobs, span, usualMs, verdict } from "./hub"
import type { AgentRow, AgysSnapshotResponseT, ConfigResponseT, Job, MetricsRowT } from "./types"

const NOW = Date.parse("2026-12-22T12:00:00Z")
const MIN = 60_000
const ago = (min: number) => new Date(NOW - min * MIN).toISOString()
const job = (x: Partial<Job>) =>
  ({ jobId: "j", agent: "agy", model: "m", title: "Job", cwd: "/w/shop", mode: "write", status: "running", timeoutS: 1800, createdAt: ago(12), updatedAt: ago(12), ...x }) as Job
const agent = (agent: string, status = "ready", reason: string | null = null) => ({ agent, model: `${agent}-m`, status, reason }) as AgentRow
const live = (jobs: Job[]) => liveJobs(jobs, [], NOW, 10 * MIN)
const row = (x: Partial<MetricsRowT>) => ({ agent: "agy", model: "m", mode: "write", taskType: null, samples: 9, succeeded: 9, p50Ms: 5 * MIN, ...x }) as MetricsRowT

describe("running jobs", () => {
  it("calls a job stuck only when output it once wrote has stopped", () => {
    const [quiet, silentStart, busy, waiting] = [
      job({ jobId: "quiet", lastActivityAt: ago(11) }),
      job({ jobId: "never-wrote", lastActivityAt: null }),
      job({ jobId: "busy", lastActivityAt: ago(1) }),
      job({ jobId: "queued", status: "queued", createdAt: ago(60), lastActivityAt: null }),
    ]
    const list = live([busy, waiting, silentStart, quiet])
    expect(list.map((j) => [j.id, j.quietFor !== null])).toEqual([["quiet", true], ["busy", false], ["never-wrote", false], ["queued", false]])
  })

  it("measures silence against when the data was read, not a clock that ran on while the tab slept", () => {
    const jobs = [job({ lastActivityAt: ago(30) })]
    expect(liveJobs(jobs, [], NOW, 10 * MIN, NOW - 29 * MIN)[0].quietFor).toBeNull()
  })

  it("takes the usual time from the same kind of job, and only with enough samples", () => {
    const j = job({ taskType: "research" as Job["taskType"] })
    expect(usualMs(j, [row({ taskType: "research" as never, succeeded: 2 })])).toBeNull()
    expect(usualMs(j, [row({}), row({ taskType: "research" as never, p50Ms: 9 * MIN })])).toBe(9 * MIN)
    expect(usualMs(j, [row({ taskType: "research" as never, mode: "read" })])).toBeNull()
  })

  it("fits the axis to the longest limit", () => {
    expect(axisFor(live([job({ timeoutS: 1800 })])).ticks.map((t) => t / MIN)).toEqual([0, 10, 20, 30])
    expect(axisFor(live([job({ timeoutS: 3600 })])).max).toBe(60 * MIN)
  })
})

describe("providers", () => {
  const config = (resolvedBins: Record<string, string | null>) => ({ process: { resolvedBins } }) as unknown as ConfigResponseT
  const windows = (used: number) => ({ windows: [
    { id: "primary", label: "Primary", usedPercent: used, usageKnown: true, resetsAt: "2026-12-28T12:00:00Z", windowMinutes: 10_080 },
    { id: "weekly", label: "Gemini weekly", usedPercent: used, usageKnown: true, resetsAt: "2026-12-28T12:00:00Z", windowMinutes: 10_080 },
  ] })

  it("reports ready, out of quota, down, missing command and empty catalog apart", () => {
    const list = buildProviders({
      agents: [agent("copilot"), agent("codex", "unavailable", "not signed in"), agent("gentle-shell"), agent("agy")],
      quota: [{ agent: "copilot", model: "auto", quota: windows(100) }],
      config: config({ opencode: "/bin/opencode", agy: null }),
      now: NOW,
    })
    expect(list.map((p) => [p.name, p.status, p.reason])).toEqual([
      ["Antigravity", "down", "Command not found"],
      ["OpenCode", "empty", null],
      ["Copilot", "out", null],
      ["Codex", "down", "not signed in"],
      ["Gentle Shell", "ready", null],
    ])
    expect(list[2].bars).toHaveLength(1) // the same window reported twice
    expect(list[2].bars[0]).toMatchObject({ label: "Weekly", left: 0 })
  })

  it("stays ready while one model works", () => {
    expect(buildProviders({ agents: [agent("agy", "unavailable", "gone"), agent("agy")], quota: [], now: NOW })[0].status).toBe("ready")
  })

  it("leaves out a CLI the user turned off, so it is neither down nor out of quota", () => {
    const off = { ...config({ codex: null }), overrides: { "codex:*": { hold: true }, "copilot:auto": { hold: true } } } as never
    const list = buildProviders({ agents: [agent("codex", "unavailable", "not signed in"), agent("copilot")], quota: [{ agent: "codex", model: "default", quota: windows(100) }], config: off, now: NOW })
    expect(list.map((p) => p.id)).toEqual(["copilot"])
    expect(verdict([], list).tone).toBe("idle")
  })

  const accounts = (mode: "auto" | "profile", pinned: string | null = null) => {
    const p = (name: string, used: number, resetTime = "2026-12-28T12:00:00Z") => ({ name, quota: { buckets: [
      { id: "gemini-weekly", label: "Weekly", window: "weekly", usedPercent: used, resetTime },
      { id: "3p-weekly", label: "Weekly", window: "weekly", usedPercent: 99, resetTime },
    ] } })
    return { available: true, mode, pinnedProfile: pinned, selected: { name: "a" }, profiles: [{ name: "Profiles:", quota: { buckets: [] } }, p("a", 100), p("b", 30), p("c", 100, ago(1))] } as unknown as AgysSnapshotResponseT
  }

  it("shows one bar per account, and is out only when every usable account is", () => {
    const auto = buildProviders({ agents: [agent("agy")], quota: [], accounts: accounts("auto"), now: NOW })[0]
    expect(auto.bars.map((b) => [b.label, b.left, b.selected])).toEqual([["a", 0, true], ["b", 70, false], ["c", 100, false]])
    expect(auto.status).toBe("ready")
    const pinned = buildProviders({ agents: [agent("agy")], quota: [], accounts: accounts("profile", "a"), now: NOW })[0]
    expect(pinned.status).toBe("out")
  })
})

describe("finished jobs", () => {
  it("never shows a failed check or an empty write as a plain success", () => {
    const at = { createdAt: ago(20), updatedAt: ago(10), finishedAt: ago(10) }
    const list = doneJobs([
      job({ ...at, jobId: "ok", status: "succeeded", mode: "read" }),
      job({ ...at, jobId: "checks", status: "succeeded", verification: { ok: false, outcome: "failed", checks: [] } as never }),
      job({ ...at, jobId: "empty", status: "succeeded", scratchWrite: { applied: false, appliedPaths: [] } } as never),
      job({ ...at, jobId: "limit", status: "failed", errorKind: "timeout", timeoutS: 1200 }),
      job({ jobId: "old", status: "failed", createdAt: ago(3000), updatedAt: ago(2990) }),
      job({ jobId: "live" }),
    ], NOW)
    expect(list.map((d) => [d.id, d.tone, d.note])).toEqual([
      ["ok", "ok", "shop"],
      ["checks", "bad", "Checks failed"],
      ["empty", "warn", "No changes applied"],
      ["limit", "bad", "Hit its 20 min limit"],
    ])
  })

  it("lists patches that were never applied, whatever their age", () => {
    const held = (jobId: string, applied: boolean) => job({ jobId, status: "failed", updatedAt: ago(9000), scratchWrite: { applied, patchPath: "/p" } } as never)
    expect(heldPatches([held("kept", false), held("applied", true), job({ jobId: "plain", status: "failed" })]).map((h) => h.id)).toEqual(["kept"])
  })
})

describe("verdict", () => {
  const ready = buildProviders({ agents: [agent("copilot")], quota: [], now: NOW })
  it("counts, warns and rests", () => {
    expect(verdict(live([job({ lastActivityAt: ago(1) })]), ready)).toMatchObject({ tone: "run", title: "1 running, nothing stuck", glyph: "1", sub: "Longest is “Job”, 12 of 30 min. All 1 providers ready." })
    expect(verdict(live([job({ lastActivityAt: ago(11) })]), ready)).toMatchObject({ tone: "bad", title: "1 job stuck", glyph: "!" })
    expect(verdict([], ready)).toMatchObject({ tone: "idle", title: "Nothing running", glyph: "" })
  })
})

it("formats time", () => {
  expect([span(293 * MIN), span(131 * 60 * MIN), span(30 * 1440 * MIN), clock(727_000), clock(3_727_000)]).toEqual(["4 h 53 min", "5 d 11 h", "30 d", "12:07", "1:02:07"])
})
