import { describe, expect, it } from "vitest"
import { AccountsSearch, RoutingSearch } from "./search"

describe("search params", () => {
  it("keep a valid choice and ignore anything else", () => {
    expect(RoutingSearch.parse({ task: "ui-test" })).toEqual({ task: "ui-test" })
    expect(RoutingSearch.parse({ task: 7 }).task).toBeUndefined()
    expect(AccountsSearch.parse({ account: "work" })).toEqual({ account: "work" })
    expect(AccountsSearch.parse({}).account).toBeUndefined()
  })
})
