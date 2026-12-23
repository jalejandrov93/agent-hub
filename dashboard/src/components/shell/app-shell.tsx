import * as React from "react"
import { Link, Outlet, useLocation } from "@tanstack/react-router"
import { useQueryClient } from "@tanstack/react-query"
import { HubProvider } from "@/views/now/hub-context"
import { SETUP_PAGES } from "@/lib/nav"
import { Band } from "./band"
import "./hub.css"

export function AppShell() {
  const { pathname } = useLocation()
  const queryClient = useQueryClient()
  const setup = SETUP_PAGES.some((p) => p.path === pathname)

  // 'r' refreshes unless the user is typing in a form control.
  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "r" || event.ctrlKey || event.metaKey || event.altKey) return
      const tag = document.activeElement?.tagName ?? ""
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return
      void queryClient.invalidateQueries()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [queryClient])

  // Focus the active view's heading after every navigation, for screen-reader users.
  React.useEffect(() => {
    document.getElementById("view-title")?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [pathname])

  return (
    <HubProvider>
      <Band page={setup ? "setup" : "now"} />
      {setup ? (
        <div className="hub wrap setup">
          <nav aria-label="Setup" className="setup-nav">
            {SETUP_PAGES.map((p) => (
              <Link key={p.path} to={p.path} aria-current={p.path === pathname ? "page" : undefined}>
                {p.label}
              </Link>
            ))}
          </nav>
          <main id="main-content" className="flex min-w-0 flex-col gap-4">
            <Outlet />
          </main>
        </div>
      ) : (
        <main id="main-content" className="hub wrap">
          <Outlet />
        </main>
      )}
    </HubProvider>
  )
}
