/** Accounts as tanks: particles fill each one to the quota left, and the pointer makes them slosh. */
import type { Draw } from "./loop"

export type TankLevel = { name: string; left: number; timeLeft: number | null; low: boolean }
export type Tanks = { levels: TankLevel[]; root: HTMLElement | null; stir: Map<string, number> }

type Grain = [x: number, depth: number, size: number, phase: number]
type Water = { grains: Grain[]; slosh: number; rise: number }
const SPLASH = 1.6
const MAX_SLOSH = 2.6

export function drawTanks(data: { current: Tanks }): Draw {
  const waters = new Map<string, Water>()
  const waterOf = (name: string) => {
    let water = waters.get(name)
    if (!water) {
      const count = window.innerWidth < 700 ? 240 : 520
      water = { slosh: SPLASH, rise: 0, grains: Array.from({ length: count }, () => [Math.random(), Math.random(), Math.random() * 1.7 + 1.1, Math.random() * 6]) }
      waters.set(name, water)
    }
    return water
  }

  return (g, { t, dt, still, color }) => {
    const { levels, root, stir } = data.current
    if (!root) return
    const box = root.getBoundingClientRect()
    const glasses = root.querySelectorAll<HTMLElement>("[data-glass]")
    for (const [i, level] of levels.entries()) {
      const glass = glasses[i]
      if (!glass) continue
      const water = waterOf(level.name)
      water.slosh = Math.min(MAX_SLOSH, water.slosh + (stir.get(level.name) ?? 0))
      stir.delete(level.name)
      water.slosh = still ? 0 : water.slosh + (0.35 - water.slosh) * Math.min(1, dt * 0.9)
      water.rise = still ? 1 : water.rise + (1 - water.rise) * Math.min(1, dt * Math.max(1, 2.2 - i * 0.15))

      const r = glass.getBoundingClientRect()
      const [x, y, w, h] = [r.left - box.left + 2, r.top - box.top + 2, r.width - 4, r.height - 4]
      const surface = y + h * (1 - (level.left / 100) * water.rise)
      const top = (q: number) => surface + (Math.sin(q * 0.045 + t * 2.4 + i) * 7 + Math.sin(q * 0.09 - t * 3.1) * 3) * water.slosh

      g.save()
      g.beginPath()
      g.roundRect(x, y, w, h, 10)
      g.clip()
      g.fillStyle = level.low ? color.warn : color.fill
      if (level.left > 0) {
        g.globalAlpha = 0.2
        g.beginPath()
        g.moveTo(x, y + h)
        for (let q = 0; q <= w; q += 6) g.lineTo(x + q, top(q))
        g.lineTo(x + w, y + h)
        g.fill()
        for (const [gx, depth, size, phase] of water.grains) {
          const q = ((gx + Math.sin((still ? 0 : t) * 0.22 + phase) * 0.05 + 1) % 1) * w
          const d = (depth + (still ? 0 : Math.sin(t * 0.5 + phase) * 0.02) + 1) % 1
          const s = top(q)
          const py = s + d * d ** 0.15 * (y + h - s)
          const z = size * (2.4 - d * 0.8)
          g.globalAlpha = 0.95 - d * 0.45
          g.fillRect(x + q - z / 2, py - z / 2, z, z)
        }
      }
      if (level.timeLeft !== null) {
        g.globalAlpha = 1
        g.fillStyle = color.ink
        g.fillRect(x, y + h * (1 - level.timeLeft / 100) - 1, w, 2)
      }
      g.restore()
    }
  }
}
