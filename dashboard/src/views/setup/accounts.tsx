import * as React from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { sparkle } from "@/components/fx"
import { drawTanks } from "@/components/fx/tanks"
import { useCanvas } from "@/components/fx/use-canvas"
import { useAlerts } from "@/lib/alerts"
import { percent, span } from "@/lib/hub"
import { useProvidersQuery, useSetProvidersModeMutation } from "@/lib/queries"
import { tanksOf, type Tank } from "@/lib/setup"
import type { AgysModeInput } from "@/lib/types"
import { useHub } from "@/views/now/hub-context"
import { failed, Head, Meter, Page, Segments } from "./parts"

const MODES = [["auto", "Most quota left"], ["profile", "Always one"], ["off", "Do not switch"]] as const
const MODE_NOTE: Record<AgysModeInput["mode"], string> = {
  auto: "Each job goes to the account that lasts longest. If one runs out, the next takes over.",
  profile: "Every job uses the account you choose below, even when it runs low.",
  off: "Jobs use whichever account Antigravity is signed in to.",
}

function Tanks({ tanks, low, next, chosen, onChoose }: { tanks: Tank[]; low: number; next: string | null; chosen: string; onChoose: (name: string, el: HTMLElement) => void }) {
  const root = React.useRef<HTMLDivElement>(null)
  const [box, setBox] = React.useState<HTMLElement | null>(null)
  const [stir] = React.useState(() => new Map<string, number>())
  const lastX = React.useRef<number | null>(null)
  React.useEffect(() => setBox(root.current), [])
  const levels = tanks.map((t) => ({ name: t.name, left: t.bar.left, timeLeft: t.bar.timeLeft, low: t.bar.left < low }))
  const canvas = useCanvas({ levels, root: box, stir }, drawTanks)
  const { now } = useHub()

  const slosh = (e: React.PointerEvent) => {
    const name = (e.target as Element).closest<HTMLElement>("[data-tank]")?.dataset.tank
    const speed = lastX.current === null ? 0 : Math.abs(e.clientX - lastX.current)
    lastX.current = e.clientX
    if (name) stir.set(name, (stir.get(name) ?? 0) + speed * 0.012)
  }

  return (
    <div className="tanks" ref={root} onPointerMove={slosh} onPointerLeave={() => (lastX.current = null)}>
      <canvas ref={canvas} className="fx" aria-hidden="true" />
      {tanks.map((t) => (
        <button
          key={t.name}
          type="button"
          data-tank={t.name}
          className={`tank ${t.bar.left < low ? "low" : ""} ${t.name === next ? "next" : ""}`}
          aria-pressed={t.name === chosen}
          onClick={(e) => onChoose(t.name, e.currentTarget)}
        >
          <span className="glass" data-glass />
          <span className="pc">{percent(t.bar.left)}%</span>
          <b>{t.name}</b>
          {t.name === next ? <span className="tag">Next</span> : null}
          <small>{t.bar.resetsAt ? `Renews in ${span(t.bar.resetsAt - now)}` : "Full"}</small>
        </button>
      ))}
    </div>
  )
}

function Antigravity() {
  const accounts = useProvidersQuery()
  const setMode = useSetProvidersModeMutation()
  const { lowPercent } = useAlerts()
  const { now, off } = useHub()
  const navigate = useNavigate()
  const { account: asked } = useSearch({ from: "/accounts" })
  const minute = Math.floor(now / 60_000) * 60_000
  const snapshot = accounts.data
  const tanks = React.useMemo(() => tanksOf(snapshot, minute), [snapshot, minute])

  if (off.includes("agy")) return <p className="note">Turn Antigravity on in Routing to see its accounts.</p>
  if (accounts.isError) return <p className="note">Could not read the accounts: {accounts.error.message}</p>
  if (!snapshot) return <p className="note">Asking each account for its quota.</p>
  if (!snapshot.available || !tanks.length) {
    return <p className="note">{snapshot.reason ?? "No account reported its quota."} Add accounts with the <code>agys</code> command to see them here.</p>
  }
  const locked = snapshot.source === "env"
  const next = snapshot.mode === "off" ? null : (tanks.find((t) => t.selected)?.name ?? null)
  const chosen = tanks.find((t) => t.name === asked) ?? tanks.find((t) => t.name === next) ?? tanks[0]
  const change = (input: AgysModeInput) => setMode.mutate(input, { onError: failed("Could not change the mode") })
  const choose = (name: string, el: HTMLElement) => {
    sparkle(el, 30)
    void navigate({ to: "/accounts", search: { account: name }, replace: true, resetScroll: false })
    if (snapshot.mode === "profile" && !locked) change({ mode: "profile", profile: name })
  }
  return (
    <>
      <div className="mode">
        <Segments
          label="How to choose an account"
          value={snapshot.mode}
          options={MODES}
          disabled={locked || setMode.isPending}
          onChange={(mode) => change({ mode, profile: mode === "profile" ? chosen.name : null })}
        />
        <p className="dim">{locked ? "Set by AGENT_HUB_AGYS in the environment, so it cannot be changed here." : MODE_NOTE[snapshot.mode]}</p>
      </div>
      <Tanks tanks={tanks} low={lowPercent} next={next} chosen={chosen.name} onChoose={choose} />
      <p className="note">The line across each tank is the time left until it renews. Water below the line means it is being spent faster than time passes.</p>
      <div className="windows">
        <div>
          <h3>{chosen.name}</h3>
          <p className="dim">{chosen.name === next ? "Takes the next job" : "Waiting its turn"}</p>
        </div>
        {chosen.bars.map((b) => <Meter key={b.key} label={b.label} value={`${percent(b.left)}%`} share={b.left / 100} low={b.left < lowPercent} />)}
      </div>
    </>
  )
}

export function AccountsView() {
  return (
    <Page>
      <section aria-labelledby="antigravity">
        <Head id="antigravity" title="Antigravity" />
        <Antigravity />
      </section>
    </Page>
  )
}
