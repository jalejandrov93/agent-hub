/**
 * Sparks and dust drawn on one fixed overlay canvas. The loop runs only while
 * something is flying, and nothing is drawn under reduced motion.
 */
type Bit = { x: number; y: number; vx: number; vy: number; g: number; drag: number; s: number; c: string; life: number; max: number }

const TAU = Math.PI * 2
const LIMIT = 2400
const rnd = (max = 1, min = 0) => min + Math.random() * (max - min)
export const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false

let canvas: HTMLCanvasElement | null = null
let bits: Bit[] = []
let raf = 0
let last = 0

export function attachOverlay(el: HTMLCanvasElement): () => void {
  canvas = el
  return () => {
    cancelAnimationFrame(raf)
    raf = 0
    bits = []
    canvas = null
  }
}

function frame(t: number) {
  raf = 0
  const ctx = canvas?.getContext("2d")
  if (!canvas || !ctx) return
  const dt = Math.min(0.04, (t - last) / 1000)
  last = t
  const d = Math.min(2, window.devicePixelRatio || 1)
  const [w, h] = [Math.round(innerWidth * d), Math.round(innerHeight * d)]
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  ctx.setTransform(d, 0, 0, d, 0, 0)
  ctx.clearRect(0, 0, innerWidth, innerHeight)
  bits = bits.filter((b) => (b.life -= dt) > 0)
  for (const b of bits) {
    b.vx *= 1 - b.drag * dt
    b.vy = b.vy * (1 - b.drag * dt) + b.g * dt
    b.x += b.vx * dt
    b.y += b.vy * dt
    ctx.globalAlpha = Math.min(1, (b.life / b.max) * 1.6)
    ctx.fillStyle = b.c
    const s = b.s * (0.4 + (0.6 * b.life) / b.max)
    ctx.fillRect(b.x - s / 2, b.y - s / 2, s, s)
  }
  if (bits.length) raf = requestAnimationFrame(frame)
}

function add(list: Bit[]) {
  if (!canvas || calm() || document.hidden) return
  bits.push(...list)
  if (bits.length > LIMIT) bits.splice(0, bits.length - LIMIT)
  if (!raf) {
    last = performance.now()
    raf = requestAnimationFrame(frame)
  }
}

export function sparks(x: number, y: number, n: number, color: string, back = 0) {
  add(
    Array.from({ length: n }, () => {
      const a = rnd(TAU)
      const v = rnd(150, 20)
      const life = rnd(0.9, 0.3)
      return { x, y, vx: Math.cos(a) * v - back, vy: Math.sin(a) * v, g: 60, drag: 2.4, s: rnd(3.6, 1.4), c: color, life, max: life }
    })
  )
}

/** Turns a rectangle to dust from left to right over about 640 ms, in step with the row's own wipe. */
export function dust(r: DOMRect, colors: string[]) {
  const cols = 26
  for (let i = 0; i < cols; i++) {
    setTimeout(() => {
      add(
        Array.from({ length: 20 }, () => {
          const life = rnd(1.3, 0.5)
          return {
            x: r.left + (r.width * (i + rnd())) / cols,
            y: r.top + rnd(r.height),
            vx: rnd(230, 30),
            vy: rnd(40, -90),
            g: -30,
            drag: 1.3,
            s: rnd(5, 1.6),
            c: colors[Math.floor(rnd(colors.length))],
            life,
            max: life,
          }
        })
      )
    }, i * 24)
  }
}
