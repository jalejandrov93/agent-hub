/** Tasks on the left, models on the right, and a live wire from each task to whoever takes it. */
import * as React from "react"
import { Piece } from "@/components/crew/crew"
import { KeyWalk } from "@/components/crew/key-walk"
import { sparkle } from "@/components/fx"
import { useCanvas } from "@/components/fx/use-canvas"
import { drawWires } from "@/components/fx/wires"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { formatAge, formatLatency } from "@/lib/format"
import { span } from "@/lib/hub"
import { useRefreshAgentsMutation, useSetOverrideMutation } from "@/lib/queries"
import type { Board, Group, Model } from "@/lib/setup"
import { done, failed, Switch } from "./parts"

function ModelDetail({ model, group }: { model: Model; group: Group }) {
  const override = useSetOverrideMutation()
  const refresh = useRefreshAgentsMutation()
  const [asking, setAsking] = React.useState(false)
  const { agent, model: id, name, row, breaker } = model
  const testButton = React.useRef<HTMLButtonElement>(null)
  const missing = group.bin === null

  const setRemoved = (removed: boolean) =>
    override.mutate(
      { agent, model: id, removed },
      {
        onSuccess: () => done(removed ? `${name} removed from its tasks` : `${name} is back in its tasks`, () => override.mutate({ agent, model: id, removed: !removed })),
        onError: failed(`Could not change ${name}`),
      }
    )
  const test = () =>
    refresh.mutate(
      { agent, model: id, ping: true },
      {
        onSuccess: ({ results }) => {
          const [answer] = results
          if (answer?.status !== "ready") return failed(`${name} did not answer`)(new Error(answer?.reason ?? "No answer"))
          sparkle(testButton.current, 40)
          done(`${name} answered${answer.latencyMs ? ` in ${formatLatency(answer.latencyMs)}` : ""}`)
        },
        onError: failed(`${name} did not answer`),
      }
    )

  return (
    <div className="more">
      <dl>
        {model.problem ? <><dt>Status</dt><dd>{model.problem}</dd></> : null}
        {model.pool ? null : <><dt>Last check</dt><dd>{row?.checkedAt ? `${row.latencyMs ? `${formatLatency(row.latencyMs)}, ` : ""}${formatAge(row.checkedAt)}` : "Not checked yet"}</dd></>}
        {model.limitS ? <><dt>Time limit</dt><dd>{span(model.limitS * 1000)}</dd></> : null}
        {breaker?.failureCount ? <><dt>Failures</dt><dd>{breaker.failureCount} recently</dd></> : null}
        <dt>{model.removed ? "Had" : "Tasks"}</dt>
        <dd>{model.tasks.join(", ") || "None"}</dd>
        {group.bin ? <><dt>Command</dt><dd className="mono">{group.bin}</dd></> : null}
      </dl>
      <div className="acts">
        {model.pool ? <a className="btn" href="#picked" onClick={(e) => { e.preventDefault(); document.getElementById("picked")?.scrollIntoView() }}>Choose models</a> : null}
        {!model.pool && !model.gone ? (
          <button ref={testButton} type="button" className="btn" disabled={refresh.isPending || missing} title={missing ? "Command not found" : undefined} onClick={() => setAsking(true)}>
            {refresh.isPending ? "Waiting for an answer" : "Send a test prompt"}
          </button>
        ) : null}
        {breaker?.open ? (
          <button type="button" className="btn" disabled={override.isPending} onClick={() => override.mutate({ agent, model: id, breakerReset: true }, { onSuccess: () => done(`${name} can take work again`), onError: failed(`Could not reset ${name}`) })}>
            Use it again now
          </button>
        ) : null}
        {model.removed ? (
          <button type="button" className="btn" disabled={override.isPending} onClick={() => setRemoved(false)}>Put it back</button>
        ) : model.gone && model.tasks.length ? (
          <button type="button" className="btn" disabled={override.isPending} onClick={() => setRemoved(true)}>Remove from these tasks</button>
        ) : null}
      </div>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={`Send a test prompt to ${name}?`}
        description="It is a real prompt, so it spends a little of its quota."
        confirmLabel="Send"
        onConfirm={test}
      />
    </div>
  )
}

export function Switchboard({ board, task, checking, onTask, onOff, onCliOff }: { board: Board; task: string | null; checking: boolean; onTask: (id: string) => void; onOff: (model: Model, off: boolean) => void; onCliOff: (group: Group, off: boolean) => void }) {
  const root = React.useRef<HTMLDivElement>(null)
  const [hover, setHover] = React.useState<string | null>(null)
  const [open, setOpen] = React.useState<string | null>(null)
  const [box, setBox] = React.useState<HTMLElement | null>(null)
  React.useEffect(() => setBox(root.current), [])

  const hot = hover ?? task
  const canvas = useCanvas({ tasks: board.tasks, hot, root: box }, drawWires)
  const lit = new Set(board.tasks.find((t) => t.id === hot)?.takers)
  const over = (e: React.SyntheticEvent) => setHover((e.target as Element).closest<HTMLElement>("[data-task]")?.dataset.task ?? null)

  return (
    <div className="board" ref={root} onPointerOver={over} onPointerLeave={() => setHover(null)} onFocus={over} onBlur={() => setHover(null)}>
      <canvas ref={canvas} className="fx" aria-hidden="true" />
      <div data-side="tasks">
        <h3>Task, and who takes it now</h3>
        {board.tasks.map((t) => (
          <button key={t.id} type="button" className={`task ${t.state}`} data-task={t.id} aria-pressed={t.id === task} onClick={() => onTask(t.id)}>
            <b>{t.name}</b>
            <small>{t.note}</small>
          </button>
        ))}
      </div>
      <div data-side="models">
        <h3>Model</h3>
        {checking ? <KeyWalk /> : null}
        {board.groups.map((g) => (
          <div key={g.agent} className={g.off ? "grp cli-off" : "grp"}>
            <p>
              <b><Piece agent={g.agent} />{g.name}</b>
              <span>{g.note}</span>
              {g.agent === "claude" ? null : (
                <Switch
                  on={!g.off}
                  label={`Use ${g.name}`}
                  onChange={(on, el) => {
                    sparkle(el, on ? 40 : 14)
                    onCliOff(g, !on)
                  }}
                />
              )}
            </p>
            {g.models.map((m) => (
              <div key={m.key} className={`mod ${m.gone || m.removed ? "gone" : m.problem ? "off" : ""} ${lit.has(m.key) ? "lit" : ""}`}>
                <div className="line" data-model={m.key}>
                  {m.own ? (
                    <span className="name">{m.name}</span>
                  ) : (
                    <button type="button" aria-expanded={open === m.key} onClick={() => setOpen(open === m.key ? null : m.key)}>
                      <span className="name">{m.name}</span>
                      <small>{m.problem}</small>
                    </button>
                  )}
                  {m.own || m.gone || m.removed ? null : (
                    <Switch
                      on={!m.off}
                      label={`Use ${m.name}`}
                      onChange={(on, el) => {
                        sparkle(el, on ? 40 : 14)
                        onOff(m, !on)
                      }}
                    />
                  )}
                </div>
                {open === m.key ? <ModelDetail model={m} group={g} /> : null}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
