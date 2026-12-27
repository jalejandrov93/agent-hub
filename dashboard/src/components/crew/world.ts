/**
 * The crew as living characters on one floor: each has a place, a job and a
 * mood. The page says what is going on; this file only moves them.
 */
import type { Friend, Kind, News, Part } from "@/lib/crew"
import { LOW_TIRED } from "@/lib/crew"
import { animate, type Draw } from "@/components/fx/loop"
import { calm } from "@/components/fx/particles"
import { arc, clamp, drawPiece, ease, heightOf, lerp } from "./cast"
import { isBusy, paint, wave, type Actor, type Mode, type Pastime, type Scene } from "./poses"

/** From left to right. */
const PLACES: Kind[] = ["bisel", "muesca", "key", "cuna", "alero", "pixel"]
/** Those who work running from side to side, in px per second on a wide screen. */
const RUN: Partial<Record<Kind, number>> = { bisel: 165, cuna: 78, pixel: 215 }
const PASTIMES: Record<Kind, Pastime[]> = {
  key: ["nap"],
  bisel: ["nap", "watch", "dance"],
  muesca: ["watch", "ball", "nap"],
  cuna: ["nap", "watch", "nap", "dance"],
  alero: ["dance", "ball", "nap"],
  pixel: ["play"],
}
const PASTIME_S = 9
/** Behind an edge they pile up: how far each leans in, how high it stands, and who is in front. */
const HIDE: Record<Kind, readonly [number, number, number]> = {
  bisel: [3, 44, 0], muesca: [9, 40, 1], key: [13, 0, 2],
  alero: [4, 26, 0], cuna: [10, 0, 1], pixel: [12, 34, 2],
}
const WIDE = 860
const SCALE = 0.46
const NARROW_SCALE = 0.33
const PARTY_S = 1.15
/** How long a job that failed keeps them hidden. */
const SCARE_S = 6
/** With more than this in the air at once, the rest just start working. */
const MAX_FLYING = 5

type Player = Actor & { part: Part; fast: number; side: number }
type Throw = { from: Player; to: Player | null; at: number; seconds: number; high: number; end?: () => void }

export type World = {
  /** What everybody is doing now, and what happened since the last time. */
  sync(parts: Record<Kind, Part>, news: News): void
  hold(still: boolean): void
  destroy(): void
}

/** Returns null when there is no canvas: the headline already says everything in words. */
export function createWorld(canvas: HTMLCanvasElement): World | null {
  if (typeof ResizeObserver === "undefined" || !canvas.getContext("2d")) return null

  const actors = PLACES.map((kind, i): Player => ({
    kind, x: NaN, dir: i % 2 ? -1 : 1, mode: "free", pastime: "nap", since: 9, clock: i * 1.7, moving: false, lane: 1, speed: 0, stride: 0,
    hop: 9, jump: null, tired: 0, puffing: false, hidden: 0, perch: 0, lift: 0, part: { rest: "free", tired: 0 }, fast: 0, side: 1,
  }))
  const by = Object.fromEntries(actors.map((a) => [a.kind, a])) as Record<Kind, Player>
  let flying: Throw[] = []
  let clock = 1
  let scare = 0
  let held = false
  let first = true
  let w = 0
  let h = 0
  let unit = 1
  const isStill = () => held || calm()

  const home = (a: Player) => (w * (PLACES.indexOf(a.kind) + 0.5)) / PLACES.length
  const onLeft = (a: Player) => home(a) < w / 2
  const offstage = (a: Player) => (onLeft(a) ? -90 : w + 90)
  /** Two lanes: those who stay in place stand a little further back. */
  const foot = (a: Player) => h - 5 - a.lane * 13 * unit
  const piece = () => 27 * SCALE * unit
  const head = (a: Player): [number, number] => [a.x, foot(a) - a.lift - heightOf(a.kind, SCALE * unit) - piece() * 0.62]

  function turnTo(a: Player, mode: Mode) {
    if (a.mode === mode) return
    a.mode = mode
    a.since = 0
    a.hidden = 0
  }
  const rest = (a: Player): Mode => (a.part.rest === "spent" || a.part.rest === "away" ? a.part.rest : scare > 0 ? "scared" : a.part.rest)

  function pastime(a: Player): Pastime {
    if (a.tired >= LOW_TIRED) return "nap"
    if (actors.every((o) => ["free", "spent", "away"].includes(o.part.rest))) return a.kind === "pixel" ? "play" : "nap"
    const list = PASTIMES[a.kind]
    const next = list[Math.floor((clock + (a.clock % 5)) / PASTIME_S) % list.length]
    return next === "dance" && a.tired > 0.3 ? "watch" : next
  }

  // ---------- moments ----------

  function toss(from: Player, to: Player | null, wait: number, seconds: number, high: number, end?: () => void) {
    flying.push({ from, to, at: -wait, seconds, high, end })
  }
  /** Key throws the job and the friend jumps into it. */
  function start(kind: Friend) {
    const a = by[kind]
    if (rest(a) !== "work" || flying.length >= MAX_FLYING) return
    turnTo(a, "catch")
    by.key.hop = 0
    toss(by.key, a, 0.15, 0.8, 84, () => a.mode === "catch" && turnTo(a, rest(a)))
  }
  /** The friend takes the piece to Key, who drops it into the wall below. */
  function finish(kind: Friend) {
    const a = by[kind]
    if (["scared", "spent", "away"].includes(rest(a))) return
    a.side = a.x < by.key.x ? -1 : 1
    turnTo(a, "deliver")
    a.speed = Math.max(330 * unit, Math.abs(by.key.x - a.x) / 0.85)
  }
  function arrive(a: Player) {
    turnTo(a, "party")
    toss(a, by.key, 0.1, 0.34, 34, () => {
      if (rest(by.key) === "scared") return
      turnTo(by.key, "party")
      toss(by.key, null, 0.3, 0.32, 0)
    })
  }

  // ---------- movement ----------

  /** 0 is out of sight, 1 is peeking. They duck now and then, never all at once. */
  function peek(a: Player): number {
    const i = HIDE[a.kind][2]
    const t = a.hidden - 0.35 - i * 0.3
    if (t < 0) return 0
    const at = t % (4.6 + i * 1.1)
    const end = 3.7 + i * 0.9
    return at < 0.7 ? ease(at / 0.7) : at < end ? 1 : 1 - clamp((at - end) / 0.14)
  }
  const hideAt = (a: Player, shown: number) => {
    const x = lerp(-46, HIDE[a.kind][0], shown) * unit
    return onLeft(a) ? x : w - x
  }

  function goal(a: Player, tempo: number): { x: number; v: number; lane: number } {
    const stay = { x: a.x, v: 0, lane: 1 }
    if (a.mode === "scared") return { x: onLeft(a) ? -70 : w + 70, v: Math.max(700, w * 1.1), lane: 1 }
    if (a.mode === "deliver") return { x: by.key.x + a.side * 62 * unit, v: a.speed, lane: 0 }
    if (a.mode === "catch" || a.mode === "party" || a.puffing) return stay
    if (a.mode === "away") return { x: offstage(a), v: 150 * unit, lane: 1 }
    if (a.mode === "spent") return { x: home(a), v: 46 * unit, lane: 1 }
    const run = isBusy(a.mode) ? RUN[a.kind] : a.pastime === "play" ? 170 : undefined
    if (run) {
      const edge = 44 * unit
      if (a.x >= w - edge - 2) a.dir = -1
      else if (a.x <= edge + 2) a.dir = 1
      return { x: a.dir > 0 ? w - edge : edge, v: run * unit * tempo * (w > WIDE ? 1 : 0.7), lane: 0 }
    }
    if (a.kind === "key" && isBusy(a.mode)) return { x: home(a) + Math.round(wave(clock, 0.06) * 1.4) * 34 * unit, v: 90 * unit, lane: 1 }
    return { x: home(a), v: 190 * unit * tempo, lane: 1 }
  }

  function step(a: Player, dt: number) {
    if (a.mode === "party" ? a.since > PARTY_S : !["catch", "deliver"].includes(a.mode)) turnTo(a, rest(a))
    if (["scared", "spent", "away"].includes(rest(a))) turnTo(a, rest(a))
    a.since += dt
    a.hop += dt
    a.fast = Math.max(0, a.fast - dt)
    a.tired += clamp(a.part.tired - a.tired, -dt * 0.4, dt * 0.4)
    a.pastime = pastime(a)

    if (a.mode === "scared" && a.hidden) {
      a.hidden += dt
      a.jump = null
      a.puffing = false
      a.perch = HIDE[a.kind][1] * unit
      a.dir = onLeft(a) ? 1 : -1
      a.x = hideAt(a, peek(a)) + Math.sin(clock * 47 + a.clock) * 0.7
      return
    }
    a.perch = Math.max(0, a.perch - dt * 260)

    // Under the low mark it has to stop and breathe, longer each time.
    const spell = (clock + PLACES.indexOf(a.kind) * 2.3) % 8
    a.puffing = isBusy(a.mode) && a.kind !== "key" && a.tired >= LOW_TIRED && !a.jump && spell < 1.4 + (a.tired - LOW_TIRED) * 6
    const tempo = (a.mode === "slow" ? 0.4 : a.fast ? 1.75 : 1) * (1 - 0.6 * a.tired)
    if (!a.puffing) a.clock += dt * tempo

    const to = goal(a, tempo)
    const gap = to.x - a.x
    a.lane += (to.lane - a.lane) * Math.min(1, dt * 5)
    a.moving = Math.abs(gap) > 1.5
    if (a.moving) {
      const go = Math.min(Math.abs(gap), to.v * dt)
      a.speed = to.v
      a.dir = Math.sign(gap)
      a.x += a.dir * go
      a.stride += go / (9.5 * unit)
    } else if (a.mode === "scared") a.hidden = 0.001
    else if (a.mode === "deliver") arrive(a)

    // Pixel jumps over whoever is in the way.
    if (a.kind === "pixel" && a.moving && !a.jump) {
      const near = actors.find((o) => o !== a && !o.moving && (o.x - a.x) * a.dir > 0 && (o.x - a.x) * a.dir < 62 * unit)
      if (near) a.jump = { at: 0, seconds: (124 * unit) / to.v, height: heightOf(near.kind, SCALE * unit) + 14 * unit, spin: Math.random() < 0.5 && a.tired < LOW_TIRED }
    }
    if (a.jump) {
      a.jump.at += dt / a.jump.seconds
      if (a.jump.at >= 1) a.jump = null
    }
  }

  /** One complete still picture: everybody where the news leaves them. */
  function settle() {
    flying = []
    scare = 0
    for (const a of actors) {
      a.mode = rest(a)
      const hiding = a.mode === "scared"
      Object.assign(a, {
        x: hiding ? hideAt(a, 1) : a.mode === "away" ? offstage(a) : home(a), dir: hiding && !onLeft(a) ? -1 : 1, hidden: hiding ? 2 : 0, perch: hiding ? HIDE[a.kind][1] * unit : 0,
        tired: a.part.tired, moving: false, speed: 0, lane: 1, jump: null, puffing: false, pastime: "nap", clock: 2.6, since: 9, hop: 9,
      })
    }
  }

  const draw: Draw = (g, box) => {
    if (box.w !== w || box.h !== h) {
      const before = w
      ;({ w, h } = box)
      unit = (w > WIDE ? SCALE : NARROW_SCALE) / SCALE
      // Kept on the floor: a step taken while the window was tiny grows with it.
      for (const a of actors) a.x = a.part.rest === "away" ? offstage(a) : Number.isNaN(a.x) ? home(a) : clamp((a.x * w) / before, 0, w)
    }
    if (box.still) settle()
    else {
      clock += box.dt
      scare = Math.max(0, scare - box.dt)
      for (const a of actors) step(a, box.dt)
    }
    const scene: Scene = {
      g, t: clock, scale: SCALE * unit, unit, piece: piece(), ink: box.color.fill, tool: box.color.warn,
      star: w > WIDE ? w * 0.745 : w / 2, flying: null, actors,
    }
    g.fillStyle = scene.tool
    g.globalAlpha = 0.28
    g.fillRect(0, h - 20 * unit, w, 20 * unit)
    g.globalAlpha = 1

    const spots = new Map<Throw, [number, number]>()
    for (const b of flying) {
      b.at += box.dt
      const at = b.at / b.seconds
      if (at < 0 || at >= 1) continue
      const [x, y] = head(b.from)
      const [tx, ty] = b.to ? head(b.to) : [x, h + 30]
      spots.set(b, b.to ? [lerp(x, tx, at), lerp(y, ty, at) - arc(at) * Math.min(b.high, y - 12)] : [x, lerp(y, ty, at * at)])
    }
    const landed = flying.filter((b) => b.at >= b.seconds)
    flying = flying.filter((b) => b.at < b.seconds)
    for (const b of landed) b.end?.()
    scene.flying = [...spots.values()][0] ?? null

    const depth = (a: Player) => (a.hidden ? 4 + HIDE[a.kind][2] : a.kind === "pixel" ? 3 : a.moving ? 2 : a.kind === "key" ? 1 : 0)
    for (const a of [...actors].sort((p, q) => depth(p) - depth(q))) if (a.x > -80 && a.x < w + 80) paint(a, scene, foot(a))
    for (const [b, [x, y]] of spots) drawPiece(g, x, y, scene.piece, scene.ink, (b.at / b.seconds) * (b.to ? 360 : 72))
  }

  const loop = animate(canvas, draw, isStill)
  return {
    sync(parts, news) {
      for (const a of actors) {
        a.part = parts[a.kind]
        if (first) a.tired = a.part.tired
        if (first && w && a.part.rest === "away") a.x = offstage(a)
      }
      first = false
      if (!isStill() && !document.hidden) {
        if (news.failed) scare = SCARE_S
        news.started.forEach(start)
        news.finished.forEach(finish)
        for (const kind of news.wrote) {
          by[kind].fast = 1.6
          if (!by[kind].moving) by[kind].hop = 0
        }
      }
      loop.wake()
    },
    hold(still) {
      held = still
      loop.wake()
    },
    destroy: loop.stop,
  }
}
