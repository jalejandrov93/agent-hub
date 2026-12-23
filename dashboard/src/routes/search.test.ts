import { describe, expect, it } from "vitest"
import {
  AgentsSearch,
  ApprovalsSearch,
  ConfigSearch,
} from "./search"

describe("AgentsSearch", () => {
  it("defaults filter and q when missing", () => {
    expect(AgentsSearch.parse({})).toEqual({ filter: "all", q: "" })
  })

  it("falls back to 'all' for an invalid filter instead of throwing", () => {
    expect(() => AgentsSearch.parse({ filter: "bogus" })).not.toThrow()
    expect(AgentsSearch.parse({ filter: "bogus" })).toEqual({ filter: "all", q: "" })
  })

  it("keeps a valid filter and q", () => {
    expect(AgentsSearch.parse({ filter: "unhealthy", q: "agy" })).toEqual({ filter: "unhealthy", q: "agy" })
  })
})

describe("ApprovalsSearch", () => {
  it("defaults tab to proposals", () => {
    expect(ApprovalsSearch.parse({})).toEqual({ tab: "proposals" })
  })

  it("falls back to proposals for an invalid tab", () => {
    expect(ApprovalsSearch.parse({ tab: "bogus" })).toEqual({ tab: "proposals" })
  })
})

describe("ConfigSearch", () => {
  it("defaults section to delegation", () => {
    expect(ConfigSearch.parse({})).toEqual({ section: "delegation" })
  })

  it("falls back to delegation for an invalid section", () => {
    expect(ConfigSearch.parse({ section: "bogus" })).toEqual({ section: "delegation" })
  })

  it("keeps a valid tools section", () => {
    expect(ConfigSearch.parse({ section: "tools" })).toEqual({ section: "tools" })
  })
})
