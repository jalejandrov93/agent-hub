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
