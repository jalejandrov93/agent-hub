import * as React from "react"
import { flushSync } from "react-dom"
import { Link } from "@tanstack/react-router"
import { useQueryClient } from "@tanstack/react-query"
import { Activity, Moon, RefreshCw, Sun, TriangleAlert } from "lucide-react"
import { attachOverlay, calm, createSky, stage } from "@/components/fx"
import { applyTheme, useTheme } from "@/components/theme-provider"
import { usedShare } from "@/lib/hub"
import { useConnection } from "@/lib/sse"
import type { Connection } from "@/lib/types"
import { useHub } from "@/views/now/hub-context"

const CONNECTION: Record<Connection, string> = {
  connecting: "Connecting…",
  live: "Live",
  reconnecting: "Reconnecting…",
  offline: "Offline",
}

/** The particle number and its comets. Decorative: the headline carries the same facts in words. */
function SkyCanvas({ band }: { band: React.RefObject<HTMLElement | null> }) {
  const hub = useHub()
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const tip = React.useRef<HTMLDivElement>(null)
  const outputs = React.useRef(new Map<string, number | null>())
  const { reveal, live, done, verdict, ready } = hub

  React.useEffect(() => {
    if (!canvas.current || !band.current || !tip.current) return
    stage.sky = createSky({ canvas: canvas.current, band: band.current, tip: tip.current, onOpen: reveal })
    return () => {
      stage.sky?.destroy()
      stage.sky = null
    }
  }, [band, reveal])

  React.useEffect(() => {
    if (!ready) return
    const working = live.filter((j) => !j.queued)
    stage.sky?.sync(
      verdict.glyph,
      working.map((j) => ({ id: j.id, title: j.title, frac: usedShare(j), stuck: j.quietFor !== null })),
      (id) => done.some((d) => d.id === id && (d.tone === "ok" || d.tone === "warn"))
    )
    for (const j of working) {
      if (outputs.current.has(j.id) && outputs.current.get(j.id) !== j.lastOutput) stage.sky?.pulse(j.id)
    }
    outputs.current = new Map(working.map((j) => [j.id, j.lastOutput]))
  }, [ready, live, done, verdict.glyph])

  return (
    <>
      <canvas ref={canvas} className="sky" aria-hidden="true" />
      <div ref={tip} className="tip" aria-hidden="true" hidden />
    </>
  )
}

function ThemeButton() {
  const { setTheme } = useTheme()
  const button = React.useRef<HTMLButtonElement>(null)

  /** The new theme opens as a circle from the button. */
  function flip() {
    const next = document.documentElement.classList.contains("dark") ? "light" : "dark"
    const apply = () => {
      flushSync(() => setTheme(next))
      applyTheme(next)
    }
    if (!document.startViewTransition || calm() || !button.current) return apply()
    const r = button.current.getBoundingClientRect()
    const [x, y] = [r.left + r.width / 2, r.top + r.height / 2]
    const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
    document.startViewTransition(apply).ready.then(
      () =>
        document.documentElement.animate(
          { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] },
          { duration: 750, easing: "cubic-bezier(.65,0,.35,1)", pseudoElement: "::view-transition-new(root)" }
        ),
      () => {}
    )
  }

  return (
    <button ref={button} type="button" className="tool" onClick={flip} aria-label="Switch between light and dark theme" title="Light or dark">
      <Sun className="only-dark" />
      <Moon className="only-light" />
    </button>
  )
}

export function Band({ page }: { page: "now" | "setup" }) {
  const { verdict } = useHub()
  const { connection } = useConnection()
  const queryClient = useQueryClient()
  const band = React.useRef<HTMLElement>(null)
  const overlay = React.useRef<HTMLCanvasElement>(null)

  React.useEffect(() => (overlay.current ? attachOverlay(overlay.current) : undefined), [])

  return (
    <>
      <header ref={band} className="hub band" data-tone={verdict.tone} data-page={page}>
        {page === "now" ? <SkyCanvas band={band} /> : null}
        <div className="wrap">
          <div className="topline">
            <span className="mark">agent-hub</span>
            <nav aria-label="Main">
              <Link to="/now" aria-current={page === "now" ? "page" : undefined}>Now</Link>
              <Link to="/setup" aria-current={page === "setup" ? "page" : undefined}>Setup</Link>
            </nav>
            <span className="live" title="Connection to the hub">
              <Activity aria-hidden="true" />
              {CONNECTION[connection]}
            </span>
            <button type="button" className="tool" onClick={() => void queryClient.invalidateQueries()} aria-label="Refresh" title="Refresh (R)">
              <RefreshCw />
            </button>
            <ThemeButton />
          </div>
          {page === "now" ? (
            <>
              <h1 id="view-title" tabIndex={-1} className="verdict">
                {verdict.title.split(" ").map((word, i) => (
                  <React.Fragment key={`${verdict.title}-${i}`}>
                    <span style={{ "--i": i } as React.CSSProperties}>{word}</span>{" "}
                  </React.Fragment>
                ))}
              </h1>
              <p className="sub">{verdict.sub}</p>
            </>
          ) : (
            <Link to="/now" className="brief">
              {verdict.tone === "bad" ? <TriangleAlert aria-hidden="true" /> : null}
              {verdict.title}
            </Link>
          )}
        </div>
      </header>
      <p className="sr-only" role="status">{verdict.title}</p>
      <canvas ref={overlay} className="spark-layer" aria-hidden="true" />
    </>
  )
}
