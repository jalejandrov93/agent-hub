/** Recent jobs as dots, by how long each went without output. The ones past the limit swell and tremble. */
import type { Draw } from "./loop"

export type Silences = { minutes: number[]; limit: number; max: number }

export function drawSilences(data: { current: Silences }): Draw {
  const heat: number[] = []
  let line = data.current.limit

  return (g, { w, h, t, dt, still, color }) => {
    const { minutes, limit, max } = data.current
    const floor = h - 22
    line = still ? limit : line + (limit - line) * Math.min(1, dt * 14)
    g.fillStyle = color.bad
    g.globalAlpha = 0.1
    g.fillRect((line / max) * w, 0, w, floor)
    for (const [i, value] of minutes.entries()) {
      const over = value > limit
      const goal = over ? 1 : 0
      heat[i] = still ? goal : (heat[i] ?? 0) + (goal - (heat[i] ?? 0)) * Math.min(1, dt * 9)
      const x = Math.min(w - 8, (Math.min(value, max) / max) * w + 7)
      const spread = 0.12 + (((i * 7) % 11) / 11) * 0.7
      const drift = still ? 0 : Math.sin(t * 1.3 + i * 3) * 2.5 + (over ? Math.sin(t * 30 + i) * 1.4 : 0)
      const y = spread * (floor - 8) + 6 + drift
      g.fillStyle = over ? color.bad : color.fill
      g.globalAlpha = heat[i] * 0.25
      g.beginPath()
      g.arc(x, y, 18, 0, 7)
      g.fill()
      g.globalAlpha = 0.9
      g.beginPath()
      g.arc(x, y, 6 + heat[i] * 5, 0, 7)
      g.fill()
    }
  }
}
