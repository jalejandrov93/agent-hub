/** Which OpenCode models the hub may use, and which it tries first. */
import * as React from "react"
import { Check, ChevronDown, ChevronUp, Plus } from "lucide-react"
import { sparkle } from "@/components/fx"
import { useGlide } from "@/components/fx/use-glide"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { useModelPolicyQuery, useSetModelDecisionMutation, useSetModelOrderMutation } from "@/lib/queries"
import { modelName, moved } from "@/lib/setup"
import type { ModelPolicyModelT } from "@/lib/types"
import { failed, Head } from "./parts"

const AGENT = "opencode"
type Pool = ModelPolicyModelT["pool"]
const POOLS: [Pool, title: string, note: string][] = [
  ["free", "Free", "On from the start."],
  ["go", "Included in Go", "Uses your Go plan."],
  ["paid", "Paid per use", "Off unless you pick it."],
  ["unknown", "Price unknown", "The catalog does not say what these cost."],
]
const COST: Record<Pool, string> = {
  free: "",
  go: "It uses your Go plan.",
  paid: "It is billed per token.",
  unknown: "The catalog does not say what it costs.",
}

export function OpenCodeModels() {
  const policy = useModelPolicyQuery(AGENT)
  const decide = useSetModelDecisionMutation()
  const reorder = useSetModelOrderMutation()
  const list = React.useRef<HTMLOListElement>(null)
  const [find, setFind] = React.useState("")
  const [asking, setAsking] = React.useState<ModelPolicyModelT | null>(null)

  const models = policy.data?.models ?? []
  const short = models.map((m) => modelName(AGENT, m.id))
  /** The same model can come from two providers: those keep their full id. */
  const name = (m: ModelPolicyModelT) => {
    const label = modelName(AGENT, m.id)
    return short.indexOf(label) === short.lastIndexOf(label) ? label : m.id
  }
  const picked = models.filter((m) => m.allowed)
  useGlide(list, picked.map((m) => m.id).join())

  const allow = (m: ModelPolicyModelT, allowed: boolean) => decide.mutate({ agent: AGENT, model: m.id, allowed }, { onError: failed(`Could not change ${name(m)}`) })
  const press = (m: ModelPolicyModelT, el: HTMLElement) => {
    // Free models cost nothing; anything else is confirmed first.
    if (!m.allowed && m.pool !== "free") return setAsking(m)
    sparkle(el, 18)
    allow(m, !m.allowed)
  }
  const move = (m: ModelPolicyModelT, by: -1 | 1) =>
    reorder.mutate({ agent: AGENT, order: moved(models.map((x) => x.id), picked.map((x) => x.id), m.id, by) }, { onError: failed("Could not save the order") })

  const query = find.trim().toLowerCase()
  const pools = POOLS.map(([pool, title, note]) => ({ pool, title, note, found: models.filter((m) => m.pool === pool && m.id.toLowerCase().includes(query)) })).filter((p) => p.found.length)

  return (
    <section aria-labelledby="picked">
      <Head id="picked" title="OpenCode models">
        {models.length ? <input type="search" placeholder="Find a model" aria-label="Find a model" value={find} onChange={(e) => setFind(e.target.value)} /> : null}
      </Head>
      {policy.isError ? (
        <p className="note">Could not read the list: {policy.error.message}</p>
      ) : policy.isPending ? (
        <p className="note">Reading the list.</p>
      ) : !policy.data.catalogAvailable ? (
        <p className="note">OpenCode has not given its list yet. Check all models to ask again.</p>
      ) : (
        <div className="pick">
          <div>
            <h3>Tried in this order</h3>
            <p className="dim">When a task asks for a free or a Go model, it tries the first two of that kind.</p>
            {picked.length ? (
              <ol className="ord" ref={list}>
                {picked.map((m, i) => (
                  <li key={m.id} data-row={m.id}>
                    <i>{i + 1}</i>
                    <span>{name(m)}</span>
                    <button type="button" className="ic" aria-label={`Move ${name(m)} up`} disabled={i === 0 || reorder.isPending} onClick={() => move(m, -1)}><ChevronUp /></button>
                    <button type="button" className="ic" aria-label={`Move ${name(m)} down`} disabled={i === picked.length - 1 || reorder.isPending} onClick={() => move(m, 1)}><ChevronDown /></button>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="note">None picked. Tasks skip OpenCode until you choose one.</p>
            )}
          </div>
          <div>
            {pools.map(({ pool, title, note, found }) => (
              <div key={pool} className="pool">
                <h3>{title}</h3>
                <p className="dim">{note}</p>
                <div className="chips">
                  {found.map((m) => (
                    <button key={m.id} type="button" className="chip" aria-pressed={m.allowed} onClick={(e) => press(m, e.currentTarget)}>
                      {m.allowed ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}
                      {name(m)}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {pools.length ? null : <p className="note">No model matches “{find}”.</p>}
          </div>
        </div>
      )}
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(open) => !open && setAsking(null)}
        title={asking ? `Use ${name(asking)}?` : ""}
        description={asking ? `${COST[asking.pool]} The hub may send it jobs on its own.` : ""}
        confirmLabel="Use it"
        onConfirm={() => asking && allow(asking, true)}
      />
    </section>
  )
}
