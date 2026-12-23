/** The pages under Setup, in tab order. Everything else lives on Now. */
export const SETUP_PAGES = [
  { path: "/setup", label: "Routing" },
  { path: "/accounts", label: "Accounts" },
  { path: "/approvals", label: "Approvals" },
  { path: "/preferences", label: "Preferences" },
] as const

export type SetupPath = (typeof SETUP_PAGES)[number]["path"]
