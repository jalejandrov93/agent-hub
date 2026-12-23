import { describe, expect, it } from "vitest"
import {
  unhealthyAgentCount,
  unresolvedAgents,
  errorKindSeverity,
} from "./badges"
import type { DerivedState, AgentRow } from "./types"

function agent(overrides: Partial<AgentRow> = {}): AgentRow {
  return {
    agent: "agy",
    model: "gemini-3.8-flash-low",
    status: "ready",
    reason: null,
    ladderLevel: "L1",
    checkedAt: "2024-01-01T00:00:00.000Z",
    ...overrides,
  }
}

function baseState(overrides: Partial<DerivedState> = {}): DerivedState {
  return {
    agents: [],
    jobs: [],
    events: [],
    config: null,
    ...overrides,
  }
}

describe("unhealthyAgentCount", () => {
  it("counts degraded and unavailable rows", () => {
    const state = baseState({
      agents: [agent({ status: "ready" }), agent({ status: "degraded" }), agent({ status: "unavailable" })],
    })
    expect(unhealthyAgentCount(state)).toBe(2)
  })

  it("counts a held override as unhealthy even when status is ready", () => {
    const state = baseState({
      agents: [agent({ status: "ready" })],
      config: {
        overrides: { "agy:gemini-3.8-flash-low": { hold: true, setAt: "2024-01-01T00:00:00.000Z" } },
      } as unknown as DerivedState["config"],
    })
    expect(unhealthyAgentCount(state)).toBe(1)
  })
})

describe("unresolvedAgents", () => {
  it("lists agents with a null resolvedBins entry", () => {
    const state = baseState({
      config: {
        process: { resolvedBins: { agy: "/usr/bin/agy", opencode: null } },
      } as unknown as DerivedState["config"],
    })
    expect(unresolvedAgents(state)).toEqual(["opencode"])
  })
})

describe("errorKindSeverity", () => {
  it("maps the same severities as the legacy ERROR_KIND_SEVERITY table", () => {
    expect(errorKindSeverity("billing")).toBe("destructive")
    expect(errorKindSeverity("quota")).toBe("warning")
    expect(errorKindSeverity("orphaned")).toBe("muted")
  })

  it("falls back to warning for an unknown kind, and muted for none", () => {
    expect(errorKindSeverity("some_future_kind")).toBe("warning")
    expect(errorKindSeverity(null)).toBe("muted")
  })
})
