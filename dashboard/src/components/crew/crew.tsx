import * as React from "react"
import { useAlerts } from "@/lib/alerts"
import { crewNews, crewParts, friendOf, type Kind } from "@/lib/crew"
import type { LiveJob } from "@/lib/hub"
import { useHub } from "@/views/now/hub-context"
import { INK, outline, SHAPES } from "./cast"
import { createWorld, type World } from "./world"

/** The crew on the floor of the band. Decorative: the page says the same in words. */
export function Crew() {
  const { ready, live, done, providers, off, lost } = useHub()
  const { lowPercent, lively } = useAlerts()
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const world = React.useRef<World | null>(null)
  const seen = React.useRef<LiveJob[] | null>(null)

  React.useEffect(() => {
    if (!canvas.current) return
    world.current = createWorld(canvas.current)
    return () => {
      world.current?.destroy()
      world.current = null
      seen.current = null
    }
  }, [])
  React.useEffect(() => world.current?.hold(!lively), [lively])
  React.useEffect(() => {
    if (!ready && !lost) return
    world.current?.sync(crewParts({ live, providers, off, lost, low: lowPercent }), crewNews(seen.current, live, done))
    seen.current = live
  }, [ready, lost, live, done, providers, off, lowPercent])

  return <canvas ref={canvas} className="crew" aria-hidden="true" />
}

const MARGIN = 8
/** Small pieces keep some of their size next to the big ones. */
const SMALLEST = 84

/** The piece of an agent, still and without a face, next to its name. */
export function Piece({ agent }: { agent: string }) {
  const kind = friendOf(agent)
  if (!kind) {
    return (
      <svg className="piece" viewBox="-50 -50 100 100" aria-hidden="true">
        <rect x="-32" y="-32" width="64" height="64" rx="15" />
      </svg>
    )
  }
  const { points, fill } = SHAPES[kind]
  const [left, right] = [Math.min(...points.map((p) => p[0])), Math.max(...points.map((p) => p[0]))]
  const [top, bottom] = [Math.min(...points.map((p) => p[1])), Math.max(...points.map((p) => p[1]))]
  const size = Math.max(right - left + MARGIN, bottom - top + MARGIN, SMALLEST)
  return (
    <svg className="piece" viewBox={`${(left + right - size) / 2} ${(top + bottom - size) / 2} ${size} ${size}`} aria-hidden="true">
      <path d={outline(kind)} fill={fill} />
    </svg>
  )
}

/** One character sitting on the page, outside the band. */
export function Sitting({ kind, asleep, className }: { kind: Kind; asleep?: boolean; className?: string }) {
  const { fill, eye } = SHAPES[kind]
  const [x, gap, y, width, height] = eye
  const tall = asleep ? 5 : height
  return (
    <svg className={className} viewBox="-54 -54 108 108" aria-hidden="true">
      <path d={outline(kind)} fill={fill} />
      {[-1, 1].map((side) => (
        <rect key={side} x={x + side * gap - width / 2} y={(asleep ? y + height * 0.12 : y) - tall / 2} width={width} height={tall} rx={Math.min(width, tall) / 2} fill={INK} />
      ))}
    </svg>
  )
}
