/**
 * Code-based route tree (no file-based codegen), hash history. Two places:
 * Now, and the pages under Setup. Addresses of views that no longer exist
 * still work: they lead to what replaced them.
 */
import { createHashHistory, createRootRoute, createRoute, createRouter, redirect } from "@tanstack/react-router"
import { AppShell } from "@/components/shell/app-shell"
import { NowView } from "@/views/now"
import { AccountsView } from "@/views/setup/accounts"
import { ApprovalsView } from "@/views/setup/approvals"
import { PreferencesView } from "@/views/setup/preferences"
import { RoutingView } from "@/views/setup/routing"
import { AccountsSearch, RoutingSearch } from "./search"

const rootRoute = createRootRoute({ component: AppShell })
const getParentRoute = () => rootRoute

const nowRoute = createRoute({ getParentRoute, path: "/now", component: NowView })
const routingRoute = createRoute({ getParentRoute, path: "/setup", validateSearch: RoutingSearch, component: RoutingView })
const accountsRoute = createRoute({ getParentRoute, path: "/accounts", validateSearch: AccountsSearch, component: AccountsView })
const approvalsRoute = createRoute({ getParentRoute, path: "/approvals", component: ApprovalsView })
const preferencesRoute = createRoute({ getParentRoute, path: "/preferences", component: PreferencesView })

/** The pages Setup had before, and the page that took each one over. */
const MOVED = { "/agents": "/setup", "/providers": "/accounts", "/cloud": "/accounts", "/config": "/preferences", "/tools": "/preferences" } as const
const movedRoutes = Object.entries(MOVED).map(([path, to]) =>
  createRoute({
    getParentRoute,
    path,
    beforeLoad: () => {
      throw redirect({ to, replace: true })
    },
  })
)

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
  routingRoute,
  accountsRoute,
  approvalsRoute,
  preferencesRoute,
  ...movedRoutes,
  elsewhereRoute,
])

export const router = createRouter({ routeTree, history: createHashHistory() })

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}
