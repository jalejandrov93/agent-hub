/** How each character looks while it does something. Movement is decided in world.ts. */
import { LOW_TIRED, type Kind, type Rest } from "@/lib/crew"
import { arc, clamp, drawKind, drawPiece, heightOf, lerp, type Pose } from "./cast"

/** What it is asked to do, plus the short moments it plays on its own. */
export type Mode = Rest | "catch" | "deliver" | "party"
export type Pastime = "nap" | "watch" | "dance" | "ball" | "play"

export type Actor = {
  kind: Kind
  /** Where its feet are, and which way it faces. */
  x: number
  dir: number
  mode: Mode
  pastime: Pastime
  /** Seconds in this mode. */
  since: number
  /** Clock of the activity: runs faster or slower than time. */
  clock: number
  moving: boolean
  /** 0 is the front of the floor, 1 the back. */
  lane: number
  speed: number
  /** Phase of the step. */
  stride: number
  /** Seconds since the last little hop. */
  hop: number
  jump: { at: number; seconds: number; height: number; spin: boolean } | null
  /** 0 is fresh, 1 has nothing left. */
  tired: number
  /** Standing still to catch its breath. */
  puffing: boolean
  /** Seconds since it reached its hiding place, or 0. */
  hidden: number
  /** How high it stands on the others while it hides. */
  perch: number
  /** How far its feet were off the ground in the last frame. */
  lift: number
}

export type Scene = {
  g: CanvasRenderingContext2D
  t: number
  /** Size of a character, and the same as a share of its size on a wide screen. */
  scale: number
  unit: number
  piece: number
  /** Limbs and pieces, and the darker colour of tools and floor. */
  ink: string
  tool: string
  /** Where the number with its comets is. */
  star: number
  /** The piece in the air, if any. */
  flying: readonly [number, number] | null
  actors: Actor[]
}

const SWEAT = "#bfe0ff"
export const wave = (t: number, hz: number) => Math.sin(t * hz * Math.PI * 2)
export const isBusy = (mode: Mode) => mode === "work" || mode === "slow"

type Frame = {
  a: Actor
  s: Scene
  foot: number
  pose: Pose
  lift: number
  /** Things it handles, drawn over it or behind it. */
  props?: () => void
  behind?: boolean
}

const put = ({ s }: Frame, x: number, y: number, turn = 0, size = 1) => drawPiece(s.g, x, y, s.piece * size, s.ink, turn)
/** Just above its head, where a piece rests. */
const above = ({ a, s, foot, lift }: Frame) => foot - lift - heightOf(a.kind, s.scale) - s.piece * 0.62
const load = (tired: number) => (tired >= LOW_TIRED ? 1 : tired > 0.3 ? 2 : 3)

function lookAt({ a, s, foot }: Frame, x: number, y: number): [number, number] {
  const dx = x - a.x
  const dy = y - (foot - heightOf(a.kind, s.scale) * 0.6)
  const far = Math.hypot(dx, dy) || 1
  return [dx / far, dy / far]
}

function cart({ a, s, foot, ...f }: Frame) {
  const { g, unit: u } = s
  const x = a.x + a.dir * 62 * u
  const bump = a.moving ? Math.abs(Math.sin(a.stride * 0.8)) * 1.6 * u : 0
  const pieces = [[0, -13, 0], [1, 13, 0], [2, 1, -13]].slice(0, load(a.tired))
  for (const [i, dx, dy] of pieces) put({ a, s, foot, ...f }, x + dx * u, foot + (dy - 32) * u - bump * (i ? 1.6 : 1), i * 9 - 8)
  g.fillStyle = s.tool
  g.beginPath()
  g.roundRect(x - 26 * u, foot - 28 * u - bump, 52 * u, 19 * u, 5 * u)
  g.fill()
  for (const side of [-1, 1]) {
    g.save()
    g.translate(x + side * 15 * u, foot - 6 * u)
    g.rotate(a.stride * 0.8 * a.dir)
    g.fillStyle = s.ink
    g.beginPath()
    g.arc(0, 0, 6 * u, 0, 7)
    g.fill()
    g.fillStyle = s.tool
    g.fillRect(-u, -5 * u, 2 * u, 10 * u)
    g.restore()
  }
}

const WORK: Record<Kind, (f: Frame) => void> = {
  /** Points at whoever goes by and keeps the beat. */
  key(f) {
    const { a, s, pose } = f
    const passing = s.actors.filter((o) => o !== a && o.moving).sort((p, q) => Math.abs(p.x - a.x) - Math.abs(q.x - a.x))[0]
    const side = passing ? Math.sign(passing.x - a.x) : wave(s.t, 0.2) > 0 ? 1 : -1
    const beat = Math.abs(wave(s.t, 0.9))
    if (!a.moving) {
      f.lift += beat * 4 * s.unit
      pose.look = passing ? lookAt(f, passing.x, f.foot - 30) : [side, -0.3]
    }
    pose.left = side < 0 ? 24 + beat * 22 : -30
    pose.right = side > 0 ? 24 + beat * 22 : -30
  },
  /** Runs with a stack that never quite falls. */
  bisel(f) {
    const { a, s, pose } = f
    pose.left = pose.right = 78
    const sway = (a.moving ? -a.dir * 3.2 : 0) + wave(a.clock, 0.9) * 1.6
    f.props = () => {
      for (let i = 0; i < load(a.tired); i++) put(f, a.x + sway * (i + 0.4) ** 1.35 * s.unit, above(f) - i * s.piece * 1.03, sway * (i + 1) * 1.3)
    }
  },
  /** Pushes a cart full of pieces. */
  cuna(f) {
    const { a, pose } = f
    pose.turn = a.dir * 7
    pose.left = a.dir < 0 ? 12 : -30
    pose.right = a.dir > 0 ? 12 : -30
    f.behind = true
    f.props = () => cart(f)
  },
  pixel(f) {
    const { a, s, pose } = f
    pose.left ??= 40 + wave(a.clock, 2.4) * 26
    pose.right ??= 40 - wave(a.clock, 2.4) * 26
    const at = (a.clock % 0.9) / 0.9
    f.props = () => put(f, a.x - (a.jump ? a.dir * 8 * s.unit : 0), above(f) - arc(at) * 15 * s.unit, at * 180, 0.85)
  },
  /** Builds a tower, admires it, and starts another. */
  muesca(f) {
    const { a, s, foot, pose } = f
    if (a.moving) return
    const { g, unit: u, piece } = s
    const height = load(a.tired) + 1
    const q = (a.clock / 1.15) % (height + 1.6)
    const i = Math.min(height, Math.floor(q))
    const at = q - i
    const done = i >= height
    const raised = at < 0.35 ? 0 : clamp((at - 0.35) / 0.45)
    const sunk = done ? clamp((at - 0.9) / 0.6) ** 2 : 0
    const x = a.x + 50 * u
    const base = foot - piece / 2
    if (done) {
      Object.assign(pose, { look: [0, -0.2], happy: true, left: 66, right: 66 })
      f.lift += Math.abs(wave(q, 1.6)) * 10 * u
    } else if (at < 0.35) Object.assign(pose, { look: [-1, 0.7], left: -62, right: -20, turn: -7 })
    else Object.assign(pose, { look: [1, 0.1 - i * 0.2], left: 56, right: 30 + i * 12, turn: lerp(-7, 6, raised) })
    f.props = () => {
      g.save()
      g.beginPath()
      g.rect(x - 60 * u, 0, 120 * u, foot)
      g.clip()
      for (let j = 0; j < i; j++) put(f, x + wave(j * 0.3, 1) * 1.5 * u, base - j * piece * 1.02 + sunk * 90 * u, wave(j * 0.37, 1) * 4)
      g.restore()
      if (!done) put(f, lerp(a.x - 44 * u, x, raised), lerp(base, base - i * piece * 1.02, raised) - arc(raised) * 46 * u, raised * 90)
    }
  },
  /** Juggles. */
  alero(f) {
    const { a, s, foot, pose } = f
    if (a.moving) return
    const u = s.unit
    const many = load(a.tired)
    Object.assign(pose, { left: 28 + wave(a.clock, 1.5) * 24, right: 28 - wave(a.clock, 1.5) * 24, turn: wave(a.clock, 0.5) * 5, pivot: 60, look: [wave(a.clock, 1) * 0.7, -0.8] })
    f.props = () => {
      for (let i = 0; i < many; i++) {
        const at = (a.clock * 0.75 + i / many) % 1
        const half = (at * 2) % 1
        put(f, a.x + (at < 0.5 ? 1 : -1) * lerp(-24, 24, half) * u, foot - 40 * u - arc(half) * 58 * u, at * 360, 0.8)
      }
    }
  },
}

const LEAN: Partial<Record<Kind, number>> = { bisel: 5, pixel: -8, alero: -4 }

const REST: Record<Pastime, (f: Frame) => void> = {
  nap(f) {
    const { a, s, foot, pose } = f
    const { g, t, unit: u } = s
    const breath = wave(t + (a.clock % 3), 0.28)
    Object.assign(pose, { sit: true, shut: true, noArms: true, wide: 1 + breath * 0.022, tall: 1 - breath * 0.032, turn: LEAN[a.kind] ?? 0, pivot: 50 })
    f.props = () => {
      for (let i = 0; i < 2; i++) {
        const at = (t / 3.4 + i / 2 + (a.clock % 1)) % 1
        g.globalAlpha = arc(at) * 0.75
        drawPiece(g, a.x + (20 + at * 15 + Math.sin(at * 6) * 4) * u, foot - heightOf(a.kind, s.scale) * 0.8 - at * 26 * u, (4 + at * 6) * u, s.ink, at * 60)
      }
      g.globalAlpha = 1
    }
  },
  /** Sits down to look at the comets. */
  watch({ a, s, pose }) {
    Object.assign(pose, { sit: true, noArms: true, look: [clamp(s.star - a.x, -160, 160) / 160 + wave(s.t, 0.13) * 0.3, -0.9], tall: 1 + wave(s.t, 0.28) * 0.015 })
  },
  dance(f) {
    const { s, pose } = f
    const step = wave(s.t, 0.95)
    f.lift += Math.abs(step) * 6 * s.unit
    Object.assign(pose, { turn: step * 8, pivot: 60, left: 20 + step * 44, right: 20 - step * 44, happy: s.t % 5 > 2 })
  },
  ball(f) {
    const { a, s, pose } = f
    const at = (s.t * 1.15) % 1
    f.lift += arc(clamp(at * 3)) * 3 * s.unit
    Object.assign(pose, { look: [0, -0.4 - arc(at) * 0.6], left: -8, right: -8 })
    f.props = () => put(f, a.x, above(f) - arc(at) * 26 * s.unit, s.t * 200, 0.85)
  },
  /** A ball to run after, and a floor full of sleepers to jump. */
  play(f) {
    const { a, s, foot, pose } = f
    const at = (a.clock % 0.5) / 0.5
    pose.left ??= 30
    pose.right ??= 30
    f.props = () => put(f, a.x + a.dir * 24 * s.unit, foot - s.piece * 0.4 - arc(at) * 20 * s.unit - f.lift * 0.8, a.clock * 300 * a.dir, 0.75)
  },
}

const MOMENT: Record<Exclude<Mode, "work" | "slow" | "free" | "away">, (f: Frame) => void> = {
  catch(f) {
    f.pose.left = f.pose.right = 74
    f.pose.look = f.s.flying ? lookAt(f, ...f.s.flying) : [0, -1]
  },
  deliver(f) {
    f.pose.left = f.pose.right = 78
    f.pose.happy = true
    f.props = () => put(f, f.a.x, above(f), f.a.dir * -6)
  },
  party(f) {
    const beat = arc((f.a.since * 2.1) % 1)
    f.lift += beat * 24 * f.s.unit
    Object.assign(f.pose, { happy: true, left: 68, right: 68, tuck: beat, turn: wave(f.a.since, 1.05) * 6 })
  },
  /** Runs with its arms up, then leans in from the edge to see whether it is over. */
  scared({ a, s, pose }) {
    pose.left = pose.right = 60
    if (!a.hidden) return
    const up = a.perch > 0
    Object.assign(pose, { sit: up, noArms: up, turn: a.dir * 9, pivot: 50, lids: 1.22, look: [a.dir, Math.sin(s.t * 0.9 + a.clock) > 0.2 ? -0.8 : 0] })
  },
  /** No quota left: down on the floor with its work around it, breathing slowly. */
  spent(f) {
    const { a, s, foot, pose } = f
    if (a.moving) return void Object.assign(pose, { left: -72, right: -72, lids: 0.34, look: [a.dir * 0.4, 1], turn: a.dir * 14 })
    const breath = (wave(s.t + (a.clock % 5), 0.22) + 1) / 2
    const side = (LEAN[a.kind] ?? 1) > 0 ? 1 : -1
    Object.assign(pose, {
      sit: true, left: -26, right: -26, lids: s.t % 7 < 5.2 ? 0.26 : 0.1, look: [side * 0.3, 0.9],
      turn: side * 13, pivot: 50, tall: 0.86 + breath * 0.05, wide: 1.08 - breath * 0.03,
    })
    f.props = () => {
      put(f, a.x - 52 * s.unit, foot - s.piece * 0.42, -18, 0.8)
      put(f, a.x + 68 * s.unit, foot - s.piece * 0.42, 32, 0.8)
    }
  },
}

/** Stops halfway to breathe, with the work set down. */
function puff(f: Frame) {
  const { a, s, foot, pose } = f
  const pant = Math.abs(wave(s.t, 1.5))
  Object.assign(pose, { left: -74, right: -74, look: [a.dir * 0.3, 1], turn: a.dir * (9 + pant * 3), pivot: 60, tall: 0.95 - pant * 0.05 })
  f.behind = true
  f.props = () => (a.kind === "cuna" ? cart(f) : put(f, a.x + a.dir * 46 * s.unit, foot - s.piece / 2))
}

/** Every activity gets heavier as the quota goes: lower lids, a bent back and short breath. */
function weary({ a, s, pose }: Frame) {
  const { tired } = a
  const breath = Math.abs(wave(s.t + (a.clock % 1) * 0.1, 0.35 + tired * 0.75))
  pose.lids = Math.min(pose.lids ?? 1, 1 - 0.62 * tired)
  if (tired >= LOW_TIRED) pose.happy = false
  if (!a.jump?.spin) pose.turn = (pose.turn ?? 0) + a.dir * tired * 9
  pose.pivot ??= 60
  pose.tall = (pose.tall ?? 1) * (1 - tired * 0.05 - breath * tired * 0.05)
  pose.wide = (pose.wide ?? 1) * (1 + breath * tired * 0.035)
}

function sweat({ a, s, foot, lift, pose }: Frame) {
  const { g, t, unit: u } = s
  const many = a.mode === "spent" ? 1 : a.tired > 0.75 ? 3 : a.tired > 0.5 ? 2 : 1
  const head = foot - lift - heightOf(a.kind, s.scale) * (pose.sit ? 0.62 : 0.86)
  g.fillStyle = SWEAT
  for (let i = 0; i < many; i++) {
    const at = (t / (2.3 - a.tired) + i / many) % 1
    const side = i % 2 ? -1 : 1
    const x = a.x + side * (17 + at * 17 + i * 2) * u
    const y = head + (at * at * 34 - 12 * at) * u
    const r = (2.4 + a.tired * 1.6) * u * Math.min(1, at * 6)
    g.globalAlpha = Math.min(1, (1 - at) * 2.4)
    g.beginPath()
    g.arc(x, y, r, -0.35, Math.PI + 0.35)
    g.lineTo(x, y - r * 2.4)
    g.fill()
  }
  g.globalAlpha = 1
}

export function paint(a: Actor, s: Scene, foot: number) {
  const pose: Pose = { facing: a.dir }
  const f: Frame = { a, s, foot, pose, lift: a.perch }
  if (a.moving) {
    Object.assign(pose, { walk: a.stride, look: [a.dir, 0.05 + a.tired * 0.7], turn: a.dir * Math.min(9, a.speed / s.unit / 26), pivot: 60 })
    f.lift += Math.abs(Math.sin(a.stride)) * 2.5 * s.unit
  }
  if (a.hop < 0.42) {
    pose.tuck = arc(a.hop / 0.42)
    f.lift += pose.tuck * 17 * s.unit
  }
  if (a.jump) {
    const { at, height, spin } = a.jump
    f.lift += arc(at) * height
    Object.assign(pose, { tuck: arc(at), left: 66, right: 66, happy: at > 0.35 })
    if (spin) Object.assign(pose, { turn: at * 360 * a.dir, pivot: a.kind === "pixel" ? 24 : 0 })
  }

  if (a.puffing) puff(f)
  else if (a.mode === "work" || a.mode === "slow") WORK[a.kind](f)
  else if (a.mode !== "free" && a.mode !== "away") MOMENT[a.mode](f)
  else if (!a.moving || a.pastime === "play") REST[a.pastime](f)

  const asleep = a.mode === "free" && a.pastime === "nap"
  if (a.tired && !asleep && a.mode !== "spent") weary(f)
  // A small squash whenever it settles into something new.
  const landing = 1 - clamp(a.since / 0.3)
  if (landing && !pose.sit && !a.moving && a.mode !== "party") {
    pose.tall = (pose.tall ?? 1) * (1 - landing * 0.1)
    pose.wide = (pose.wide ?? 1) * (1 + landing * 0.07)
  }

  a.lift = f.lift
  if (f.behind) f.props?.()
  drawKind(s.g, a.kind, a.x, foot - f.lift, s.scale, s.ink, s.t, pose)
  if (!f.behind) f.props?.()
  if (a.tired > 0.3 && !asleep) sweat(f)
}
