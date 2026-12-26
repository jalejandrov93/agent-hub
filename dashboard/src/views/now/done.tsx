import * as React from "react"
import { Ban, Check, TriangleAlert, X } from "lucide-react"
import { Piece } from "@/components/crew/crew"
import { JobDetail } from "@/components/job/JobDetail"
import { span, type DoneJob } from "@/lib/hub"
import { useHub } from "./hub-context"
import { Wall, wallLegend } from "./wall"

const FIRST = 5
const ICON = { ok: Check, bad: X, warn: TriangleAlert, stop: Ban }

function DoneRow({ job, i }: { job: DoneJob; i: number }) {
  const { open, toggle, now } = useHub()
  const Icon = ICON[job.tone]
  const loud = job.tone === "bad" || job.tone === "warn" ? job.tone : ""
  const age = now - job.end
  return (
    <article className="fin" data-row={job.id} style={{ "--i": Math.min(i, 8) } as React.CSSProperties}>
      <button type="button" onClick={() => toggle(job.id)} aria-expanded={open.has(job.id)}>
        <Icon className={loud || "dim"} aria-hidden="true" />
        <Piece agent={job.job.agent} />
        <span className="t"><span className="sr-only">{job.word}: </span>{job.title}</span>
        <span className={`r ${loud}`}>{job.note}</span>
        <span className="n d">{job.took < 60_000 ? "under 1 min" : span(job.took)}</span>
        <span className="n">{age < 60_000 ? "just now" : `${span(age).replace(/ h \d+ min/, " h")} ago`}</span>
      </button>
      {open.has(job.id) ? <JobDetail job={job.job} /> : null}
    </article>
  )
}

export function Done() {
  const { done, open, ready, now } = useHub()
  const [all, setAll] = React.useState(false)
  const list = done.filter((d, i) => all || i < FIRST || open.has(d.id))
  const failed = done.filter((d) => d.tone === "bad").length
  return (
    <section aria-labelledby="h-done">
      <div className="head">
        <h2 id="h-done">Last 24 hours</h2>
        {done.length ? <p>{[`${done.length} finished${failed ? `, ${failed} failed` : ""}.`, ...wallLegend(done)].join(" ")}</p> : null}
      </div>
      {done.length ? <Wall done={done} now={now} /> : null}
      {list.map((d, i) => <DoneRow key={d.id} job={d} i={i} />)}
      {done.length > FIRST ? (
        <button type="button" className="btn allb" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${done.length}`}</button>
      ) : null}
      {ready && done.length === 0 ? <div className="empty">Nothing finished in the last 24 hours.</div> : null}
    </section>
  )
}
