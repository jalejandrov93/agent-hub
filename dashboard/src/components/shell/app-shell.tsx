import * as React from "react"
import { Outlet, useLocation } from "@tanstack/react-router"
import { useQueryClient } from "@tanstack/react-query"
import { HubProvider } from "@/views/now/hub-context"
import { SETUP_PAGES } from "@/lib/nav"
import { Band } from "./band"
import { CjMark } from "./logos"
import "./hub.css"
import "./setup.css"

export function AppShell() {
  const { pathname } = useLocation()
  const queryClient = useQueryClient()
  const setup = SETUP_PAGES.find((p) => p.path === pathname)?.path ?? null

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
      <Band setup={setup} />
      <main id="main-content" className={setup ? "hub wrap setup" : "hub wrap"}>
        <Outlet />
      </main>
      <footer className="hub wrap credit">
        <a href="https://codedbyjav.cc/" target="_blank" rel="noopener noreferrer">
          by <CjMark /> codedbyjav.cc
        </a>
      </footer>
    </HubProvider>
  )
}
