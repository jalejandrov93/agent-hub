/** The pages under Setup, in the order they are listed. Everything else lives on Now. */
export const SETUP_PAGES = [
  { path: "/setup", label: "Alerts" },
  { path: "/providers", label: "Accounts" },
  { path: "/agents", label: "Agents and models" },
  { path: "/approvals", label: "Approvals" },
  { path: "/cloud", label: "Cloud" },
  { path: "/config", label: "System" },
] as const
