import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import App from "./App"
import { router } from "./routes/tree"

class NoopEventSource {
  static CLOSED = 2
  readyState = 0
  close() {}
}

const MIN = 60_000
const ago = (min: number) => new Date(Date.now() - min * MIN).toISOString()
const job = (x: object) => ({
  jobId: "j1", agent: "agy", model: "gemini", title: "Map the login flow", cwd: "/w/shop", mode: "read", status: "running",
  timeoutS: 1800, createdAt: ago(12), updatedAt: ago(12), lastActivityAt: ago(0), ...x,
})
const agent = (name: string, status = "ready", reason: string | null = null) => ({ agent: name, model: "m", status, reason, quotaSignal: null, latencyMs: null, checkedAt: null })
const CONFIG = {
  delegationMap: {}, discovery: {}, timeouts: {}, ttlMs: 60000, agentHubHome: "/h", writeAllowlist: [], breakerState: [], overrides: {},
  breaker: { windowMs: 60000, failureThreshold: 3, failureKinds: [], immediateKinds: [] },
  process: { pid: 1, nodeVersion: "v24", platform: "linux", pathEntries: [], resolvedBins: {} },
}

let state: { agents: object[]; jobs: object[]; subagents: object[]; events: object[] }
let failing = false
const posts: string[] = []

function answer(url: string) {
  if (url.includes("/api/state")) return state
  if (url.includes("/api/config")) return CONFIG
  if (url.includes("/api/routes")) return { tasks: [], removed: [] }
  if (url.includes("/api/metrics")) return { generatedAt: ago(0), groupBy: [], rows: [] }
  if (url.includes("/api/quota")) {
    return { agents: [{ agent: "copilot", model: "auto", quota: { windows: [{ id: "w", label: "Primary", usedPercent: 88, usageKnown: true, resetsAt: ago(-300), windowMinutes: 10080 }] } }] }
  }
  if (url.includes("/api/proposals")) return { proposals: [] }
  if (url.includes("/api/learnings")) return { learnings: [] }
  if (url.includes("/api/providers")) return { available: false, mode: "off", pinnedProfile: null, selected: null, profiles: [] }
  if (url.includes("/cancel")) return { ...job({}), status: "canceled" }
  return {}
}

async function open(path: string) {
  render(<App />)
  await act(() => router.navigate({ to: path }))
}

beforeEach(() => {
  localStorage.clear()
  posts.length = 0
  failing = false
  state = { agents: [agent("agy"), agent("copilot")], jobs: [job({})], subagents: [], events: [] }
  vi.stubGlobal("EventSource", NoopEventSource)
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (init?.method === "POST") posts.push(url)
    if (failing) return Promise.reject(new Error("refused"))
    return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify(answer(url))) } as Response)
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe("Now", () => {
  it("answers state, running and quota on one screen", async () => {
    await open("/now")
    expect(await screen.findByRole("heading", { level: 1, name: /1 running, nothing stuck/ })).toBeTruthy()
    const running = screen.getByRole("region", { name: "Running" })
    expect(within(running).getByRole("button", { name: "Map the login flow" })).toBeTruthy()
    expect(within(running).getByText("of 30 min")).toBeTruthy()
    const meter = await screen.findByRole("meter", { name: "Copilot Weekly quota left" })
    expect(meter.getAttribute("aria-valuenow")).toBe("12")
    expect(screen.queryByRole("heading", { name: "Needs you" })).toBeNull()
  })

  it("puts a quiet job and a broken provider under Needs you", async () => {
    state.jobs = [job({ lastActivityAt: ago(11) })]
    state.agents = [agent("agy"), agent("codex", "unavailable", "not signed in")]
    await open("/now")
    expect(await screen.findByRole("heading", { level: 1, name: /1 job stuck, Codex down/ })).toBeTruthy()
    const needs = screen.getByRole("region", { name: "Needs you" })
    expect(within(needs).getByText("“Map the login flow” has gone quiet")).toBeTruthy()
    expect(within(needs).getByText("not signed in")).toBeTruthy()
  })

  it("lists kept patches without offering to delete them", async () => {
    state.jobs = [job({ status: "failed", updatedAt: ago(9000), scratchWrite: { base: "abc", applied: false, appliedPaths: [], discardedPaths: [], patchPath: "/runs/j1/scope.patch" } })]
    await open("/now")
    fireEvent.click(await screen.findByRole("button", { name: "Show list" }))
    expect(screen.getByRole("button", { name: /Copy patch path of Map the login flow/ })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /discard|delete|remove/i })).toBeNull()
  })

  it("cancels only after the button is held", async () => {
    await open("/now")
    const cancel = await screen.findByRole("button", { name: /^Cancel/ })
    fireEvent.click(cancel)
    expect(posts).toEqual([])
    fireEvent.keyDown(cancel, { key: "Enter" })
    await waitFor(() => expect(posts).toEqual(["/api/jobs/j1/cancel"]), { timeout: 3000 })
  })

  it("shows the finished jobs by hour, with what went wrong in words", async () => {
    const ended = (id: string, min: number, status: string) => job({ jobId: id, title: id, status, finishedAt: ago(min) })
    state.jobs = [ended("a", 5, "succeeded"), ended("b", 190, "succeeded"), ended("c", 195, "failed"), ended("d", 200, "canceled")]
    await open("/now")
    const wall = await screen.findByRole("img", { name: "Jobs finished in each of the last 24 hours. The busiest had 3, 3 h ago." })
    expect([...wall.children].map((h) => h.children.length)).toEqual([...Array(20).fill(0), 3, 0, 0, 1])
    expect([...wall.querySelectorAll("i")].map((i) => i.dataset.tone)).toEqual(["stop", "bad", "ok", "ok"])
    expect(screen.getByText("4 finished, 1 failed. Stripes: failed. Outline: canceled.")).toBeTruthy()
  })

  it("puts the piece of each agent next to its name, without adding words to it", async () => {
    await open("/now")
    const row = (await screen.findByRole("button", { name: "Map the login flow" })).closest("article")
    expect(row?.querySelector("svg.piece[aria-hidden]")).toBeTruthy()
    expect(screen.getByRole("heading", { level: 3, name: "Copilot" }).closest("button")?.querySelector("svg.piece[aria-hidden]")).toBeTruthy()
  })

  it("never says all is well when the hub does not answer", async () => {
    failing = true
    await open("/now")
    expect(await screen.findByRole("heading", { level: 1, name: /Cannot reach the hub/ }, { timeout: 4000 })).toBeTruthy()
    expect(screen.queryByText("No jobs right now")).toBeNull()
  })
})

describe("routes", () => {
  it.each(["/", "/overview", "/jobs", "/history", "/metrics", "/timeline", "/work-graph", "/graph", "/subagents"])("%s leads to Now", async (path) => {
    await open(path)
    await waitFor(() => expect(router.state.location.pathname).toBe("/now"))
  })

  it.each([["/agents", "/setup"], ["/providers", "/accounts"], ["/cloud", "/accounts"], ["/config", "/preferences"], ["/tools", "/preferences"]])("%s leads to %s", async (path, to) => {
    await open(path)
    await waitFor(() => expect(router.state.location.pathname).toBe(to))
  })
})
