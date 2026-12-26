import * as React from "react"
import { calm } from "@/components/fx"
import { useAlerts } from "@/lib/alerts"
import { Sitting } from "./crew"

const STEP_MS = 620

/** Key goes up and down the list while it is being checked. The answer comes all at once, so it marks no row as done. */
export function KeyWalk() {
  const { lively } = useAlerts()
  const box = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const el = box.current
    if (!el) return
    let at = 0
    let way = 1
    const go = () => {
      const rows = el.parentElement?.querySelectorAll<HTMLElement>(".line") ?? []
      const row = rows[at]
      if (!row) return
      const top = row.getBoundingClientRect().top - (el.parentElement?.getBoundingClientRect().top ?? 0)
      el.style.transform = `translateY(${top + (row.offsetHeight - el.offsetHeight) / 2}px)`
      if (at + way < 0 || at + way >= rows.length) way *= -1
      at += way
    }
    go()
    if (!lively || calm()) return
    const id = setInterval(go, STEP_MS)
    return () => clearInterval(id)
  }, [lively])
  return (
    <div ref={box} className="keywalk" aria-hidden="true">
      <Sitting kind="key" />
    </div>
  )
}
