import * as React from "react"
import { wallOf } from "@/lib/crew"
import type { DoneJob } from "@/lib/hub"

/** A job that ended this recently still drops into place. */
const FRESH_MS = 20_000

/** The last 24 hours as pieces: one per finished job, stacked in its hour. */
export function Wall({ done, now }: { done: DoneJob[]; now: number }) {
  const [known] = React.useState(() => new Set(done.map((d) => d.id)))
  const { hours, across } = wallOf(done, now)
  const most = Math.max(...hours.map((h) => h.length))
  const ago = 23 - hours.findLastIndex((h) => h.length === most)
  const label = `Jobs finished in each of the last 24 hours. The busiest had ${most}, ${ago ? `${ago} h ago` : "in the last hour"}.`
  return (
    <>
      <div className="wall" role="img" aria-label={label} style={{ "--across": across } as React.CSSProperties}>
        {hours.map((jobs, i) => (
          <div key={i}>
            {jobs.map((d) => (
              <i key={d.id} data-tone={d.tone} title={`${d.title}: ${d.word}`} className={!known.has(d.id) && now - d.end < FRESH_MS ? "fresh" : undefined} />
            ))}
          </div>
        ))}
      </div>
      <div className="hours" aria-hidden="true">
        <span>24 h ago</span>
        <span>12 h ago</span>
        <span>Now</span>
      </div>
    </>
  )
}

const LEGEND = [["bad", "Stripes: failed."], ["stop", "Outline: canceled."], ["warn", "Hollow amber: no changes."]] as const

/** Names only the marks that are on the wall. */
export const wallLegend = (done: DoneJob[]) => LEGEND.filter(([tone]) => done.some((d) => d.tone === tone)).map(([, words]) => words)
