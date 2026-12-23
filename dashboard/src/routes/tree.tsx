/**
 * Code-based route tree (no file-based codegen), hash history. Two places:
 * Now, and the pages under Setup. Addresses of the views that Now replaced
 * still work: they lead there.
 */
import { createHashHistory, createRootRoute, createRoute, createRouter, redirect } from "@tanstack/react-router"
import { AppShell } from "@/components/shell/app-shell"
import { AgentsView } from "@/views/agents"
import { ApprovalsView } from "@/views/approvals"
import { CloudView } from "@/views/cloud"
import { ConfigView } from "@/views/config"
import { NowView } from "@/views/now"
import { ProvidersView } from "@/views/providers"
import { AlertsView } from "@/views/setup/alerts"
import { AgentsSearch, ApprovalsSearch, CloudSearch, ConfigSearch } from "./search"

const rootRoute = createRootRoute({ component: AppShell })
const getParentRoute = () => rootRoute

const nowRoute = createRoute({ getParentRoute, path: "/now", component: NowView })
const setupRoute = createRoute({ getParentRoute, path: "/setup", component: AlertsView })
const providersRoute = createRoute({ getParentRoute, path: "/providers", component: ProvidersView })
const agentsRoute = createRoute({ getParentRoute, path: "/agents", validateSearch: AgentsSearch, component: AgentsView })
const approvalsRoute = createRoute({ getParentRoute, path: "/approvals", validateSearch: ApprovalsSearch, component: ApprovalsView })
const cloudRoute = createRoute({ getParentRoute, path: "/cloud", validateSearch: CloudSearch, component: CloudView })
const configRoute = createRoute({ getParentRoute, path: "/config", validateSearch: ConfigSearch, component: ConfigView })
const toolsRoute = createRoute({
  getParentRoute,
  path: "/tools",
  beforeLoad: () => {
    throw redirect({ to: "/config", search: { section: "tools" } })
  },
})

/** "/" and every address that no longer exists, old views included. */
const elsewhereRoute = createRoute({
  getParentRoute,
  path: "$",
  beforeLoad: () => {
    throw redirect({ to: "/now", replace: true })
  },
})
const indexRoute = createRoute({
  getParentRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/now", replace: true })
  },
})

const routeTree = rootRoute.addChildren([
  indexRoute,
  nowRoute,
  setupRoute,
  providersRoute,
  agentsRoute,
  approvalsRoute,
  cloudRoute,
  configRoute,
  toolsRoute,
  elsewhereRoute,
])

export const router = createRouter({ routeTree, history: createHashHistory() })

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}
