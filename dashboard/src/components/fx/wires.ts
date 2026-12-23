/** The switchboard: a wire from each task to the model that takes it, with work flowing along it. */
import type { Draw } from "./loop"

export type WireTask = { id: string; state: "ok" | "weak" | "dead"; takers: string[]; next: string[] }
export type Wires = { tasks: WireTask[]; hot: string | null; root: HTMLElement | null }

const middle = (el: Element, top: number) => {
  const r = el.getBoundingClientRect()
  return r.top - top + r.height / 2
}

export function drawWires(data: { current: Wires }): Draw {
  /** Where each wire ends now: it swings to its new model instead of jumping. */
  const ends = new Map<string, number>()

  return (g, { t, dt, still, color }) => {
    const { tasks, hot, root } = data.current
    if (!root) return
    const box = root.getBoundingClientRect()
    const at = new Map<string, HTMLElement>()
    for (const el of root.querySelectorAll<HTMLElement>("[data-task],[data-model]")) at.set((el.dataset.task ?? el.dataset.model) as string, el)
    const from = root.querySelector("[data-side=tasks]")?.getBoundingClientRect()
    const to = root.querySelector("[data-side=models]")?.getBoundingClientRect()
    if (!from || !to) return
    const L = from.right - box.left + 2
    const R = to.left - box.left - 4
    const mid = (L + R) / 2

    const line = (y0: number, y1: number) => {
      g.beginPath()
      g.moveTo(L, y0)
      g.bezierCurveTo(mid, y0, mid, y1, R, y1)
      g.stroke()
    }
    const point = (y0: number, y1: number, k: number): [number, number] => {
      const q = 1 - k
      const [a, b, c, d] = [q * q * q, 3 * q * q * k, 3 * q * k * k, k * k * k]
      return [a * L + (b + c) * mid + d * R, (a + b) * y0 + (c + d) * y1]
    }

    // The chosen task goes last, on top of the others.
    const order = [...tasks.entries()].sort(([, a], [, b]) => Number(a.id === hot) - Number(b.id === hot))
    for (const [n, task] of order) {
      const row = at.get(task.id)
      if (!row) continue
      const on = task.id === hot
      const y0 = middle(row, box.top)
      const paint = task.state === "ok" ? color.fill : task.state === "weak" ? color.warn : color.bad

      if (on) {
        g.setLineDash([2, 6])
        g.globalAlpha = 0.6
        g.strokeStyle = color.dim
        g.lineWidth = 1.5
        for (const key of task.next) {
          const el = at.get(key)
          if (el) line(y0, middle(el, box.top))
        }
        g.setLineDash([])
      }
      if (!task.takers.length) {
        const x = L + (R - L) * 0.3
        g.globalAlpha = on ? 1 : 0.7
        g.strokeStyle = paint
        g.lineWidth = on ? 4 : 2
        g.beginPath()
        g.moveTo(L, y0)
        g.lineTo(x, y0)
        g.moveTo(x - 6, y0 - 6)
        g.lineTo(x + 6, y0 + 6)
        g.moveTo(x + 6, y0 - 6)
        g.lineTo(x - 6, y0 + 6)
        g.stroke()
        continue
      }
      for (const [slot, key] of task.takers.entries()) {
        const el = at.get(key)
        if (!el) continue
        const goal = middle(el, box.top)
        const id = `${task.id}/${slot}`
        const was = ends.get(id)
        const y = was === undefined || still || Math.abs(was - goal) < 0.3 ? goal : was + (goal - was) * Math.min(1, dt * 7)
        ends.set(id, y)
        g.globalAlpha = on ? 0.95 : 0.26
        g.strokeStyle = paint
        g.fillStyle = paint
        g.lineWidth = on ? 3.5 : 2
        line(y0, y)
        const many = on ? 16 : 5
        for (let i = 0; i < many; i++) {
          const f = (i / many + (still ? 0 : t * (on ? 0.34 : 0.16)) + n * 0.137) % 1
          const [x, py] = point(y0, y, f)
          g.globalAlpha = (on ? 1 : 0.75) * Math.sin(f * Math.PI) ** 0.4
          g.beginPath()
          g.arc(x, py + (on ? Math.sin(i * 7.3 + (still ? 0 : t * 3)) * 5 : 0), on ? 3.4 : 2.3, 0, 7)
          g.fill()
        }
        g.globalAlpha = on ? 1 : 0.6
        g.beginPath()
        g.arc(R, y, on ? 6 : 3.5, 0, 7)
        g.fill()
      }
    }
  }
}
