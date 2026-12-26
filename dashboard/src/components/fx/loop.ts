/**
 * One animated canvas: sized to its box, drawn only while it is visible and
 * the tab is in front, and a single still frame under reduced motion.
 */
import { calm } from "./particles"

export type Palette = { fill: string; warn: string; bad: string; dim: string; ink: string }
export type Draw = (g: CanvasRenderingContext2D, box: { w: number; h: number; t: number; dt: number; still: boolean; color: Palette }) => void

/** Colours come from CSS on the canvas (see `.fx` in setup.css), so themes stay there. */
function palette(canvas: HTMLCanvasElement): Palette {
  const s = getComputedStyle(canvas)
  return { fill: s.color, warn: s.caretColor, bad: s.columnRuleColor, dim: s.outlineColor, ink: s.textDecorationColor }
}

const COLOR_EVERY_S = 0.4

/** Returns `wake`, which draws again after a change, and `stop`. `isStill` says when one picture is enough. */
export function animate(canvas: HTMLCanvasElement, draw: Draw, isStill: () => boolean = calm): { wake: () => void; stop: () => void } {
  const g = canvas.getContext("2d")
  if (!g) return { wake: () => {}, stop: () => {} }
  let seen = true
  let raf = 0
  let last = 0
  let w = 0
  let h = 0
  let color = palette(canvas)
  let colorAt = 0

  function size() {
    const r = canvas.getBoundingClientRect()
    const d = Math.min(2, window.devicePixelRatio || 1)
    w = r.width
    h = r.height
    canvas.width = Math.round(w * d)
    canvas.height = Math.round(h * d)
    g?.setTransform(d, 0, 0, d, 0, 0)
  }
  function frame(ms: number) {
    raf = 0
    const still = isStill()
    const t = ms / 1000
    const dt = Math.min(0.04, Math.max(0, t - last))
    last = t
    if (still || t - colorAt > COLOR_EVERY_S) {
      color = palette(canvas)
      colorAt = t
    }
    if (w && g) {
      g.clearRect(0, 0, w, h)
      draw(g, { w, h, t, dt, still, color })
      g.globalAlpha = 1
    }
    if (!still) wake()
  }
  function wake() {
    if (!raf && seen && !document.hidden) raf = requestAnimationFrame(frame)
  }
  const resized = new ResizeObserver(() => {
    size()
    wake()
  })
  const visible = new IntersectionObserver((entries) => {
    seen = entries[entries.length - 1].isIntersecting
    wake()
  })
  const themed = new MutationObserver(wake)
  resized.observe(canvas)
  visible.observe(canvas)
  themed.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  document.addEventListener("visibilitychange", wake)
  size()
  wake()

  return {
    wake,
    stop() {
      seen = false
      cancelAnimationFrame(raf)
      resized.disconnect()
      visible.disconnect()
      themed.disconnect()
      document.removeEventListener("visibilitychange", wake)
    },
  }
}
