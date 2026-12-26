import * as React from "react"
import { flushSync } from "react-dom"
import { revealFrom } from "@/components/fx"
import { drawSilences } from "@/components/fx/silences"
import { useCanvas } from "@/components/fx/use-canvas"
import { applyTheme, useTheme, type ThemeChoice } from "@/components/theme-provider"
import { LOW_RANGE, QUIET_RANGE, setAlerts, useAlerts } from "@/lib/alerts"
import { percent, plural, providerName, span } from "@/lib/hub"
import { useClearOverrideMutation, useConfigQuery, useProvidersQuery, useSetOverrideMutation, useStateQuery, useToolsQuery } from "@/lib/queries"
import { modelName, silences, tanksOf } from "@/lib/setup"
import type { ConfigResponseT, OverrideT } from "@/lib/types"
import { useHub } from "@/views/now/hub-context"
import { done, failed, Fold, Head, Page, Switch } from "./parts"

/** A limit dragged over real readings. The drag follows the axis under the pointer; the keyboard drives the range input. */
function Dial({ label, value, max, range, ticks, unit, onChange, children }: { label: string; value: number; max: number; range: readonly [number, number]; ticks: number[]; unit: string; onChange: (v: number) => void; children: React.ReactNode }) {
  const drag = (e: React.PointerEvent<HTMLInputElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    onChange(Math.max(range[0], Math.min(range[1], Math.round(((e.clientX - r.left) / r.width) * max))))
  }
  return (
    <div className="plot">
      {children}
      <input
        type="range"
        aria-label={label}
        aria-valuetext={`${value}${unit}`}
        min={range[0]}
        max={range[1]}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerDown={(e) => {
          e.preventDefault()
          e.currentTarget.focus()
          e.currentTarget.setPointerCapture(e.pointerId)
          drag(e)
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && drag(e)}
      />
      <div className="handle" style={{ left: `${(value / max) * 100}%` }} />
      {ticks.map((t) => (
        <span key={t} className="ax" data-at={t === 0 ? "start" : t === max ? "end" : undefined} style={{ left: `${(t / max) * 100}%` }}>
          {t}
          {t === max ? unit : ""}
        </span>
      ))}
    </div>
  )
}

const QUIET_MAX = 30

function Quiet() {
  const { quietMin } = useAlerts()
  const jobs = useStateQuery().data?.jobs
  const minutes = React.useMemo(() => silences(jobs ?? []), [jobs])
  const canvas = useCanvas({ minutes, limit: quietMin, max: QUIET_MAX }, drawSilences)
  const caught = minutes.filter((m) => m > quietMin).length
  return (
    <div className="pref">
      <div>
        <h2>Call a job stuck after</h2>
        <p>Time without any output. The band turns red and the job goes to the top.</p>
        <output>
          {quietMin} min
          <small>
            {minutes.length
              ? `Would have caught ${caught || "none"} of the last ${plural(minutes.length, "job")}.`
              : "No readings yet. The hub measures each job from now on and shows them here."}
          </small>
        </output>
      </div>
      <Dial label="Minutes without output" value={quietMin} max={QUIET_MAX} range={QUIET_RANGE} ticks={[0, 10, 20, 30]} unit=" min" onChange={(v) => setAlerts({ quietMin: v })}>
        <canvas ref={canvas} className="fx" aria-hidden="true" />
      </Dial>
    </div>
  )
}

function Low() {
  const { lowPercent } = useAlerts()
  const { providers, now } = useHub()
  const snapshot = useProvidersQuery().data
  const minute = Math.floor(now / 60_000) * 60_000
  const bars = React.useMemo(
    () => [
      ...tanksOf(snapshot, minute).map((t) => ({ name: t.name, left: t.bar.left })),
      ...providers.filter((p) => p.id !== "agy" && p.left !== null).map((p) => ({ name: p.name, left: p.left as number })),
    ],
    [snapshot, providers, minute]
  )
  const low = bars.filter((b) => b.left < lowPercent).map((b) => b.name)
  return (
    <div className="pref">
      <div>
        <h2>Mark quota as low under</h2>
        <p>Anything below the line turns amber everywhere.</p>
        <output>
          {lowPercent}%
          <small>{!bars.length ? "No quota readings yet." : low.length ? `${low.join(", ")} ${low.length > 1 ? "are" : "is"} low now.` : "Nothing is low now."}</small>
        </output>
      </div>
      <Dial label="Percent of quota left" value={lowPercent} max={100} range={LOW_RANGE} ticks={[0, 50, 100]} unit="%" onChange={(v) => setAlerts({ lowPercent: v })}>
        <div className="levels">
          {bars.map((b) => (
            <div key={b.name} className={b.left < lowPercent ? "level low" : "level"}>
              <i style={{ width: `${b.left}%` }} />
              <span>{b.name}, {percent(b.left)}%</span>
            </div>
          ))}
        </div>
      </Dial>
    </div>
  )
}

const LOOKS = [["light", "Light"], ["dark", "Dark"], ["system", "System"]] as const satisfies readonly (readonly [ThemeChoice, string])[]

function Look() {
  const { theme, setTheme } = useTheme()
  const choose = (next: ThemeChoice, el: HTMLElement) =>
    revealFrom(el, () => {
      flushSync(() => setTheme(next))
      applyTheme(next)
    })
  return (
    <div className="pref">
      <div>
        <h2>Appearance</h2>
        <p>System follows your computer.</p>
      </div>
      <div className="looks" role="group" aria-label="Appearance">
        {LOOKS.map(([id, label]) => (
          <button key={id} type="button" data-look={id} aria-pressed={theme === id} onClick={(e) => choose(id, e.currentTarget)}>
            <i />
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}

function Characters() {
  const { lively } = useAlerts()
  return (
    <div className="pref">
      <div>
        <h2>Characters</h2>
        <p>Key and one friend per agent act out what is happening. The page says the same in words.</p>
      </div>
      <Switch on={lively} label="Move the characters" onChange={(on) => setAlerts({ lively: on })} />
    </div>
  )
}

/** Everything set by hand, for any model, with a way back. */
function ByHand({ config }: { config: ConfigResponseT }) {
  const clear = useClearOverrideMutation()
  const set = useSetOverrideMutation()
  const entries = Object.entries((Array.isArray(config.overrides) ? {} : config.overrides) as Record<string, OverrideT>)
  const resting = config.breakerState.filter((b) => b.open)
  if (!entries.length && !resting.length) return <p className="note">Nothing. Every model follows the usual rules.</p>
  const pair = (key: string) => ({ agent: key.slice(0, key.indexOf(":")), model: key.slice(key.indexOf(":") + 1) })
  const what = (o: OverrideT) => [o.hold ? "Turned off" : "", o.removed ? "Removed from its tasks" : "", o.breakerReset ? "Failures forgiven" : ""].filter(Boolean).join(", ") || "Back to normal"
  return (
    <div>
      {resting.map((b) => (
        <div key={`${b.agent}:${b.model}`} className="row">
          <div>
            <b>{modelName(b.agent, b.model)}</b>
            <small>Resting after {plural(b.failureCount, "failure")}</small>
          </div>
          <button type="button" className="btn" disabled={set.isPending} onClick={() => set.mutate({ agent: b.agent, model: b.model, breakerReset: true }, { onError: failed("Could not reset it") })}>Use it again now</button>
        </div>
      ))}
      {entries.map(([key, o]) => {
        const p = pair(key)
        return (
          <div key={key} className="row">
            <div>
              <b>{modelName(p.agent, p.model)}</b>
              <small>{what(o)}{o.reason ? `: ${o.reason}` : ""}</small>
            </div>
            <button type="button" className="btn" disabled={clear.isPending} onClick={() => clear.mutate(p, { onSuccess: () => done("Back to the usual rules"), onError: failed("Could not clear it") })}>Clear</button>
          </div>
        )
      })}
    </div>
  )
}

function System() {
  const query = useConfigQuery()
  const tools = useToolsQuery().data?.tools ?? []
  const config = query.data
  if (query.isError) return <p className="note">Could not read them: {query.error.message}</p>
  if (!config) return <p className="note">Reading the system.</p>
  const bins = Object.entries(config.process.resolvedBins)
  const found = bins.filter(([, path]) => path)
  const { windowMs, failureThreshold, failureKinds, immediateKinds } = config.breaker
  const changed = Array.isArray(config.overrides) ? 0 : Object.keys(config.overrides).length
  const spoken = (kinds: string[]) => kinds.map((k) => k.replaceAll("_", " ")).join(", ")
  return (
    <div className="folds">
      <Fold title="Agent commands" note={found.length === bins.length ? `${found.length} of ${bins.length} found` : <b className="bad">{bins.length - found.length} missing</b>}>
        <dl className="facts">
          {bins.map(([agent, path]) => (
            <React.Fragment key={agent}>
              <dt>{providerName(agent)}</dt>
              <dd className="mono">{path ? [path, config.discovery[agent]?.version].filter(Boolean).join(", ") : <span className="bad">Not found. Install it, or add its folder to the PATH of the dashboard service.</span>}</dd>
            </React.Fragment>
          ))}
        </dl>
      </Fold>
      <Fold title="Changed by hand" note={changed ? changed : "Nothing"}><ByHand config={config} /></Fold>
      <Fold title="When a model fails" note={`Rests after ${plural(failureThreshold, "failure")}`}>
        <p className="note">
          {plural(failureThreshold, "failure")} within {span(windowMs)} ({spoken(failureKinds)}) and the hub skips that model until they are older than that. {immediateKinds.length ? `One of these is enough: ${spoken(immediateKinds)}. ` : ""}
          Checks are repeated every {span(config.ttlMs)}.
        </p>
      </Fold>
      <Fold title="Time limits" note={plural(Object.values(config.timeouts).reduce((n, m) => n + Object.keys(m).length, 0), "model")}>
        <dl className="facts">
          {Object.entries(config.timeouts).flatMap(([agent, models]) => Object.entries(models).map(([model, s]) => <React.Fragment key={`${agent}:${model}`}><dt>{span(s * 1000)}</dt><dd>{modelName(agent, model)}</dd></React.Fragment>))}
        </dl>
      </Fold>
      <Fold title="Tools offered to Claude" note={plural(tools.length, "tool")}>
        <dl className="facts">{tools.map((t) => <React.Fragment key={t.name}><dt className="mono">{t.name}</dt><dd>{t.title}</dd></React.Fragment>)}</dl>
      </Fold>
      <Fold title="Where things are kept" note={<span className="mono">{config.agentHubHome}</span>}>
        <dl className="facts">
          <dt>Jobs and history</dt><dd className="mono">{config.agentHubHome}</dd>
          <dt>Folders agents may write to</dt><dd className="mono">{config.writeAllowlist.join(", ") || "Any second worktree"}</dd>
          <dt>Dashboard service</dt><dd className="mono">process {config.process.pid}, Node {config.process.nodeVersion}, {config.process.platform}</dd>
          <dt>Its PATH</dt><dd className="mono">{config.process.pathEntries.join(", ")}</dd>
        </dl>
      </Fold>
    </div>
  )
}

export function PreferencesView() {
  return (
    <Page>
      <section aria-label="Preferences">
        <Quiet />
        <Low />
        <Look />
        <Characters />
      </section>
      <section aria-labelledby="system">
        <Head id="system" title="Under the hood" />
        <System />
      </section>
    </Page>
  )
}
