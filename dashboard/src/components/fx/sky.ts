/**
 * The particle sky behind the headline: thousands of points form the number of
 * running jobs ("!" when something is wrong, a calm sea when idle) and each job
 * orbits it as a comet whose tail is the share of its time limit already used.
 *
 * It only draws what it is told. Colours come from CSS on the canvas itself
 * (`color`, `caret-color`, `column-rule-color`) so themes and tones stay there.
 */
import { calm } from "./particles"

export type SkyJob = { id: string; title: string; frac: number; stuck: boolean }
export type Sky = {
  /** Shows `glyph` and `jobs`. A comet that left dives into the number when `finished` says so, else it bursts. */
  sync(glyph: string, jobs: SkyJob[], finished: (id: string) => boolean): void
  pulse(id: string): void
  hot(id: string | null): void
  destroy(): void
}

type Vec = [number, number, number]
type Rgb = [number, number, number]
type Comet = SkyJob & { slot: number; a: number; w: number; far: number; flare: number; dive: number; tip: boolean }
type Spark = { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; c: Rgb }

const TAU = Math.PI * 2
const MAX_POINTS = 11_000
const REPEL = 74 * 74
const rnd = (max = 1, min = 0) => min + Math.random() * (max - min)
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

const VERTEX = `attribute vec4 p;attribute vec4 c;uniform vec2 res,mid;uniform float dpr;varying vec4 v;
void main(){float k=900./(900.+p.z);vec2 q=(mid+p.xy*k)/res*2.-1.;gl_Position=vec4(q.x,-q.y,0.,1.);gl_PointSize=max(1.,p.w*k*dpr);v=c;}`
const FRAGMENT = `precision mediump float;varying vec4 v;
void main(){float d=length(gl_PointCoord-.5)*2.;float a=v.a*(1.-smoothstep(.55,1.,d));gl_FragColor=vec4(v.rgb*a,a);}`

function rgb(css: string): Rgb {
  const [r = 255, g = 255, b = 255] = (css.match(/[\d.]+/g) ?? []).map(Number)
  return [r / 255, g / 255, b / 255]
}

/** Returns null when WebGL is missing: the headline already says everything in words. */
export function createSky(opts: { canvas: HTMLCanvasElement; band: HTMLElement; tip: HTMLElement; onOpen: (id: string) => void }): Sky | null {
  const { canvas, band, tip, onOpen } = opts
  const ctx = canvas.getContext("webgl", { alpha: true, antialias: false, premultipliedAlpha: true })
  if (!ctx) return null
  const gl = ctx

  // ---------- points ----------
  const program = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)
    if (!shader) return null
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  gl.useProgram(program)
  const data = new Float32Array(MAX_POINTS * 8)
  let count = 0
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW)
  for (const [name, offset] of [["p", 0], ["c", 16]] as const) {
    const at = gl.getAttribLocation(program, name)
    gl.enableVertexAttribArray(at)
    gl.vertexAttribPointer(at, 4, gl.FLOAT, false, 32, offset)
  }
  const uRes = gl.getUniformLocation(program, "res")
  const uMid = gl.getUniformLocation(program, "mid")
  const uDpr = gl.getUniformLocation(program, "dpr")
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

  function put(x: number, y: number, z: number, size: number, c: Rgb, alpha: number) {
    if (count >= MAX_POINTS) return
    const o = count++ * 8
    data[o] = x
    data[o + 1] = y
    data[o + 2] = z
    data[o + 3] = size
    data[o + 4] = c[0]
    data[o + 5] = c[1]
    data[o + 6] = c[2]
    data[o + 7] = alpha
  }

  // ---------- the number ----------
  const N = innerWidth < 700 ? 3200 : 5600
  const floats = () => new Float32Array(N)
  const [X, Y, Z, VX, VY, VZ, TX, TY, TZ, SIZE, PULL] = Array.from({ length: 11 }, floats)
  for (let i = 0; i < N; i++) {
    X[i] = rnd(900, -900)
    Y[i] = rnd(400, -400)
    Z[i] = rnd(500, -500)
    SIZE[i] = rnd(2.7, 1.2)
    PULL[i] = rnd(75, 28)
  }
  let W = 0
  let H = 0
  let R = 100
  let mx = 0
  let my = 0
  let narrow = false
  let glyph: string | null = null
  let nextGlyph = ""
  const comets = new Map<string, Comet>()
  let blasts: Spark[] = []
  let shocks: { x: number; y: number; f: number }[] = []

  function measure() {
    const r = band.getBoundingClientRect()
    if (!r.width) return
    const d = Math.min(2, devicePixelRatio || 1)
    W = r.width
    H = r.height
    canvas.width = Math.round(W * d)
    canvas.height = Math.round(H * d)
    gl.viewport(0, 0, canvas.width, canvas.height)
    narrow = W < 860
    const room = narrow ? 230 : H
    R = Math.min(room * 0.36, W * 0.16)
    mx = narrow ? W / 2 : W * 0.745
    my = narrow ? H - room / 2 : H * 0.5
    gl.uniform2f(uRes, W, H)
    gl.uniform2f(uMid, mx, my)
    gl.uniform1f(uDpr, d)
    aim()
  }

  /** Gives every point a target inside the glyph, or on the sea when there is none. */
  function aim() {
    if (glyph === null) return
    const sheet = glyph === "" ? null : document.createElement("canvas")
    const g = sheet?.getContext("2d", { willReadFrequently: true })
    if (!sheet || !g) {
      for (let i = 0; i < N; i++) {
        TX[i] = rnd(W * 1.1, -W * 1.1)
        TZ[i] = rnd(700, -330)
        TY[i] = 0
      }
      return
    }
    sheet.width = 420
    sheet.height = 300
    g.font = "700 300px 'Geist Variable', system-ui, sans-serif"
    g.textAlign = "center"
    const m = g.measureText(glyph)
    const k = Math.min(1, 400 / m.width)
    g.setTransform(k, 0, 0, k, 210, 150 + (m.actualBoundingBoxAscent * k) / 2)
    g.fillText(glyph, 0, 0)
    const px = g.getImageData(0, 0, 420, 300).data
    const on: number[] = []
    for (let i = 0; i < 420 * 300; i++) if (px[i * 4 + 3] > 130) on.push(i)
    if (!on.length) return
    const s = (R * 2) / 215
    for (let i = 0; i < N; i++) {
      const q = on[Math.floor(rnd(on.length))]
      TX[i] = ((q % 420) + rnd() - 210) * s
      TY[i] = (Math.floor(q / 420) + rnd() - 150) * s
      TZ[i] = rnd(R * 0.2, -R * 0.2)
    }
  }

  function show(next: string) {
    if (glyph === next) return
    glyph = next
    aim()
    if (calm()) return
    const v = next ? 420 : 160
    for (let i = 0; i < N; i++) {
      const a = rnd(TAU)
      const b = rnd(v)
      VX[i] += Math.cos(a) * b
      VY[i] += Math.sin(a) * b
      VZ[i] += rnd(v, -v)
    }
  }

  let ink: Rgb = [1, 1, 1]
  let gold: Rgb = [1, 0.9, 0.5]
  let alarm: Rgb = [1, 1, 1]
  function readColors() {
    const s = getComputedStyle(canvas)
    ink = rgb(s.color)
    gold = rgb(s.caretColor)
    alarm = rgb(s.columnRuleColor)
  }

  // ---------- comets ----------
  function orbit(c: Comet, a: number, m = 1): Vec {
    const r = R * (1.42 + c.slot * 0.125) * m
    const y = R * (0.34 + (c.slot % 3) * 0.22) * m * (c.slot % 2 ? -1 : 1)
    return [Math.cos(a) * r, Math.sin(a) * y + Math.cos(a) * y * 0.35, Math.sin(a) * r * 0.9]
  }

  function burst(p: Vec, c: Rgb, n: number, v: number) {
    for (let i = 0; i < n; i++) {
      const a = rnd(TAU)
      const b = Math.acos(rnd(1, -1))
      const s = rnd(v, 30)
      const life = rnd(1.3, 0.4)
      blasts.push({ x: p[0], y: p[1], z: p[2], vx: Math.cos(a) * Math.sin(b) * s, vy: Math.cos(b) * s, vz: Math.sin(a) * Math.sin(b) * s, life, max: life, c })
    }
  }

  const diving = () => [...comets.values()].some((c) => c.dive > 0)

  function sync(next: string, jobs: SkyJob[], finished: (id: string) => boolean) {
    const ids = new Set(jobs.map((j) => j.id))
    const animate = !calm() && visible && !document.hidden
    for (const [id, c] of comets) {
      if (ids.has(id) || c.dive) continue
      if (animate && finished(id)) {
        c.dive = 0.001
        continue
      }
      if (animate) burst(orbit(c, c.a), alarm, 150, 330)
      comets.delete(id)
    }
    for (const j of jobs) {
      const known = comets.get(j.id)
      if (known) {
        Object.assign(known, j)
        continue
      }
      const used = new Set([...comets.values()].map((c) => c.slot))
      let slot = 0
      while (used.has(slot)) slot++
      comets.set(j.id, { ...j, slot, a: slot * 2.4 + rnd(0.4), w: 0, far: 3.4, flare: animate ? 1 : 0, dive: 0, tip: false })
    }
    nextGlyph = next
    // The number changes when the finished comet lands in it.
    if (!diving() || !animate) show(next)
    readColors()
    wake()
  }

  // ---------- pointer ----------
  const stop = new AbortController()
  const on = { signal: stop.signal }
  const pointer = { x: 1e4, y: 1e4, on: false }
  let hotId: string | null = null
  let yaw = 0
  let pitch = 0
  let heads: (SkyJob & { x: number; y: number })[] = []
  function track(e: MouseEvent) {
    const r = band.getBoundingClientRect()
    pointer.x = e.clientX - r.left - mx
    pointer.y = e.clientY - r.top - my
  }
  function near() {
    let best: (typeof heads)[number] | null = null
    let d = 26
    for (const h of heads) {
      const q = Math.hypot(h.x - pointer.x, h.y - pointer.y)
      if (q < d) {
        d = q
        best = h
      }
    }
    return best
  }
  band.addEventListener("pointermove", (e) => { track(e); pointer.on = true }, on)
  band.addEventListener("pointerleave", () => { pointer.on = false; pointer.x = pointer.y = 1e4 }, on)
  band.addEventListener("click", (e) => {
    if ((e.target as Element).closest("button,a")) return
    track(e)
    const h = near()
    if (h) onOpen(h.id)
    else if (!calm()) shocks.push({ x: pointer.x, y: pointer.y, f: 900 })
  }, on)

  // ---------- frame ----------
  let visible = true
  let raf = 0
  let last = 0
  let T = 0

  function drawComets(dt: number, still: boolean, front: (() => void)[]) {
    heads = []
    for (const [id, c] of comets) {
      c.w += ((c.stuck ? 0 : 0.34 + (c.slot % 4) * 0.07) - c.w) * Math.min(1, dt * 2)
      c.a += c.w * dt * (c.dive ? 7 : 1)
      c.far = still ? 1 : c.far + (1 - c.far) * Math.min(1, dt * 2.6)
      c.flare = Math.max(0, c.flare - dt * 0.9)
      if (c.dive) {
        c.dive += dt / 0.95
        if (c.dive >= 1 || still) {
          comets.delete(id)
          if (!still) {
            burst([0, 0, 0], gold, 320, 520)
            shocks.push({ x: 0, y: 0, f: 1500 })
          }
          if (!diving()) show(nextGlyph)
          continue
        }
      }
      const m = c.far * (c.dive ? 1 - c.dive ** 3 : 1)
      const lit = hotId === id || c.tip
      const color = c.stuck ? alarm : gold
      // Points behind the number are drawn now, points in front of it afterwards.
      const draw = (p: Vec, size: number, k: Rgb, alpha: number) => {
        if (p[2] > 0) put(...p, size, k, alpha)
        else front.push(() => put(...p, size, k, alpha))
      }
      const rail = 84
      for (let i = 0; i < rail; i++) draw(orbit(c, c.a - (i / rail) * TAU, m), 1.5, ink, lit ? 0.6 : 0.22)
      const tail = Math.max(5, Math.round(150 * c.frac))
      for (let i = tail; i >= 0; i--) {
        const f = 1 - i / (tail + 1)
        draw(orbit(c, c.a - (i / 150) * TAU, m), 1.8 + f * f * (lit ? 6 : 3.6), color, 0.3 + 0.7 * f)
      }
      const h = orbit(c, c.a, m)
      const blink = c.stuck && !still ? 0.75 + 0.25 * Math.sin(T * 5) : 1
      const glow = (lit ? 15 : 10) + c.flare * 14
      draw(h, glow * 2.2, color, 0.16 * blink)
      draw(h, glow, color, blink)
      const k = 900 / (900 + h[2])
      heads.push({ id, title: c.title, frac: c.frac, stuck: c.stuck, x: h[0] * k, y: h[1] * k })
    }
  }

  function drawNumber(dt: number, still: boolean) {
    const sea = glyph === ""
    const shiver = glyph === "!" && !still
    const px = pointer.on ? clamp(pointer.x / 500, -1, 1) : 0
    const py = pointer.on ? clamp(pointer.y / 200, -1, 1) : 0
    const toYaw = still ? -0.35 : Math.sin(T * 0.45) * 0.42 + px * 0.5
    const toPitch = still ? 0.08 : Math.sin(T * 0.31) * 0.1 - py * 0.25
    const ease = still ? 1 : dt * 3
    yaw += (toYaw - yaw) * ease
    pitch += (toPitch - pitch) * ease
    const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)]
    const waves = shocks
    shocks = []
    for (let i = 0; i < N; i++) {
      let gx = TX[i]
      let gy = TY[i]
      const gz = TZ[i]
      if (sea) gy = H * 0.16 + Math.sin(gx * 0.008 + T * 0.8) * 17 + Math.sin(gz * 0.011 - T * 0.6 + gx * 0.003) * 15
      else if (shiver) {
        gx += Math.sin(T * 41 + i) * 1.7
        gy += Math.cos(T * 37 + i * 2) * 1.7
      }
      if (still) {
        X[i] = gx
        Y[i] = gy
        Z[i] = gz
      } else {
        const dx = X[i] - pointer.x
        const dy = Y[i] - pointer.y
        const d2 = dx * dx + dy * dy
        const k = sea ? PULL[i] * 0.35 : PULL[i]
        const drag = 2 * Math.sqrt(k) * 0.62
        let ax = (gx - X[i]) * k
        let ay = (gy - Y[i]) * k
        let az = (gz - Z[i]) * k
        if (d2 < REPEL) {
          const f = ((1 - d2 / REPEL) * 5200) / (Math.sqrt(d2) + 1)
          ax += dx * f
          ay += dy * f
          az -= 2600 * (1 - d2 / REPEL)
        }
        for (const s of waves) {
          const ex = X[i] - s.x
          const ey = Y[i] - s.y
          const e = Math.hypot(ex, ey) + 12
          const v = s.f * Math.exp(-e / 170)
          VX[i] += (ex / e) * v
          VY[i] += (ey / e) * v
          VZ[i] += rnd(v, -v)
        }
        VX[i] += (ax - VX[i] * drag) * dt
        VY[i] += (ay - VY[i] * drag) * dt
        VZ[i] += (az - VZ[i] * drag) * dt
        X[i] += VX[i] * dt
        Y[i] += VY[i] * dt
        Z[i] += VZ[i] * dt
      }
      if (sea) {
        // Fades out towards the headline so the text keeps its contrast.
        const fade = narrow ? 1 : clamp(((X[i] + mx) / W - 0.36) * 5, 0, 1)
        put(X[i], Y[i], Z[i], SIZE[i], ink, (0.55 - Z[i] * 0.0006) * fade)
      } else {
        const z = Z[i] * cy - X[i] * sy
        put(X[i] * cy + Z[i] * sy, Y[i] * cp - z * sp, z * cp + Y[i] * sp, SIZE[i], ink, Math.max(0.25, 0.82 - z * 0.006))
      }
    }
  }

  function drawTip() {
    const o = pointer.on ? near() : null
    for (const [id, c] of comets) c.tip = o?.id === id
    band.style.cursor = o ? "pointer" : ""
    tip.hidden = !o
    if (!o) return
    tip.textContent = `${o.title}, ${o.stuck ? "no output" : `${Math.round(o.frac * 100)}% of its time`}`
    const x = clamp(mx + o.x - tip.offsetWidth / 2, 8, Math.max(8, W - tip.offsetWidth - 8))
    tip.style.transform = `translate(${x}px,${my + o.y + 16}px)`
  }

  function frame(t: number) {
    raf = 0
    const still = calm()
    if (t - last > 200) last = t - 16
    const dt = still ? 0 : Math.min(0.033, (t - last) / 1000)
    last = t
    T += dt
    count = 0
    const front: (() => void)[] = []
    drawComets(dt, still, front)
    drawNumber(dt, still)
    for (const f of front) f()
    blasts = blasts.filter((b) => (b.life -= dt) > 0)
    for (const b of blasts) {
      const k = 1 - 2 * dt
      b.vx *= k
      b.vy *= k
      b.vz *= k
      b.x += b.vx * dt
      b.y += b.vy * dt
      b.z += b.vz * dt
      put(b.x, b.y, b.z, 1 + (4 * b.life) / b.max, b.c, b.life / b.max)
    }
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, count * 8))
    gl.drawArrays(gl.POINTS, 0, count)
    drawTip()
    if (!still) wake()
  }

  function wake() {
    if (raf || !visible || document.hidden || !W || stop.signal.aborted) return
    raf = requestAnimationFrame(frame)
  }

  const seen = new IntersectionObserver((entries) => {
    visible = entries[entries.length - 1].isIntersecting
    wake()
  })
  seen.observe(band)
  const size = new ResizeObserver(() => {
    const r = band.getBoundingClientRect()
    if (Math.abs(r.width - W) > 1 || Math.abs(r.height - H) > 1) {
      measure()
      wake()
    }
  })
  size.observe(band)
  document.addEventListener("visibilitychange", wake, on)
  window.matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", wake, on)
  canvas.addEventListener("webglcontextlost", () => { canvas.hidden = true; visible = false; seen.disconnect() }, on)
  document.fonts?.load("700 300px 'Geist Variable'", "0123456789!").then(() => { aim(); wake() }, () => {})
  measure()

  return {
    sync,
    pulse(id) {
      const c = comets.get(id)
      if (c) c.flare = 1
    },
    hot(id) {
      hotId = id
    },
    destroy() {
      stop.abort()
      cancelAnimationFrame(raf)
      seen.disconnect()
      size.disconnect()
      band.style.cursor = ""
    },
  }
}
