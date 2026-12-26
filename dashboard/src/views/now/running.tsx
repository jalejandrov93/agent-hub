import * as React from "react"
import { Piece } from "@/components/crew/crew"
import { calm, dust, sparks, stage, tipOf } from "@/components/fx"
import { JobDetail } from "@/components/job/JobDetail"
import { HoldButton } from "@/components/reactbits/HoldButton"
import { toast } from "@/components/ui/toast"
import { axisFor, clock, providerName, span, type LiveJob } from "@/lib/hub"
import { useCancelJobMutation } from "@/lib/queries"
import { useHub } from "./hub-context"

const MIN = 60_000
const minutes = (ms: number) => Math.round(ms / MIN)
const colorOf = (el: Element | null) => (el ? getComputedStyle(el).backgroundColor : "")

export function CancelButton({ job }: { job: LiveJob }) {
  const cancel = useCancelJobMutation()

  /** The row turns to dust while the hub stops the job, and comes back if it could not. */
  function run() {
    const row = document.querySelector<HTMLElement>(`[data-row="${CSS.escape(job.id)}"]`)
    let wipe: Animation | undefined
    if (row && !calm()) {
      dust(row.getBoundingClientRect(), [colorOf(row.querySelector(".fil")), getComputedStyle(row).color])
      wipe = row.animate([{ clipPath: "inset(0 0 0 0)" }, { clipPath: "inset(0 0 0 100%)" }], { duration: 640, fill: "forwards" })
    }
    cancel.mutate(job.id, {
      onSuccess: () => toast.add({ title: "Job canceled", type: "success" }),
      onError: (error) => {
        wipe?.cancel()
        toast.add({ title: "Could not cancel the job", description: String(error), type: "error" })
      },
    })
  }

  return (
    <HoldButton
      size="sm"
      radius={7}
      holdTime={1200}
      disabled={cancel.isPending || cancel.isSuccess}
      onHold={run}
      backgroundColor="var(--bg)"
      fillColor="var(--badfill)"
      textColor="var(--bad)"
      fillTextColor="var(--onbad)"
      className="hold"
    >
      Cancel<span className="sr-only"> {job.title}</span>
    </HoldButton>
  )
}

function Lane({ job, max }: { job: LiveJob; max: number }) {
  if (job.queued) return <div className="lane" />
  const at = (ms: number) => `${Math.min(100, (ms / max) * 100)}%`
  const loud = job.elapsed - (job.quietFor ?? 0)
  const parts = [job.limit ? `Limit ${minutes(job.limit)} minutes` : "No time limit", job.usual ? `usually ${span(job.usual)}` : ""]
  return (
    <div className="lane" role="img" aria-label={parts.filter(Boolean).join(", ")}>
      {job.limit ? <div className="cap" style={{ width: at(job.limit) }} /> : null}
      <div className="fil" style={{ width: at(loud) }}>
        {/* One pass of light per real output. Adapted from React Bits (ShinyText). */}
        {job.lastOutput ? <i key={job.lastOutput} className="shine" /> : null}
      </div>
      {job.quietFor ? <div className="sil" style={{ left: at(loud), width: `calc(${at(job.elapsed)} - ${at(loud)})` }} /> : null}
      {job.usual ? <u style={{ left: at(job.usual) }} /> : null}
    </div>
  )
}

function JobRow({ job, i, max }: { job: LiveJob; i: number; max: number }) {
  const { open, toggle, now } = useHub()
  const expanded = open.has(job.id)
  const last = job.lastOutput === null ? "None yet" : now - job.lastOutput < MIN ? "Under a minute ago" : `${span(now - job.lastOutput)} ago`

  function light(e: React.PointerEvent<HTMLDivElement>) {
    stage.sky?.hot(job.id)
    const r = e.currentTarget.getBoundingClientRect()
    e.currentTarget.style.setProperty("--x", `${e.clientX - r.left}px`)
    e.currentTarget.style.setProperty("--y", `${e.clientY - r.top}px`)
  }

  return (
    <article className={`job ${job.queued ? "queued" : ""} ${job.quietFor !== null ? "stuck" : ""}`} data-row={job.id} style={{ "--i": i } as React.CSSProperties}>
      <div className="row" onPointerMove={light} onPointerLeave={() => stage.sky?.hot(null)}>
        <div className="who">
          <Piece agent={job.job.agent} />
          <button type="button" className="ttl" onClick={() => toggle(job.id)} aria-expanded={expanded}>{job.title}</button>
          <p className="meta">{[job.project, providerName(job.job.agent)].filter(Boolean).join(" · ")}</p>
        </div>
        <Lane job={job} max={max} />
        <div className="time">
          {job.queued ? <small>Queued</small> : clock(job.elapsed)}
          {!job.queued && job.limit ? <small>of {minutes(job.limit)} min</small> : null}
        </div>
        <CancelButton job={job} />
      </div>
      {expanded ? (
        <JobDetail job={job.job} extra={job.queued ? null : <><dt>Last output</dt><dd className={job.quietFor !== null ? "bad" : undefined}>{last}</dd></>} />
      ) : null}
    </article>
  )
}

export function Running() {
  const { live, ready } = useHub()
  const root = React.useRef<HTMLElement>(null)
  const { max, ticks } = axisFor(live)
  const hours = max >= 180 * MIN

  // A thin stream of sparks leaves the tip of every working bar.
  const working = live.some((j) => !j.queued && j.quietFor === null)
  React.useEffect(() => {
    if (!working || calm()) return
    const id = setInterval(() => {
      if (document.hidden) return
      for (const fil of root.current?.querySelectorAll(".job:not(.stuck) .fil") ?? []) {
        const tip = Math.random() < 0.5 ? tipOf(fil) : null
        if (tip) sparks(...tip, 1, colorOf(fil), 25)
      }
    }, 260)
    return () => clearInterval(id)
  }, [working])

  const legend = [
    live.some((j) => j.limit) ? "Pale bar: time limit." : "",
    live.some((j) => j.usual) ? "Mark: usual finish for this kind of job." : "",
    live.some((j) => j.quietFor !== null) ? "Stripes: no output." : "",
  ].filter(Boolean).join(" ")

  return (
    <section ref={root} aria-labelledby="h-run">
      <div className="head">
        <h2 id="h-run">Running</h2>
        {legend ? <p>{legend}</p> : null}
      </div>
      {live.length > 0 ? (
        <>
          <div className="axis" aria-hidden="true">
            <div>
              {ticks.map((t, i) => {
                const n = hours ? t / (60 * MIN) : t / MIN
                return <span key={t} style={{ left: `${(t / max) * 100}%` }}>{n}{i === ticks.length - 1 ? (hours ? " h" : " min") : ""}</span>
              })}
            </div>
          </div>
          {live.map((j, i) => <JobRow key={j.id} job={j} i={i} max={max} />)}
        </>
      ) : ready ? (
        <div className="empty">
          <b>No jobs right now</b>
          Jobs show up here as soon as Claude or the agent-hub command hands one to an agent.
        </div>
      ) : null}
    </section>
  )
}
