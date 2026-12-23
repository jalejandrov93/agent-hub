import { calm, sparks } from "./particles"
import type { Sky } from "./sky"

export { attachOverlay, calm, dust, sparks } from "./particles"
export { createSky, type Sky, type SkyJob } from "./sky"

/** The sky on screen, if any, so a row can light up its own comet. */
export const stage: { sky: Sky | null } = { sky: null }

/** Centre of an element's right edge when it is on screen: where sparks leave a running bar. */
export function tipOf(el: Element | null): [number, number] | null {
  if (!el) return null
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.bottom > 0 && r.top < innerHeight ? [r.right, r.top + r.height / 2] : null
}

/** A few sparks from the middle of a control that just did something, in the colour the control is drawn with. */
export function sparkle(el: Element | null | undefined, count = 26) {
  if (!el) return
  const r = el.getBoundingClientRect()
  const s = getComputedStyle(el)
  sparks(r.left + r.width / 2, r.top + r.height / 2, count, s.accentColor === "auto" ? s.color : s.accentColor)
}

/** Applies a change of theme as a circle that opens from the control that asked for it. */
export function revealFrom(el: Element | null, apply: () => void) {
  if (!document.startViewTransition || calm() || !el) return apply()
  const r = el.getBoundingClientRect()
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
