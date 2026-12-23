import * as React from "react"
import { calm } from "./particles"

const EASE = "cubic-bezier(.23,1,.32,1)"

/** Rows marked `data-row` slide from where they were to where they are when the list `order` changes; new rows drop in. */
export function useGlide(root: React.RefObject<HTMLElement | null>, order: string) {
  const before = React.useRef<{ order: string; tops: Map<string, number> } | null>(null)
  React.useLayoutEffect(() => {
    if (!root.current) return
    const origin = root.current.getBoundingClientRect().top
    const rows = [...root.current.querySelectorAll<HTMLElement>("[data-row]")]
    const tops = new Map(rows.map((el) => [el.dataset.row as string, el.getBoundingClientRect().top - origin]))
    const was = before.current
    before.current = { order, tops }
    if (!was || was.order === order || calm()) return
    for (const el of rows) {
      const id = el.dataset.row as string
      const [from, to] = [was.tops.get(id), tops.get(id) as number]
      if (from === undefined) {
        el.animate?.([{ opacity: 0, transform: "translateY(-14px)", filter: "blur(6px)" }, {}], { duration: 500, easing: EASE })
      } else if (Math.abs(from - to) > 1) {
        el.animate?.([{ transform: `translateY(${from - to}px)` }, {}], { duration: 650, easing: EASE })
      }
    }
  })
}
