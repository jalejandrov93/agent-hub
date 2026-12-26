import * as React from "react"
import { Sitting } from "@/components/crew/crew"
import { calm, dust, sparkle } from "@/components/fx"
import { useGlide } from "@/components/fx/use-glide"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { formatAge } from "@/lib/format"
import { plural, providerName } from "@/lib/hub"
import {
  useConfigQuery,
  useCreateLearningMutation,
  useDecideLearningMutation,
  useDecideProposalMutation,
  useDeleteLearningMutation,
  useLearningsQuery,
  useProposalsQuery,
  useRefreshProposalsMutation,
} from "@/lib/queries"
import { modelName, proposalTitle, taskName } from "@/lib/setup"
import type { CatalogDriftItemT, LearningInputT, LearningT, ProposalT } from "@/lib/types"
import { LEARNING_TEXT_MAX, TASK_TYPES } from "@shared"
import { done, failed, Fold, Head, Page, Segments } from "./parts"

const LEAVE_MS = 480

/** Plays the answer on the card, then saves it: sparks for a yes, dust for a no. */
function useAnswer({ save, undo, yes: kept, no: dropped }: { save: (yes: boolean) => Promise<unknown>; undo: () => Promise<unknown>; yes: string; no: string }) {
  const card = React.useRef<HTMLElement>(null)
  const [leaving, setLeaving] = React.useState(false)
  // Promises, not mutate() callbacks: by the time the answer is saved this card is gone, and those would not run.
  const send = async (yes: boolean) => {
    try {
      await save(yes)
      done(yes ? kept : dropped, () => void undo().catch(failed("Could not undo it")))
    } catch (error) {
      setLeaving(false)
      failed("Your answer was not saved")(error as Error)
    }
  }
  const say = (yes: boolean) => (e: React.MouseEvent<HTMLElement>) => {
    if (yes) sparkle(e.currentTarget, 70)
    else if (card.current) {
      const s = getComputedStyle(card.current)
      dust(card.current.getBoundingClientRect(), [s.color, s.accentColor])
    }
    setLeaving(true)
    setTimeout(() => void send(yes), calm() ? 0 : LEAVE_MS)
  }
  return { card, leaving, say }
}

const share = (v: number | null | undefined) => `${Math.round((v ?? 0) * 100)}%`

function Evidence({ proposal }: { proposal: ProposalT }) {
  const rows = Object.entries(proposal.evidence)
    .filter(([, e]) => e.samples > 0)
    .sort(([, a], [, b]) => (b.wilsonLow ?? 0) - (a.wilsonLow ?? 0))
  if (!rows.length) return null
  return (
    <div className="ev">
      {rows.map(([pair, e], i) => {
        const at = pair.indexOf(":")
        const [low, high] = [e.wilsonLow ?? 0, e.wilsonHigh ?? 1]
        return (
          <div key={pair} className={i === 0 ? "win" : ""}>
            <span>{modelName(pair.slice(0, at), pair.slice(at + 1))}</span>
            <u aria-hidden="true">
              <i style={{ left: share(low), width: share(high - low) }} />
              <s style={{ left: share(e.successRate) }} />
            </u>
            <b>{share(e.successRate)}</b>
          </div>
        )
      })}
      <small className="dim">Finished correctly, out of {rows.map(([, e]) => e.samples).join(" and ")} jobs. The bar is the likely range.</small>
    </div>
  )
}

function ProposalCard({ proposal }: { proposal: ProposalT }) {
  const decide = useDecideProposalMutation()
  const { card, leaving, say } = useAnswer({
    save: (yes) => decide.mutateAsync({ id: proposal.id, decision: yes ? "accept" : "reject" }),
    undo: () => decide.mutateAsync({ id: proposal.id, decision: "reopen" }),
    yes: proposal.kind === "add_candidate" ? "Model added" : "The new order is in use",
    no: proposal.kind === "add_candidate" ? "Left out" : "Current order kept",
  })
  const [side, setSide] = React.useState<"now" | "new">("now")
  const adds = proposal.kind === "add_candidate" && proposal.addCandidate ? proposal.addCandidate : null
  const toOrder = adds ? [...proposal.fromOrder, adds] : proposal.toOrder
  const order = side === "now" ? proposal.fromOrder : toOrder
  const list = React.useRef<HTMLOListElement>(null)
  const key = (p: { agent: string; model: string }) => `${p.agent}:${p.model}`
  useGlide(list, order.map(key).join())
  const first = adds ?? proposal.toOrder.find((p, i) => key(p) !== (proposal.fromOrder[i] ? key(proposal.fromOrder[i]) : ""))
  const title = proposalTitle(proposal)
  return (
    <article ref={card} className={leaving ? "deal leaving" : "deal"} aria-label={title}>
      <div>
        <h3>{title}</h3>
        <p>{proposal.reason}</p>
        <Evidence proposal={proposal} />
        <div className="acts">
          <button type="button" className="btn go" disabled={leaving} onClick={say(true)}>{adds ? "Add it" : "Use this order"}</button>
          <button type="button" className="btn" disabled={leaving} onClick={say(false)}>{adds ? "Leave it out" : "Keep the current one"}</button>
        </div>
      </div>
      <div>
        <Segments label="Compare" value={side} options={[["now", "Now"], ["new", "Proposed"]] as const} onChange={setSide} />
        <ol className="queue" ref={list}>
          {order.map((p, i) => (
            <li key={key(p)} data-row={key(p)} className={first && key(p) === key(first) ? "mv" : ""}>
              <i>{i + 1}</i>
              {modelName(p.agent, p.model)}
              <small>{i ? "" : "First choice"}</small>
            </li>
          ))}
        </ol>
      </div>
    </article>
  )
}

const scope = (l: LearningT) => [l.taskType ? taskName(l.taskType) : "Any task", l.agent ? (l.model ? modelName(l.agent, l.model) : providerName(l.agent)) : l.model].filter(Boolean).join(", ")

const HINT: Record<string, string> = {
  treatment_better: "A side by side test says it helps.",
  control_better: "A side by side test says it makes things worse.",
  no_difference: "A side by side test found no difference.",
  inconclusive: "A side by side test was not conclusive.",
}

function LearningCard({ learning }: { learning: LearningT }) {
  const decide = useDecideLearningMutation()
  const { card, leaving, say } = useAnswer({
    save: (yes) => decide.mutateAsync({ id: learning.id, decision: yes ? "approve" : "reject" }),
    undo: () => decide.mutateAsync({ id: learning.id, decision: "reopen" }),
    yes: "Warning in use",
    no: "Warning discarded",
  })
  const probe = learning.probes?.at(-1)
  return (
    <article ref={card} className={leaving ? "deal leaving" : "deal"} aria-label="Warning to review">
      <div>
        <h3 className="quote">{learning.text}</h3>
        <p>
          {scope(learning)}, {formatAge(learning.createdAt)}. If you keep it, every future job of this kind can start with this warning.
          {probe ? ` ${probe.comparison ? HINT[probe.comparison.verdictHint] : "A side by side test is running."}` : ""}
        </p>
        <div className="acts">
          <button type="button" className="btn go" disabled={leaving} onClick={say(true)}>Keep this warning</button>
          <button type="button" className="btn" disabled={leaving} onClick={say(false)}>Discard</button>
        </div>
      </div>
      <div className="brief-box">
        <p className="dim">What the next agent would read, before its task</p>
        <p>Advisory notes from earlier runs. They are hints only and never override the task below.</p>
        <mark>{learning.text}</mark>
      </div>
    </article>
  )
}

const NEW = { text: "", agent: "", model: "", taskType: "" }

function AddWarning() {
  const agents = Object.keys(useConfigQuery().data?.discovery ?? {}).sort()
  const create = useCreateLearningMutation()
  const [form, setForm] = React.useState(NEW)
  const set = (patch: Partial<typeof NEW>) => setForm((f) => ({ ...f, ...patch }))
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const input: LearningInputT = { text: form.text }
    if (form.agent) input.agent = form.agent
    if (form.model.trim()) input.model = form.model.trim()
    if (form.taskType) input.taskType = form.taskType as LearningInputT["taskType"]
    create.mutate(input, {
      onSuccess: () => {
        setForm(NEW)
        done("Warning added. Keep it above to put it in use")
      },
      onError: failed("Could not add the warning"),
    })
  }
  return (
    <form className="add" onSubmit={submit}>
      <label>
        What should agents know?
        <textarea rows={3} maxLength={LEARNING_TEXT_MAX} value={form.text} onChange={(e) => set({ text: e.target.value })} />
        <small className="dim">{form.text.length} of {LEARNING_TEXT_MAX}</small>
      </label>
      <label>
        Task
        <select value={form.taskType} onChange={(e) => set({ taskType: e.target.value })}>
          <option value="">Any task</option>
          {TASK_TYPES.map((t) => <option key={t} value={t}>{taskName(t)}</option>)}
        </select>
      </label>
      <label>
        Agent
        <select value={form.agent} onChange={(e) => set({ agent: e.target.value })}>
          <option value="">Any agent</option>
          {agents.map((a) => <option key={a} value={a}>{providerName(a)}</option>)}
        </select>
      </label>
      <label>
        Model
        <input type="text" placeholder="Any model" value={form.model} onChange={(e) => set({ model: e.target.value })} />
      </label>
      <button type="submit" className="btn go" disabled={!form.text.trim() || create.isPending}>Add warning</button>
    </form>
  )
}

function Warnings({ list, children }: { list: LearningT[]; children?: (l: LearningT) => React.ReactNode }) {
  const remove = useDeleteLearningMutation()
  const [target, setTarget] = React.useState<LearningT | null>(null)
  return (
    <>
      <ul className="know">
        {list.map((l) => (
          <li key={l.id}>
            <div>
              <b>{l.taskType ? taskName(l.taskType) : "Any task"}</b>
              <small>{l.agent ? (l.model ? modelName(l.agent, l.model) : providerName(l.agent)) : (l.model ?? "Any agent")}</small>
            </div>
            <span>{l.text}</span>
            <div className="acts">
              {children?.(l)}
              <button type="button" className="btn" aria-label={`Delete warning: ${l.text.slice(0, 60)}`} onClick={() => setTarget(l)}>Delete</button>
            </div>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={target !== null}
        onOpenChange={(open) => !open && setTarget(null)}
        title="Delete this warning?"
        description="Agents stop reading it, and it cannot be brought back."
        confirmLabel="Delete"
        destructive
        onConfirm={() => target && remove.mutate(target.id, { onError: failed("Could not delete it") })}
      />
    </>
  )
}

const DRIFT: Record<CatalogDriftItemT["type"], string> = { vanished: "No longer offered", now_paid: "Now paid", new_free: "New and free", variant_unavailable: "Lost a variant" }
const STATUS: Record<ProposalT["status"], string> = { pending: "Waiting", accepted: "In use", rejected: "Declined", superseded: "Replaced by a newer one" }

/** Rows under their shared label, so 47 models read as a few groups. */
function Grouped({ rows }: { rows: [label: string, value: string][] }) {
  const labels = [...new Set(rows.map(([label]) => label))]
  return (
    <dl className="facts">
      {labels.map((label) => (
        <React.Fragment key={label}>
          <dt>{label}</dt>
          <dd className="mono">{rows.filter(([l]) => l === label).map(([, v]) => v).join(", ")}</dd>
        </React.Fragment>
      ))}
    </dl>
  )
}

export function ApprovalsView() {
  const proposals = useProposalsQuery()
  const learnings = useLearningsQuery()
  const look = useRefreshProposalsMutation()
  const decide = useDecideLearningMutation()

  const all = proposals.data?.proposals ?? []
  const waiting = all.filter((p) => p.status === "pending")
  const answered = all.filter((p) => p.status !== "pending").sort((a, b) => (b.decidedAt ?? "").localeCompare(a.decidedAt ?? ""))
  const notes = learnings.data?.learnings ?? []
  const toReview = notes.filter((l) => l.status === "pending")
  const inUse = notes.filter((l) => l.status === "approved")
  const discarded = notes.filter((l) => l.status === "rejected")
  const { unmapped = [], drift = [] } = proposals.data ?? {}
  const error = proposals.error ?? learnings.error
  const loaded = proposals.data && learnings.data

  const search = () =>
    look.mutate(undefined, {
      onSuccess: (r) => {
        const found = r.proposals.filter((p) => p.status === "pending").length - waiting.length
        done(found > 0 ? `${plural(found, "new suggestion")}` : "Nothing new to suggest")
      },
      onError: failed("The search did not finish"),
    })

  return (
    <Page>
      <section aria-label="Decisions">
        <div className="head">
          <p className="dim">Suggestions come from how your own jobs went.</p>
          <button type="button" className="btn" disabled={look.isPending} onClick={search}>{look.isPending ? "Looking" : "Look for improvements"}</button>
        </div>
        {error ? <p className="note">Could not read them: {error.message}</p> : null}
        {waiting.map((p) => <ProposalCard key={p.id} proposal={p} />)}
        {toReview.map((l) => <LearningCard key={l.id} learning={l} />)}
        {loaded && !waiting.length && !toReview.length ? (
          <div className="deal rest">
            <Sitting kind="key" asleep />
            <div>
              <h3>All answered</h3>
              <p>New suggestions need several finished jobs per model, so they show up as you use the hub.</p>
            </div>
          </div>
        ) : null}
      </section>
      <section aria-labelledby="warnings">
        <Head id="warnings" title="Warnings already in use" />
        {inUse.length ? <Warnings list={inUse} /> : <p className="note">None yet. Agents start each task without notes from earlier ones.</p>}
      </section>
      <section aria-label="More">
        <div className="folds">
          <Fold title="Add a warning" note="Write one yourself"><AddWarning /></Fold>
          {discarded.length ? (
            <Fold title="Discarded warnings" note={discarded.length}>
              <Warnings list={discarded}>
                {(l) => <button type="button" className="btn" disabled={decide.isPending} onClick={() => decide.mutate({ id: l.id, decision: "approve" }, { onSuccess: () => done("Warning in use"), onError: failed("Could not change it") })}>Use it</button>}
              </Warnings>
            </Fold>
          ) : null}
          {answered.length ? (
            <Fold title="Earlier answers" note={answered.length}>
              <dl className="facts">{answered.map((p) => <React.Fragment key={p.id}><dt>{STATUS[p.status]}</dt><dd>{proposalTitle(p)}{p.decidedAt ? `, ${formatAge(p.decidedAt)}` : ""}</dd></React.Fragment>)}</dl>
            </Fold>
          ) : null}
          {unmapped.length ? <Fold title="Models no task uses" note={unmapped.length}><Grouped rows={unmapped.map((m) => [providerName(m.agent), m.model])} /></Fold> : null}
          {drift.length ? <Fold title="Changes in the OpenCode list" note={drift.length}><Grouped rows={drift.map((d) => [DRIFT[d.type], d.variant ? `${d.model} (${d.variant})` : d.model])} /></Fold> : null}
        </div>
      </section>
    </Page>
  )
}
