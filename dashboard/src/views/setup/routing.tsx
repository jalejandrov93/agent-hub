import * as React from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { useQueryClient } from "@tanstack/react-query"
import * as api from "@/lib/api"
import { qk } from "@/lib/query-keys"
import { useRefreshAgentsMutation, useRefreshDiscoveryMutation, useRoutesQuery, useSetOverrideMutation, useStateQuery } from "@/lib/queries"
import { buildBoard, hitBy, type Board, type Group, type Model, type Task } from "@/lib/setup"
import { plural } from "@/lib/hub"
import { done, failed, Page } from "./parts"
import { AgyEffort, AgyLine } from "./agy-line"
import { OpenCodeModels } from "./opencode-models"
import { Switchboard } from "./switchboard"
import { useBoard } from "./use-setup-scene"

function Path({ task }: { task: Task }) {
  return (
    <div className="route" aria-live="polite">
      <div>
        <h2>{task.name}</h2>
        <p className="dim">{task.why}</p>
        <AgyEffort task={task} />
      </div>
      <ol>
        {task.steps.map((s) => (
          <li key={s.key}>
            <div className={`step ${s.state}`}>
              <b>{s.title}</b>
              <small>{s.note}</small>
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}

/** Asks every CLI for its models first, then checks each model against that list. */
function CheckAll({ onBusy }: { onBusy: (busy: boolean) => void }) {
  const discover = useRefreshDiscoveryMutation()
  const refresh = useRefreshAgentsMutation()
  const busy = discover.isPending || refresh.isPending
  const run = async () => {
    onBusy(true)
    try {
      await discover.mutateAsync()
      const { results } = await refresh.mutateAsync({})
      const bad = results.filter((r) => r.status === "unavailable").length
      done(`${plural(results.length - bad, "model")} can take work${bad ? `, ${bad} cannot` : ""}`)
    } catch (error) {
      failed("The check did not finish")(error as Error)
    }
    onBusy(false)
  }
  return <button type="button" className="btn" disabled={busy} onClick={() => void run()}>{busy ? "Checking" : "Check all models"}</button>
}

const worst = (board: Board) => (board.tasks.find((t) => t.state === "dead") ?? board.tasks.find((t) => t.state === "weak") ?? board.tasks[0])?.id ?? null

export function RoutingView() {
  const board = useBoard()
  const routes = useRoutesQuery()
  const { task: asked } = useSearch({ from: "/setup" })
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const override = useSetOverrideMutation()
  const [checking, setChecking] = React.useState(false)
  const agents = useStateQuery().data?.agents ?? []
  const choose = (task: string) => void navigate({ to: "/setup", search: { task }, replace: true, resetScroll: false })

  const setOff = (model: Model, off: boolean) =>
    override.mutate(
      { agent: model.agent, model: model.model, hold: off },
      {
        onError: failed(`Could not change ${model.name}`),
        // Show the task this hits hardest, once the hub says where its tasks went.
        onSuccess: async () => {
          if (!off) return
          const fresh = await queryClient.fetchQuery({ queryKey: qk.routes, queryFn: api.getRoutes })
          const hit = hitBy(buildBoard({ routes: fresh, agents }).tasks, model.key)
          if (hit) choose(hit)
        },
      }
    )

  const setCliOff = (group: Group, off: boolean) => {
    const had = board?.tasks.filter((t) => t.steps.some((s) => s.keys.some((k) => k.startsWith(`${group.agent}:`)))).map((t) => t.id) ?? []
    override.mutate(
      { agent: group.agent, model: "*", hold: off },
      {
        onError: failed(`Could not change ${group.name}`),
        onSuccess: async () => {
          if (!off) return
          const fresh = await queryClient.fetchQuery({ queryKey: qk.routes, queryFn: api.getRoutes })
          const dead = buildBoard({ routes: fresh, agents }).tasks.find((t) => t.state === "dead" && had.includes(t.id))
          if (dead) choose(dead.id)
        },
      }
    )
  }
  const isOff = (agent: string) => board?.groups.some((g) => g.agent === agent && g.off)

  if (routes.isError && !board) return <Page><p className="note">Could not read the routes: {routes.error.message}</p></Page>
  if (!board) return <Page><p className="note">Reading who takes each task.</p></Page>
  const task = board.tasks.find((t) => t.id === asked) ?? board.tasks.find((t) => t.id === worst(board))
  return (
    <Page>
      <section aria-label="Routes">
        <div className="head">
          <p className="dim">Choose a task to see its path. Turn off a model, or a whole CLI you do not use, and its tasks move to the next choice.</p>
          <CheckAll onBusy={setChecking} />
        </div>
        {task ? <Path task={task} /> : null}
        <Switchboard board={board} task={task?.id ?? null} checking={checking} onTask={choose} onOff={setOff} onCliOff={setCliOff} />
      </section>
      {isOff("agy") ? null : <AgyLine />}
      {isOff("opencode") ? null : <OpenCodeModels />}
    </Page>
  )
}
