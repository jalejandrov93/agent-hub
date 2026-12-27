import { describe, expect, it } from "vitest"
import { accountsScene, approvalsScene, buildBoard, hitBy, modelName, moved, proposalTitle, reasonText, routingScene, silences, tanksOf } from "./setup"
import type { AgentRow, AgysSnapshotResponseT, ConfigResponseT, Job, ProposalT, RouteStepT, RoutesResponseT } from "./types"

const agent = (agent: string, model: string, x: object = {}) => ({ agent, model, status: "ready", reason: null, ...x }) as AgentRow
const gone = { status: "unavailable", reason: "model not listed by agy" }
const config = (x: object = {}) =>
  ({ discovery: { agy: { version: "agy 1.6.2", binPath: "/bin/agy" } }, timeouts: { agy: { low: 300 } }, breakerState: [], overrides: {}, ...x }) as unknown as ConfigResponseT
const step = (agent: string, model: string, state: RouteStepT["state"], x: object = {}) => ({ agent, model, state, reason: null, ...x }) as RouteStepT
const routes = (tasks: Record<string, RouteStepT[]>, removed: RoutesResponseT["removed"] = []) =>
  ({ tasks: Object.entries(tasks).map(([taskType, steps]) => ({ taskType, why: "w", steps })), removed }) as RoutesResponseT
const board = (tasks: Record<string, RouteStepT[]>, agents: AgentRow[] = [], x: object = {}, removed: RoutesResponseT["removed"] = []) =>
  buildBoard({ routes: routes(tasks, removed), agents, config: config(x) })

describe("names", () => {
  it("reads model ids as words and leaves OpenCode's spelling alone", () => {
    expect(modelName("agy", "claude-opus-4-6-thinking")).toBe("Claude Opus 4.6 Thinking")
    expect(modelName("agy", "gemini-4-hydrogen-high")).toBe("Gemini 4 Hydrogen High")
    expect(modelName("agy", "gemini-helium-xhigh")).toBe("Gemini Helium XHigh")
    expect(modelName("claude", "haiku")).toBe("Claude Haiku")
    expect(modelName("copilot", "auto")).toBe("Copilot auto")
    expect(modelName("opencode", "opencode-go/kimi-k3.2-flash")).toBe("kimi-k3.2-flash")
  })
  it("explains a skipped step, whatever the hub calls it", () => {
    expect(reasonText("cached_unavailable", agent("agy", "x", gone))).toBe("No longer offered")
    expect(reasonText("cached_unavailable", agent("codex", "x", { status: "unavailable", reason: "not signed in" }))).toBe("Not signed in")
    expect(reasonText("breaker_open:billing")).toBe("Resting after failures")
    expect(reasonText("something_new")).toBe("Something new")
  })
})

describe("routing", () => {
  it("tells first choice, later choice, one reviewer of two and nobody apart", () => {
    const { tasks } = board({
      recon: [step("agy", "low", "now"), step("claude", "haiku", "next")],
      triage: [step("agy", "low", "skipped", { reason: "held" }), step("copilot", "auto", "now")],
      "adversarial-review": [step("agy", "low", "now", { parallel: { agent: "copilot", model: "auto", reason: "held" } })],
      "ui-test": [step("agy", "low", "skipped", { reason: "held" })],
    })
    expect(tasks.map((t) => [t.state, t.note])).toEqual([
      ["ok", "Low"],
      ["weak", "Copilot auto, choice 2"],
      ["weak", "Low only, one reviewer of two"],
      ["dead", "No model can take it"],
    ])
    expect(tasks[0].next).toEqual(["claude:haiku"])
    expect(tasks[1].steps[0].note).toBe("You turned it off")
  })
  it("counts a parallel reviewer as taking the task", () => {
    const [t] = board({ "adversarial-review": [step("agy", "low", "now", { parallel: { agent: "copilot", model: "auto", reason: null } })] }).tasks
    expect([t.state, t.note, t.takers]).toEqual(["ok", "Low and Copilot auto", ["agy:low", "copilot:auto"]])
  })
  it("lists each model once with what is wrong with it, gone ones last, OpenCode as its pools", () => {
    const { groups } = board(
      { recon: [step("agy", "old", "skipped", { reason: "cached_unavailable" }), step("agy", "low", "now"), step("opencode", "@free", "next", { models: ["a"] })] },
      [agent("agy", "old", gone), agent("agy", "low"), agent("opencode", "opencode/a"), agent("gentle-shell", "anthropic/claude-haiku-4-5")]
    )
    expect(groups.map((g) => [g.name, g.note, g.models.map((m) => `${m.name}|${m.problem}`)])).toEqual([
      ["Antigravity", "Version 1.6.2", ["Low|", "Old|No longer offered"]],
      ["OpenCode", "", ["Free models|"]],
      ["Copilot", "No models", []],
      ["Codex", "No models", []],
      ["Gentle Shell", "Only when you ask for it", ["Claude Haiku 4.5|"]],
    ])
    expect(groups[0].models[0].limitS).toBe(300)
  })
  it("keeps a removed model in the list, with the tasks it had, so it can be put back", () => {
    const { groups } = board({ recon: [step("agy", "low", "now")] }, [], {}, [{ agent: "agy", model: "old", tasks: ["ui-test"] }])
    expect(groups[0].models[1]).toMatchObject({ removed: true, problem: "Removed from its tasks", tasks: ["UI test"] })
  })
  it("does not blame a model for what one task needs", () => {
    const { groups } = board({ "ui-test": [step("agy", "low", "skipped", { reason: "missing_capabilities:browser" })] })
    expect(groups[0].models[0].problem).toBe("")
  })
  it("points at the task left with nobody", () => {
    const { tasks } = board({ triage: [step("agy", "low", "skipped", { reason: "held" }), step("copilot", "auto", "now")], "ui-test": [step("agy", "low", "skipped", { reason: "held" })] })
    expect(hitBy(tasks, "agy:low")).toBe("ui-test")
    expect(hitBy(tasks, "codex:default")).toBeNull()
  })
  it("says it in the headline", () => {
    const fine = board({ recon: [step("agy", "low", "now")] })
    expect(routingScene(fine)).toMatchObject({ tone: "run", title: "Every task has its first choice", glyph: "1/1", orbs: [{ id: "agy", title: "Antigravity takes 1 task" }] })
    expect(routingScene(board({ "ui-test": [step("agy", "low", "skipped", { reason: "held" })] }))).toMatchObject({ tone: "bad", title: "UI test has no model", glyph: "!" })
    expect(routingScene(null).title).toBe("Connecting")
  })
  it("moves a picked model past the next picked one and leaves the rest in place", () => {
    expect(moved(["a", "x", "b", "c"], ["a", "b", "c"], "b", -1)).toEqual(["b", "x", "a", "c"])
    expect(moved(["a", "b"], ["a", "b"], "a", -1)).toEqual(["a", "b"])
  })
})

describe("other pages", () => {
  const now = Date.parse("2026-12-22T12:00:00Z")
  const bucket = (id: string, usedPercent: number) => ({ id, label: "", window: "weekly", usedPercent, resetTime: "2026-12-25T00:00:00Z" })
  const snapshot = (mode: string) =>
    ({ available: true, mode, pinnedProfile: null, selected: { name: "b" }, profiles: [
      { name: "a", quota: { buckets: [bucket("gemini-weekly", 81), bucket("3p-weekly", 95)] } },
      { name: "b", quota: { buckets: [bucket("gemini-weekly", 31)] } },
    ] }) as unknown as AgysSnapshotResponseT

  it("fills each tank with the Gemini quota left and names the next account", () => {
    const tanks = tanksOf(snapshot("auto"), now)
    expect(tanks.map((t) => [t.name, t.bar.left, t.selected])).toEqual([["a", 19, false], ["b", 69, true]])
    expect(accountsScene(snapshot("auto"), tanks)).toMatchObject({ title: "Next job goes to b", glyph: "44%", sub: "44% left on average across 2 Antigravity accounts. The lowest is a, 19%." })
    expect(accountsScene(snapshot("off"), tanks).title).toBe("Accounts are not switched")
  })
  it("uses only jobs with a silence reading", () => {
    expect(silences([{ longestQuietMs: 120_000 }, {}, { longestQuietMs: 0 }, { longestQuietMs: null }] as Job[])).toEqual([0, 2])
  })
  it("titles proposals by what changes", () => {
    const p = (x: object) => ({ taskType: "mechanical-edit", kind: "reorder", fromOrder: [{ agent: "agy", model: "low" }], toOrder: [{ agent: "copilot", model: "auto" }], ...x }) as ProposalT
    expect(proposalTitle(p({}))).toBe("Try Copilot auto first for mechanical edit")
    expect(proposalTitle(p({ toOrder: [{ agent: "agy", model: "low" }] }))).toBe("Change who comes next for mechanical edit")
    expect(proposalTitle(p({ kind: "add_candidate", addCandidate: { agent: "agy", model: "new" } }))).toBe("Let New help with mechanical edit")
    expect(approvalsScene(1).title).toBe("1 decision for you")
  })
})
