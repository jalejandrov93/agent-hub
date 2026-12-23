import * as React from "react"
import { Link } from "@tanstack/react-router"
import { CircleHelp, FileDiff, TriangleAlert, X } from "lucide-react"
import { toast } from "@/components/ui/toast"
import { plural, span } from "@/lib/hub"
import { useDecideProposalMutation, useRefreshAgentsMutation } from "@/lib/queries"
import { useHub } from "./hub-context"
import { CancelButton } from "./running"

function Need({ icon: Icon, tone, title, children, actions, more }: {
  icon: typeof X
  tone?: string
  title: string
  children?: React.ReactNode
  actions: React.ReactNode
  more?: React.ReactNode
}) {
  return (
    <li className="need">
      <Icon className={tone} aria-hidden="true" />
      <div>
        <b>{title}</b>
        <p className="dim">{children}</p>
      </div>
      <div className="acts">{actions}</div>
      {more ? <div className="more">{more}</div> : null}
    </li>
  )
}

function copy(path: string) {
  const blocked = () => toast.add({ title: "Copy was blocked", description: path, type: "error" })
  if (!navigator.clipboard) return blocked()
  navigator.clipboard.writeText(path).then(() => toast.add({ title: "Path copied", type: "success" }), blocked)
}

function HeldWork() {
  const { held, now } = useHub()
  const [open, setOpen] = React.useState(false)
  return (
    <Need
      icon={FileDiff}
      title={`${plural(held.length, "finished job")} kept changes that were not applied`}
      actions={<button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"} list</button>}
      more={open ? (
        <ul className="held">
          {held.map((h) => (
            <li key={h.id}>
              <span>{h.title}<small>{[h.project, `${span(now - h.end)} ago`].filter(Boolean).join(" · ")}</small></span>
              <button type="button" className="btn" onClick={() => copy(h.path)}>Copy patch path<span className="sr-only"> of {h.title}</span></button>
            </li>
          ))}
        </ul>
      ) : null}
    >
      The hub saved each one as a patch file, and that may be the only copy.
    </Need>
  )
}

export function Needs() {
  const { live, providers, proposals, learnings, held, reveal } = useHub()
  const recheck = useRefreshAgentsMutation()
  const decide = useDecideProposalMutation()
  const quiet = live.filter((j) => j.quietFor !== null)
  const down = providers.filter((p) => p.status === "down")
  const [proposal] = proposals
  if (!quiet.length && !down.length && !proposal && !learnings && !held.length) return null

  const answer = (decision: "accept" | "reject") =>
    decide.mutate({ id: proposal.id, decision }, {
      onSuccess: () => toast.add({ title: decision === "accept" ? "Accepted" : "Declined", type: "success" }),
      onError: (error) => toast.add({ title: "Could not save your answer", description: String(error), type: "error" }),
    })

  return (
    <section className="needs" aria-labelledby="h-needs">
      <h2 id="h-needs">Needs you</h2>
      <ul>
        {quiet.map((j) => (
          <Need
            key={j.id}
            icon={TriangleAlert}
            tone="bad"
            title={`“${j.title}” has gone quiet`}
            actions={<><button type="button" className="btn" onClick={() => reveal(j.id)}>Show job</button><CancelButton job={j} /></>}
          >
            No output for {span(j.quietFor ?? 0)}.
          </Need>
        ))}
        {down.map((p) => (
          <Need
            key={p.id}
            icon={X}
            tone="bad"
            title={`${p.name} cannot take jobs`}
            actions={
              <button
                type="button"
                className="btn"
                disabled={recheck.isPending}
                onClick={() => recheck.mutate({ agent: p.id }, { onError: (error) => toast.add({ title: "Check failed", description: String(error), type: "error" }) })}
              >
                {recheck.isPending ? "Checking…" : "Check again"}
              </button>
            }
          >
            {p.reason ?? "None of its models answered the last check."}
          </Need>
        ))}
        {proposal ? (
          <Need
            icon={CircleHelp}
            title={`Change who gets ${proposal.taskType.replaceAll("-", " ")} jobs?`}
            actions={
              <>
                <button type="button" className="btn go" disabled={decide.isPending} onClick={() => answer("accept")}>Accept</button>
                <button type="button" className="btn" disabled={decide.isPending} onClick={() => answer("reject")}>Decline</button>
              </>
            }
          >
            {proposal.reason}{" "}
            <Link to="/approvals">{proposals.length > 1 ? `See all ${proposals.length} suggestions` : "See the evidence"}</Link>
          </Need>
        ) : null}
        {learnings ? (
          <Need
            icon={CircleHelp}
            title={`${plural(learnings, "learning")} to review`}
            actions={<Link className="btn" to="/approvals" search={{ tab: "learnings" }}>Review</Link>}
          >
            Notes from past jobs. An approved one is added to the prompts of similar jobs.
          </Need>
        ) : null}
        {held.length ? <HeldWork /> : null}
      </ul>
    </section>
  )
}
