import * as React from "react"
import { calm } from "@/components/fx"
import { useGlide } from "@/components/fx/use-glide"
import { Toaster } from "@/components/ui/toast"
import { Done } from "./done"
import { useHub } from "./hub-context"
import { Needs } from "./needs"
import { Quota } from "./quota"
import { Running } from "./running"

const ENTRANCE_MS = 1700

export function NowView() {
  const { ready, live, done, revealed, clearRevealed } = useHub()
  const right = React.useRef<HTMLDivElement>(null)
  const [entered, setEntered] = React.useState(false)
  useGlide(right, [...live, ...done.slice(0, 5)].map((j) => j.id).join())

  React.useEffect(() => {
    if (!ready) return
    const id = setTimeout(() => setEntered(true), ENTRANCE_MS)
    return () => clearTimeout(id)
  }, [ready])

  React.useEffect(() => {
    if (!revealed) return
    const row = right.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(revealed)}"]`)
    row?.scrollIntoView({ block: "center", behavior: calm() ? "auto" : "smooth" })
    row?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true })
    clearRevealed()
  }, [revealed, clearRevealed])

  return (
    <div className={`now ${ready && !entered ? "enter" : ""}`}>
      <Needs />
      <div className="cols">
        <Quota />
        <div className="right" ref={right}>
          <Running />
          <Done />
        </div>
      </div>
      <Toaster />
    </div>
  )
}
