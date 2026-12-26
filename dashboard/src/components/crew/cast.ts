/**
 * Key and its friends as drawings: one flat piece each, two eyes, and limbs.
 * The shapes come from the codedbyjav design system (components Friends and Crew).
 */
import type { Kind } from "@/lib/crew"

type Point = readonly [number, number]
type Shape = {
  fill: string
  points: readonly Point[]
  round: number
  /** Centre x, half the gap, centre y, width, height. */
  eye: readonly [number, number, number, number, number]
  hip: number
  arm: Point
  top: number
}

export const SHAPES: Record<Kind, Shape> = {
  key: { fill: "#a3e635", points: [[-50, -50], [50, -50], [50, 50], [-50, 50]], round: 23, eye: [0, 20, -6, 14, 32], hip: 20, arm: [46, 9], top: -50 },
  bisel: { fill: "#e58a62", points: [[-36, 50], [-36, -62], [8, -108], [36, -108], [36, 50]], round: 13, eye: [3, 15, -52, 12, 27], hip: 16, arm: [33, -4], top: -108 },
  cuna: { fill: "#83a7d1", points: [[-62, 50], [-62, 26], [-22, -16], [62, -16], [62, 50]], round: 13, eye: [14, 18, 14, 13, 25], hip: 32, arm: [57, 24], top: -16 },
  pixel: { fill: "#efdc9f", points: [[-27, -4], [27, -4], [27, 50], [-27, 50]], round: 13, eye: [0, 11, 20, 9, 19], hip: 12, arm: [25, 27], top: -4 },
  muesca: { fill: "#c6a3dc", points: [[-44, -46], [44, -46], [44, 8], [8, 50], [-44, 50]], round: 13, eye: [-3, 17, -16, 13, 27], hip: 17, arm: [42, -4], top: -46 },
  alero: { fill: "#7fc7bd", points: [[-32, -66], [50, -66], [18, 50], [-32, 50]], round: 13, eye: [6, 15, -28, 12, 26], hip: 13, arm: [30, 6], top: -66 },
}
/** The colour of the eyes, the same on every piece. */
export const INK = "#10130e"
/** From the ground to the middle of a standing piece, and of a sitting one. */
const STAND = 74
const SIT = 50
/** Seconds between blinks, and who blinks when. */
const BLINK = 4.4
const BLINK_AT: Record<Kind, number> = { key: 0, bisel: 1.7, cuna: 3.1, pixel: 0.8, muesca: 2.3, alero: 1.2 }

export const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))
export const lerp = (a: number, b: number, f: number) => a + (b - a) * f
/** 0 at both ends, 1 in the middle. */
export const arc = (f: number) => 4 * f * (1 - f)
export const ease = (f: number) => (f < 0.5 ? 4 * f ** 3 : 1 - (-2 * f + 2) ** 3 / 2)

export const heightOf = (kind: Kind, scale: number) => (STAND - SHAPES[kind].top) * scale

/** The outline as an SVG path. */
export function outline(kind: Kind): string {
  const { points, round } = SHAPES[kind]
  return `${points
    .map((p, i) => {
      const towards = (q: Point) => {
        const far = Math.hypot(q[0] - p[0], q[1] - p[1])
        return p.map((v, axis) => (v + ((q[axis] - v) / far) * round).toFixed(1)).join(" ")
      }
      const before = points[(i + points.length - 1) % points.length]
      return `${i ? "L" : "M"}${towards(before)}Q${p.join(" ")} ${towards(points[(i + 1) % points.length])}`
    })
    .join("")}Z`
}

export type Pose = {
  /** Where it looks, -1 to 1 each way. */
  look?: Point
  happy?: boolean
  shut?: boolean
  /** 1 is a normal eye; less is a heavy lid. */
  lids?: number
  /** Degrees, around `pivot` below the middle. */
  turn?: number
  pivot?: number
  wide?: number
  tall?: number
  /** Phase of the step; standing when missing. */
  walk?: number
  facing?: number
  /** 0 to 1: legs pulled up in the air. */
  tuck?: number
  /** Degrees above the horizontal. */
  left?: number
  right?: number
  noArms?: boolean
  sit?: boolean
}

const bodies = new Map<Kind, Path2D>()
function body(kind: Kind): Path2D {
  let path = bodies.get(kind)
  if (!path) bodies.set(kind, (path = new Path2D(outline(kind))))
  return path
}

const RAD = Math.PI / 180

/** Draws one character standing at (x, foot). `t` only drives the blink. */
export function drawKind(g: CanvasRenderingContext2D, kind: Kind, x: number, foot: number, scale: number, limbs: string, t: number, pose: Pose) {
  const shape = SHAPES[kind]
  const thin = kind === "pixel"
  const reach = thin ? 17 : 27
  g.save()
  g.translate(x, foot)
  g.scale(scale * (pose.wide ?? 1), scale * (pose.tall ?? 1))
  g.translate(0, pose.sit ? -SIT : -STAND)
  if (pose.turn) {
    g.translate(0, pose.pivot ?? 0)
    g.rotate(pose.turn * RAD)
    g.translate(0, -(pose.pivot ?? 0))
  }

  g.lineCap = g.lineJoin = "round"
  g.strokeStyle = limbs
  g.lineWidth = thin ? 9 : 13
  g.beginPath()
  for (const side of [-1, 1]) {
    if (!pose.sit) {
      const phase = pose.walk === undefined ? null : pose.walk + (side > 0 ? Math.PI : 0)
      const dx = phase === null ? 0 : Math.sin(phase) * 13
      const y = 67.5 - (phase === null ? 0 : Math.max(0, Math.cos(phase)) * 11) - (pose.tuck ?? 0) * 12
      const hip = side * shape.hip
      g.moveTo(hip, 44)
      g.lineTo(hip + dx, y)
      g.lineTo(hip + dx + (phase === null ? side : (pose.facing ?? 1)) * 5, y)
    }
    if (!pose.noArms) {
      const angle = (side < 0 ? (pose.left ?? -38) : (pose.right ?? (kind === "key" ? 42 : -38))) * RAD
      g.moveTo(side * shape.arm[0], shape.arm[1])
      g.lineTo(side * (shape.arm[0] + Math.cos(angle) * reach), shape.arm[1] - Math.sin(angle) * reach)
    }
  }
  g.stroke()

  g.fillStyle = shape.fill
  g.fill(body(kind))

  const [ex, gap, ey, ew, eh] = shape.eye
  const [lx, ly] = pose.look ?? [0, 0]
  g.translate(ex + clamp(lx, -1, 1) * gap * 0.62, ey + clamp(ly, -1, 1) * eh * 0.32)
  g.fillStyle = g.strokeStyle = INK
  if (pose.happy) {
    g.lineWidth = ew * 0.62
    for (const side of [-1, 1]) {
      g.beginPath()
      g.arc(side * gap, eh * 0.16, ew * 0.72, Math.PI * 1.08, Math.PI * 1.92)
      g.stroke()
    }
  } else {
    const closed = pose.shut || (t + BLINK_AT[kind]) % BLINK < 0.11
    const h = closed ? 5 : Math.max(5, eh * (pose.lids ?? 1))
    // A heavy lid comes down from above: the eye keeps its lower edge.
    const y = closed ? eh * 0.12 : Math.max(0, (eh - h) / 2)
    g.beginPath()
    const round = Math.min(ew, h) / 2
    const lid = !closed && (pose.lids ?? 1) < 0.9 ? 1.5 : round
    for (const side of [-1, 1]) g.roundRect(side * gap - ew / 2, y - h / 2, ew, h, [lid, lid, round, round])
    g.fill()
  }
  g.restore()
}

/** A loose piece of work: a small rounded square around (x, y). */
export function drawPiece(g: CanvasRenderingContext2D, x: number, y: number, size: number, color: string, turn = 0) {
  g.save()
  g.translate(x, y)
  g.rotate(turn * RAD)
  g.fillStyle = color
  g.beginPath()
  g.roundRect(-size / 2, -size / 2, size, size, size * 0.23)
  g.fill()
  g.restore()
}
