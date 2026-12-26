/** Which Gemini line the Antigravity tasks use, and how hard it thinks on each. */
import { useAgyLineQuery, useSetAgyEffortMutation, useSetAgyLineMutation } from "@/lib/queries"
import { effortName, modelName, type Task } from "@/lib/setup"
import { failed, Head, Segments } from "./parts"

const name = (line: string) => modelName("agy", line)

/** The effort of the Antigravity step of one task. Nothing when the task has none. */
export function AgyEffort({ task }: { task: Task }) {
  const { data } = useAgyLineQuery()
  const choose = useSetAgyEffortMutation()
  const efforts = data?.lines.find((l) => l.id === data.inUse)?.efforts ?? []
  const effort = efforts.find((e) => task.steps.some((s) => s.key === `agy:${data?.inUse}-${e}`))
  if (!effort) return null
  return (
    <div className="agy-effort">
      <span className="dim">Antigravity effort</span>
      <Segments
        label="Antigravity effort"
        value={choose.isPending ? choose.variables.effort : effort}
        options={efforts.map((e) => [e, effortName(e)] as const)}
        disabled={choose.isPending}
        onChange={(e) => choose.mutate({ taskType: task.id, effort: e }, { onError: failed("Could not change the effort") })}
      />
    </div>
  )
}

export function AgyLine() {
  const { data, error, isPending } = useAgyLineQuery()
  const choose = useSetAgyLineMutation()
  const retired = data?.catalogAvailable && data.chosen && data.chosen !== data.inUse ? data.chosen : null

  return (
    <section aria-labelledby="agy-line">
      <Head id="agy-line" title="Antigravity model" />
      {isPending ? (
        <p className="note">Reading the list.</p>
      ) : error ? (
        <p className="note">Could not read the list: {error.message}</p>
      ) : !data.catalogAvailable ? (
        <p className="note">Antigravity has not given its list yet. Check all models to ask again.</p>
      ) : (
        <>
          <p className="dim">Its tasks use the one you pick. Each task keeps its own effort, which you change in its path above.</p>
          <Segments
            label="Antigravity model"
            value={choose.isPending ? choose.variables : data.inUse}
            options={data.lines.map((l) => [l.id, name(l.id)] as const)}
            disabled={choose.isPending}
            onChange={(line) => choose.mutate(line, { onError: failed(`Could not change to ${name(line)}`) })}
          />
          {data.lines.map((l) => (l.accounts ? <p key={l.id} className="note">{name(l.id)} is only on {l.accounts.join(", ")}. Its jobs go there.</p> : null))}
          {retired ? <p className="note">{name(retired)} is no longer offered, so tasks use {name(data.inUse)}.</p> : null}
        </>
      )}
    </section>
  )
}
