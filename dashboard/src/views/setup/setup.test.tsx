import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import App from "@/App"
import { SETUP_PAGES } from "@/lib/nav"
import { queryClient } from "@/lib/query-client"
import { router } from "@/routes/tree"

class NoopEventSource {
  static CLOSED = 2
  readyState = 0
  close() {}
}

const now = new Date().toISOString()
const agent = (agent: string, model: string, x: object = {}) => ({ agent, model, status: "ready", reason: null, quotaSignal: null, latencyMs: 900, checkedAt: now, ...x })
const found = (agent: string, binPath: string | null) => ({ agent, cmd: agent, binPath, version: binPath ? "1.6.2" : null, models: [], checkedAt: now, error: null })
const step = (agent: string, model: string, state: string, x: object = {}) => ({ agent, model, state, reason: null, ...x })
const job = (jobId: string, minutes?: number) => ({ jobId, agent: "agy", model: "low", title: jobId, cwd: "/w", mode: "read", status: "succeeded", timeoutS: 60, createdAt: now, updatedAt: now, ...(minutes === undefined ? {} : { longestQuietMs: minutes * 60_000 }) })
const account = (name: string, used: number) => ({ name, email: null, active: false, priority: 1, state: "fallback", quota: { buckets: [{ id: "gemini-weekly", label: "Weekly", window: "weekly", usedPercent: used, resetTime: new Date(Date.now() + 86_400_000).toISOString() }] } })

/** What the hub answers, by path. Each test changes what it needs. */
let api: Record<string, object>
let sent: { method: string; path: string; body: unknown }[]
let refuse: string | null

const fresh = () => ({
  "/api/state": { agents: [agent("agy", "low"), agent("copilot", "auto"), agent("agy", "old", { status: "unavailable", reason: "model not listed by agy" })], jobs: [], subagents: [], events: [] },
  "/api/config": {
    delegationMap: {}, discovery: { agy: found("agy", "/bin/agy"), codex: found("codex", null) }, timeouts: { agy: { low: 300 } }, ttlMs: 60000, agentHubHome: "/h", writeAllowlist: [], breakerState: [], overrides: {},
    breaker: { windowMs: 600000, failureThreshold: 3, failureKinds: ["timeout"], immediateKinds: ["auth"] },
    process: { pid: 1, nodeVersion: "v24", platform: "linux", pathEntries: [], resolvedBins: { agy: "/bin/agy", codex: null } },
  },
  "/api/routes": {
    tasks: [
      { taskType: "recon", why: "w", steps: [step("agy", "low", "now"), step("copilot", "auto", "next")] },
      { taskType: "ui-test", why: "w", steps: [step("agy", "old", "skipped", { reason: "cached_unavailable" })] },
    ],
    removed: [],
  },
  "/api/model-policy": {
    agent: "opencode", catalogAvailable: true, catalogCheckedAt: now,
    models: [
      { id: "opencode/glm-free", pool: "free", allowed: true, source: "default", isNew: false },
      { id: "opencode/hidden", pool: "paid", allowed: false, source: "default", isNew: false },
      { id: "opencode/twin", pool: "paid", allowed: false, source: "default", isNew: false },
      { id: "opencode-go/twin", pool: "paid", allowed: false, source: "default", isNew: false },
      { id: "opencode-go/kimi", pool: "go", allowed: true, source: "user", isNew: false },
    ],
  },
  "/api/agy-line": {
    catalogAvailable: true, chosen: null, inUse: "gemini-4-hydrogen",
    lines: [{ id: "gemini-helium", efforts: ["low", "medium", "high"], accounts: null }, { id: "gemini-4-hydrogen", efforts: ["low", "medium", "high"], accounts: null }],
  },
  "/api/providers": { available: true, source: "setting", mode: "auto", pinnedProfile: null, selected: { name: "work" }, profiles: [account("home", 90), account("work", 20)] },
  "/api/proposals": { proposals: [], unmapped: [], drift: [] },
  "/api/learnings": { learnings: [] },
  "/api/tools": { tools: [] },
  "/api/quota": { agents: [] },
  "/api/metrics": { generatedAt: now, groupBy: [], rows: [] },
})

const learning = (x: object = {}) => ({ id: "l1", text: "Run the linter first", agent: null, model: null, taskType: "recon", kind: "gotcha", status: "pending", source: "mcp", sourceJobId: null, createdAt: now, decidedAt: null, ...x })
const at = (name: string) => screen.findByRole("heading", { level: 1, name: new RegExp(name) })
const last = () => sent.at(-1)

async function open(path: string) {
  render(<App />)
  await act(() => router.navigate({ to: path, search: {} }))
}

beforeEach(() => {
  localStorage.clear()
  queryClient.clear()
  api = fresh()
  sent = []
  refuse = null
  vi.stubGlobal("EventSource", NoopEventSource)
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduced-motion"), addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).split("?")[0]
    const method = init?.method ?? "GET"
    if (method !== "GET") {
      sent.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : null })
      if (refuse) return Promise.resolve({ ok: false, status: 500, text: () => Promise.resolve(JSON.stringify({ error: refuse })) } as Response)
    }
    return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify(api[path] ?? {})) } as Response)
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe("Routing", () => {
  it("opens on the task nobody can take, and says so at the top", async () => {
    await open("/setup")
    expect(await at("UI test has no model")).toBeTruthy()
    const tabs = screen.getByRole("navigation", { name: "Setup" })
    expect(within(tabs).getAllByRole("link").map((a) => a.textContent)).toEqual(SETUP_PAGES.map((p) => p.label))
    expect(await screen.findByRole("heading", { level: 2, name: "UI test" })).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: /Explore code/ }))
    expect(await screen.findByRole("heading", { level: 2, name: "Explore code" })).toBeTruthy()
    expect(screen.getByText("Next if that fails")).toBeTruthy()
  })

  it("turns a model off", async () => {
    await open("/setup")
    fireEvent.click(await screen.findByRole("switch", { name: "Use Low" }))
    await waitFor(() => expect(last()).toEqual({ method: "POST", path: "/api/overrides", body: { agent: "agy", model: "low", hold: true } }))
  })

  it("turns a whole CLI off, keeps its row, and turns it on again", async () => {
    await open("/setup")
    const copilot = () => screen.getByRole("switch", { name: "Use Copilot" })
    fireEvent.click(await screen.findByRole("switch", { name: "Use Copilot" }))
    await waitFor(() => expect(last()).toEqual({ method: "POST", path: "/api/overrides", body: { agent: "copilot", model: "*", hold: true } }))
    api["/api/config"] = { ...api["/api/config"], overrides: { "copilot:*": { hold: true } } }
    await act(() => queryClient.invalidateQueries())
    await waitFor(() => expect(copilot().getAttribute("aria-checked")).toBe("false"))
    expect(screen.getByText("Off, gets no work")).toBeTruthy()
    expect(screen.queryByRole("switch", { name: "Use Copilot auto" })).toBeNull()
    expect(screen.queryByRole("switch", { name: "Use Claude Code" })).toBeNull()
    fireEvent.click(copilot())
    await waitFor(() => expect(last()?.body).toEqual({ agent: "copilot", model: "*", hold: false }))
  })

  it("gives every CLI a switch, even one with no model to list", async () => {
    await open("/setup")
    const codex = await screen.findByRole("switch", { name: "Use Codex" })
    expect(codex.closest("p")?.textContent).toContain("Command not found")
    expect(screen.getByRole("switch", { name: "Use Gentle Shell" }).closest("p")?.textContent).toContain("No models")
  })

  it("hides the Antigravity and OpenCode choices while those CLIs are off", async () => {
    api["/api/config"] = { ...api["/api/config"], overrides: { "agy:*": { hold: true }, "opencode:*": { hold: true } } }
    await open("/setup")
    expect(await screen.findByRole("switch", { name: "Use Antigravity" })).toBeTruthy()
    expect(screen.queryByText("glm-free")).toBeNull()
    expect(screen.queryByText("Gemini Helium")).toBeNull()
    await act(() => router.navigate({ to: "/accounts", search: {} }))
    expect(await at("Antigravity is turned off")).toBeTruthy()
  })

  it("shows a change at once while the hub is still saving it, and takes it back if the hub refuses", async () => {
    await open("/setup")
    const low = () => screen.getByRole("switch", { name: "Use Low" }).getAttribute("aria-checked")
    const answer = fetch as unknown as ReturnType<typeof vi.fn>
    const quick = answer.getMockImplementation() as typeof fetch
    let save = () => {}
    answer.mockImplementation((input: RequestInfo | URL, init?: RequestInit) =>
      init?.method ? new Promise((resolve) => { save = () => resolve(quick(input, init)) }) : quick(input, init))

    fireEvent.click(await screen.findByRole("switch", { name: "Use Low" }))
    await waitFor(() => expect(low()).toBe("false"))
    refuse = "disk full"
    act(() => save())
    await waitFor(() => expect(low()).toBe("true"))
    expect(await screen.findByText(/Could not change Low/)).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /^Old/ }))
    fireEvent.click(screen.getByRole("button", { name: "Remove from these tasks" }))
    expect(await screen.findByRole("button", { name: "Put it back" })).toBeTruthy()
    act(() => save())
    expect(await screen.findByRole("button", { name: "Remove from these tasks" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "glm-free" }))
    await waitFor(() => expect(screen.getByRole("button", { name: "glm-free" }).getAttribute("aria-pressed")).toBe("false"))
  })

  it("moves the Antigravity tasks to another line", async () => {
    await open("/setup")
    const lines = await screen.findByRole("group", { name: "Antigravity model" })
    expect(within(lines).getByRole("button", { name: "Gemini 4 Hydrogen" }).getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(within(lines).getByRole("button", { name: "Gemini Helium" }))
    await waitFor(() => expect(sent).toEqual([
      { method: "PUT", path: "/api/agy-line", body: { line: "gemini-helium" } },
      // The hub has never checked the new models, and would show Antigravity as down.
      { method: "POST", path: "/api/agents/refresh", body: { agent: "agy" } },
    ]))
  })

  it("changes how hard Antigravity thinks on one task", async () => {
    api["/api/agy-line"] = { catalogAvailable: true, chosen: null, inUse: "gemini-helium", lines: [{ id: "gemini-helium", efforts: ["low", "medium", "high", "xhigh"], accounts: null }] }
    api["/api/routes"] = { tasks: [{ taskType: "ui-test", why: "w", steps: [step("agy", "gemini-helium-high", "now")] }, { taskType: "triage", why: "w", steps: [step("copilot", "auto", "now")] }], removed: [] }
    await open("/setup")
    const efforts = await screen.findByRole("group", { name: "Antigravity effort" })
    expect(within(efforts).getByRole("button", { name: "High" }).getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(within(efforts).getByRole("button", { name: "XHigh" }))
    await waitFor(() => expect(sent).toContainEqual({ method: "PUT", path: "/api/agy-line/effort", body: { taskType: "ui-test", effort: "xhigh" } }))
    fireEvent.click(screen.getByRole("button", { name: /^Triage/ }))
    await waitFor(() => expect(screen.queryByRole("group", { name: "Antigravity effort" })).toBeNull())
  })

  it("offers a new Antigravity line after checking all models", async () => {
    await open("/setup")
    const lines = await screen.findByRole("group", { name: "Antigravity model" })
    api["/api/agents/refresh"] = { results: [] }
    api["/api/agy-line"] = { catalogAvailable: true, chosen: null, inUse: "gemini-helium", lines: ["gemini-helium", "gemini-neon"].map((id) => ({ id, efforts: ["low", "medium", "high"], accounts: null })) }
    fireEvent.click(screen.getByRole("button", { name: "Check all models" }))
    expect(await within(lines).findByRole("button", { name: "Gemini Neon" })).toBeTruthy()
  })

  it("says which accounts offer an Antigravity line when not all do", async () => {
    api["/api/agy-line"] = { catalogAvailable: true, chosen: null, inUse: "gemini-helium", lines: [{ id: "gemini-helium", efforts: ["low", "medium", "high"], accounts: null }, { id: "gemini-neon", efforts: ["low", "medium", "high"], accounts: ["work", "home"] }] }
    await open("/setup")
    expect(await screen.findByText("Gemini Neon is only on work, home. Its jobs go there.")).toBeTruthy()
    expect(screen.queryByText(/Gemini Helium is only on/)).toBeNull()
  })

  it("says when the chosen Antigravity line is no longer offered", async () => {
    api["/api/agy-line"] = { catalogAvailable: true, chosen: "gemini-neon", inUse: "gemini-helium", lines: [{ id: "gemini-helium", efforts: ["low", "medium", "high"], accounts: null }] }
    await open("/setup")
    expect(await screen.findByText(/Gemini Neon is no longer offered/)).toBeTruthy()
  })

  it("asks before a test prompt, because it spends quota", async () => {
    await open("/setup")
    fireEvent.click(await screen.findByRole("button", { name: /^Low/ }))
    fireEvent.click(screen.getByRole("button", { name: "Send a test prompt" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(sent).toEqual([])
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }))
    await waitFor(() => expect(last()?.body).toEqual({ agent: "agy", model: "low", ping: true }))
  })

  it("removes a model that is no longer offered, and can undo it", async () => {
    await open("/setup")
    fireEvent.click(await screen.findByRole("button", { name: /^Old/ }))
    fireEvent.click(screen.getByRole("button", { name: "Remove from these tasks" }))
    await waitFor(() => expect(last()?.body).toEqual({ agent: "agy", model: "old", removed: true }))
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }))
    await waitFor(() => expect(last()?.body).toEqual({ agent: "agy", model: "old", removed: false }))
  })

  it("resets a model that is resting after failures", async () => {
    Object.assign(api["/api/config"], { breakerState: [{ agent: "agy", model: "low", open: true, failureCount: 3, lastFailureAt: now, reason: null }] })
    await open("/setup")
    fireEvent.click(await screen.findByRole("button", { name: /^Low/ }))
    fireEvent.click(screen.getByRole("button", { name: "Use it again now" }))
    await waitFor(() => expect(last()?.body).toEqual({ agent: "agy", model: "low", breakerReset: true }))
  })

  it("confirms an OpenCode model that costs money, and not a free one", async () => {
    await open("/setup")
    fireEvent.click(await screen.findByRole("button", { name: "hidden" }))
    expect(sent).toEqual([])
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Use it" }))
    await waitFor(() => expect(last()?.body).toMatchObject({ model: "opencode/hidden", allowed: true }))
    fireEvent.click(screen.getByRole("button", { name: "glm-free" }))
    await waitFor(() => expect(last()?.body).toMatchObject({ model: "opencode/glm-free", allowed: false }))
  })

  it("reorders only the picked OpenCode models", async () => {
    await open("/setup")
    fireEvent.click(await screen.findByRole("button", { name: "Move kimi up" }))
    await waitFor(() => expect(last()?.body).toMatchObject({ order: ["opencode-go/kimi", "opencode/hidden", "opencode/twin", "opencode-go/twin", "opencode/glm-free"] }))
  })
})

describe("OpenCode names", () => {
  it("tells the same model from two providers apart", async () => {
    await open("/setup")
    expect(await screen.findByRole("button", { name: "opencode/twin" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "opencode-go/twin" })).toBeTruthy()
  })
})

describe("Accounts", () => {
  it("shows each account with its quota left, and which one is next", async () => {
    await open("/accounts")
    expect(await at("Next job goes to work")).toBeTruthy()
    expect(screen.getByRole("button", { name: /80%.*work.*Next/ }).getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(screen.getByRole("button", { name: "Always one" }))
    await waitFor(() => expect(last()?.body).toEqual({ mode: "profile", profile: "work" }))
  })

  it("does not offer a mode the environment has fixed", async () => {
    Object.assign(api["/api/providers"], { source: "env" })
    await open("/accounts")
    expect(await screen.findByText(/Set by AGENT_HUB_AGYS/)).toBeTruthy()
    expect((screen.getByRole("button", { name: "Always one" }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("says why when there are no accounts to read", async () => {
    api["/api/providers"] = { available: false, source: "default", reason: "agys is not installed.", mode: "off", pinnedProfile: null, selected: null, profiles: [] }
    await open("/accounts")
    expect((await screen.findAllByText(/agys is not installed/)).length).toBeGreaterThan(0)
  })
})

describe("Approvals", () => {
  it("shows what the next agent would read, saves the answer and can undo it", async () => {
    api["/api/learnings"] = { learnings: [learning()] }
    await open("/approvals")
    expect(await at("1 decision for you")).toBeTruthy()
    expect(screen.getAllByText("Run the linter first")).toHaveLength(2)
    // The card is gone by the time the answer is saved; Undo must still be offered.
    api["/api/learnings/l1/approve"] = learning({ status: "approved" })
    api["/api/learnings"] = { learnings: [learning({ status: "approved" })] }
    fireEvent.click(screen.getByRole("button", { name: "Keep this warning" }))
    await waitFor(() => expect(last()?.path).toBe("/api/learnings/l1/approve"))
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }))
    await waitFor(() => expect(last()?.path).toBe("/api/learnings/l1/reopen"))
  })

  it("brings the card back when the answer was not saved", async () => {
    api["/api/learnings"] = { learnings: [learning()] }
    refuse = "disk full"
    await open("/approvals")
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }))
    expect(await screen.findByText("disk full")).toBeTruthy()
    expect((screen.getByRole("button", { name: "Discard" }) as HTMLButtonElement).disabled).toBe(false)
  })

  it("compares the order of a proposal and accepts it", async () => {
    const [low, auto] = [{ agent: "agy", model: "low" }, { agent: "copilot", model: "auto" }]
    api["/api/proposals"] = { unmapped: [], drift: [], proposals: [{ id: "p1", kind: "reorder", status: "pending", chainHash: "h", taskType: "recon", reason: "It finishes more often.", fromOrder: [low, auto], toOrder: [auto, low], evidence: { "agy:low": { samples: 9, p50Ms: null, successRate: 0.5, wilsonLow: 0.3, wilsonHigh: 0.7 }, "copilot:auto": { samples: 8, p50Ms: null, successRate: 0.9, wilsonLow: 0.7, wilsonHigh: 1 } }, createdAt: now, decidedAt: null }] }
    await open("/approvals")
    const card = await screen.findByRole("article", { name: "Try Copilot auto first for explore code" })
    fireEvent.click(within(card).getByRole("button", { name: "Proposed" }))
    expect(within(card).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["1Copilot autoFirst choice", "2Low"])
    fireEvent.click(within(card).getByRole("button", { name: "Use this order" }))
    await waitFor(() => expect(last()?.path).toBe("/api/proposals/p1/accept"))
  })

  it("asks before deleting a warning in use", async () => {
    api["/api/learnings"] = { learnings: [learning({ status: "approved" })] }
    await open("/approvals")
    fireEvent.click(await screen.findByRole("button", { name: /^Delete warning/ }))
    const dialog = await screen.findByRole("alertdialog")
    expect(sent).toEqual([])
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }))
    await waitFor(() => expect(last()).toMatchObject({ method: "DELETE", path: "/api/learnings/l1" }))
  })
})

describe("Preferences", () => {
  it("keeps the characters still when asked, and remembers it", async () => {
    await open("/preferences")
    const move = await screen.findByRole("switch", { name: "Move the characters" })
    expect(move.getAttribute("aria-checked")).toBe("true")
    fireEvent.click(move)
    expect(move.getAttribute("aria-checked")).toBe("false")
    expect(JSON.parse(localStorage.getItem("agent-hub:alerts") ?? "{}").lively).toBe(false)
    fireEvent.click(move)
  })

  it("saves a dragged limit and counts what it would have caught", async () => {
    Object.assign(api["/api/state"], { jobs: [job("a", 2), job("b", 12), job("c")] })
    await open("/preferences")
    const dial = await screen.findByRole("slider", { name: "Minutes without output" })
    expect(await screen.findByText("Would have caught 1 of the last 2 jobs.")).toBeTruthy()
    fireEvent.change(dial, { target: { value: "13" } })
    expect(screen.getByText("Would have caught none of the last 2 jobs.")).toBeTruthy()
    expect(localStorage.getItem("agent-hub:alerts")).toContain("13")
  })

  it("says so when no job has a reading yet", async () => {
    await open("/preferences")
    expect(await screen.findByText(/No readings yet/)).toBeTruthy()
  })

  it("warns about an agent command it cannot find, and clears what was set by hand", async () => {
    Object.assign(api["/api/config"], { overrides: { "agy:low": { hold: true, updatedAt: now } } })
    await open("/preferences")
    expect(await screen.findByText("1 missing")).toBeTruthy()
    const fold = screen.getByText("Changed by hand").closest("details") as HTMLDetailsElement
    fold.open = true
    fireEvent(fold, new Event("toggle"))
    fireEvent.click(await within(fold).findByRole("button", { name: "Clear" }))
    await waitFor(() => expect(last()?.method).toBe("DELETE"))
  })
})

it("credits codedbyjav.cc at the foot of every page", async () => {
  await open("/now")
  expect((await screen.findByRole("link", { name: "by codedbyjav.cc" })).getAttribute("href")).toBe("https://codedbyjav.cc/")
  await act(() => router.navigate({ to: "/preferences", search: {} }))
  expect(screen.getByRole("link", { name: "by codedbyjav.cc" })).toBeTruthy()
})
