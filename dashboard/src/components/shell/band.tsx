import * as React from "react"
import { flushSync } from "react-dom"
import { Link, useNavigate } from "@tanstack/react-router"
import { useQueryClient } from "@tanstack/react-query"
import { Activity, Moon, RefreshCw, Sun, TriangleAlert } from "lucide-react"
import { Crew } from "@/components/crew/crew"
import { attachOverlay, createSky, revealFrom, stage, type SkyJob } from "@/components/fx"
import { applyTheme, useTheme } from "@/components/theme-provider"
import { usedShare } from "@/lib/hub"
import { SETUP_PAGES, type SetupPath } from "@/lib/nav"
import { useConnection } from "@/lib/sse"
import type { Connection } from "@/lib/types"
import { useHub } from "@/views/now/hub-context"
import { useSetupScene } from "@/views/setup/use-setup-scene"
import { HubMark } from "./logos"
import { TabMark } from "./tab-mark"

const CONNECTION: Record<Connection, string> = {
  connecting: "Connecting…",
  live: "Live",
  reconnecting: "Reconnecting…",
  offline: "Offline",
}

type Show = { glyph: string; orbs: SkyJob[]; finished: (id: string) => boolean; ready: boolean; onOpen: (id: string) => void }

/** The particle number and its comets. Decorative: the headline carries the same facts in words. */
function SkyCanvas({ show }: { show: Show }) {
  const box = React.useRef<HTMLDivElement>(null)
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const tip = React.useRef<HTMLDivElement>(null)
  const open = React.useRef(show.onOpen)
  React.useEffect(() => {
    open.current = show.onOpen
  })

  React.useEffect(() => {
    if (!canvas.current || !box.current || !tip.current) return
    stage.sky = createSky({ canvas: canvas.current, band: box.current, tip: tip.current, onOpen: (id) => open.current(id) })
    return () => {
      stage.sky?.destroy()
      stage.sky = null
    }
  }, [])

  React.useEffect(() => {
    if (show.ready) stage.sky?.sync(show.glyph, show.orbs, show.finished)
  }, [show])

  return (
    <div ref={box} className="stage">
      <canvas ref={canvas} className="sky" aria-hidden="true" />
      <div ref={tip} className="tip" aria-hidden="true" hidden />
    </div>
  )
}

/** Running jobs orbit their own count, and light up when they write. */
function useNowShow(): Show {
  const { ready, live, done, verdict, reveal } = useHub()
  const outputs = React.useRef(new Map<string, number | null>())
  const show = React.useMemo(
    () => ({
      ready,
      glyph: verdict.glyph,
      orbs: live.filter((j) => !j.queued).map((j) => ({ id: j.id, title: j.title, frac: usedShare(j), stuck: j.quietFor !== null })),
      finished: (id: string) => done.some((d) => d.id === id && (d.tone === "ok" || d.tone === "warn")),
      onOpen: reveal,
    }),
    [ready, live, done, verdict.glyph, reveal]
  )
  React.useEffect(() => {
    for (const j of live) {
      if (outputs.current.has(j.id) && outputs.current.get(j.id) !== j.lastOutput) stage.sky?.pulse(j.id)
    }
    outputs.current = new Map(live.map((j) => [j.id, j.lastOutput]))
  }, [live])
  return show
}

const never = () => false

function ThemeButton() {
  const { setTheme } = useTheme()
  const button = React.useRef<HTMLButtonElement>(null)

  function flip() {
    const next = document.documentElement.classList.contains("dark") ? "light" : "dark"
    revealFrom(button.current, () => {
      flushSync(() => setTheme(next))
      applyTheme(next)
    })
  }

  return (
    <button ref={button} type="button" className="tool" onClick={flip} aria-label="Switch between light and dark theme" title="Light or dark">
      <Sun className="only-dark" />
      <Moon className="only-light" />
    </button>
  )
}

/** `setup` is the Setup page on screen, or null on Now. */
export function Band({ setup }: { setup: SetupPath | null }) {
  const { verdict, proposals, learnings } = useHub()
  const scene = useSetupScene(setup)
  const now = useNowShow()
  const navigate = useNavigate()
  const words = setup ? scene.words : verdict
  const { board } = scene
  const show = React.useMemo<Show>(
    () =>
      setup
        ? {
            ready: true,
            glyph: scene.words.glyph,
            orbs: scene.words.orbs,
            finished: never,
            onOpen: (id) => {
              if (setup === "/accounts") void navigate({ to: "/accounts", search: { account: id }, resetScroll: false })
              const task = board?.tasks.find((t) => t.takers.some((k) => k.startsWith(`${id}:`)))
              if (setup === "/setup" && task) void navigate({ to: "/setup", search: { task: task.id }, resetScroll: false })
            },
          }
        : now,
    [setup, scene.words, board, now, navigate]
  )
  const waiting = proposals.length + learnings
  const { connection } = useConnection()
  const queryClient = useQueryClient()
  const overlay = React.useRef<HTMLCanvasElement>(null)

  React.useEffect(() => (overlay.current ? attachOverlay(overlay.current) : undefined), [])

  return (
    <>
      <header className="hub band" data-tone={words.tone} data-page={setup ? "setup" : "now"}>
        <SkyCanvas show={show} />
        {setup ? null : <Crew />}
        <div className="wrap">
          <div className="topline">
            <span className="mark"><HubMark /><span>agent-hub</span></span>
            <nav aria-label="Main">
              <Link to="/now" aria-current={setup ? undefined : "page"}>Now</Link>
              <Link to="/setup" aria-current={setup ? "page" : undefined}>Setup</Link>
            </nav>
            {setup && verdict.tone === "bad" ? (
              <Link to="/now" className="brief">
                <TriangleAlert aria-hidden="true" />
                {verdict.title}
              </Link>
            ) : (
              <span className="live" title="Connection to the hub">
                <Activity aria-hidden="true" />
                {CONNECTION[connection]}
              </span>
            )}
            <button type="button" className="tool" onClick={() => void queryClient.invalidateQueries()} aria-label="Refresh" title="Refresh (R)">
              <RefreshCw />
            </button>
            <ThemeButton />
          </div>
          <div className="say">
            <h1 id="view-title" tabIndex={-1} className="verdict">
              {words.title.split(" ").map((word, i) => (
                <React.Fragment key={`${words.title}-${i}`}>
                  <span style={{ "--i": i } as React.CSSProperties}>{word}</span>{" "}
                </React.Fragment>
              ))}
            </h1>
            <p className="sub">{words.sub}</p>
          </div>
          {setup ? (
            <nav aria-label="Setup" className="tabs">
              <TabMark index={SETUP_PAGES.findIndex((p) => p.path === setup)} />
              {SETUP_PAGES.map((p) => (
                <Link key={p.path} to={p.path} aria-current={p.path === setup ? "page" : undefined}>
                  {p.label}
                  {p.path === "/approvals" && waiting ? <b aria-label={`${waiting} waiting`}>{waiting}</b> : null}
                </Link>
              ))}
            </nav>
          ) : null}
        </div>
      </header>
      <p className="sr-only" role="status">{verdict.title}</p>
      <canvas ref={overlay} className="spark-layer" aria-hidden="true" />
    </>
  )
}
