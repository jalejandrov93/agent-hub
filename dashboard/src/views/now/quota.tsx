import * as React from "react"
import { Check, ChevronDown, CircleDashed, TriangleAlert, X } from "lucide-react"
import { Piece } from "@/components/crew/crew"
import { useAlerts } from "@/lib/alerts"
import { percent, span, type Provider, type QuotaBar } from "@/lib/hub"
import { useHub } from "./hub-context"

const index = (i: number) => ({ "--i": i }) as React.CSSProperties
const when = (t: number) =>
  new Date(t).toLocaleString("en", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })

/** Digit columns that roll to a new value. Adapted from React Bits (Counter), see components/reactbits/LICENSE.md. */
function Rolling({ value }: { value: number }) {
  const [shown, setShown] = React.useState(0)
  React.useEffect(() => {
    const id = requestAnimationFrame(() => setShown(value))
    return () => cancelAnimationFrame(id)
  }, [value])
  const digits = String(shown).padStart(String(value).length, "0").slice(-String(value).length)
  return (
    <span className="pct">
      <span className="sr-only">{value}%</span>
      <span className="cnt" aria-hidden="true">
        {[...digits].map((d, i) => (
          <span key={digits.length - i} style={{ transform: `translateY(-${d}em)` }}>
            {[..."0123456789"].map((n) => <b key={n}>{n}</b>)}
          </span>
        ))}
      </span>
      <span aria-hidden="true">%</span>
    </span>
  )
}

function Bar({ bar, provider, low, now }: { bar: QuotaBar; provider: string; low: number; now: number }) {
  const left = percent(bar.left)
  const resets = bar.resetsAt === null ? "" : ` Resets ${when(bar.resetsAt)}.`
  const tone = left <= 0 ? "out" : left < low ? "low" : ""
  return (
    <div className={`win ${tone}`} title={`${bar.label}: ${left}% left.${resets}`}>
      <span className="lbl">{bar.label}</span>
      <div className="meter" role="meter" aria-label={`${provider} ${bar.label} quota left`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={left}>
        <i style={{ width: `${bar.left}%` }} />
        {bar.timeLeft !== null ? <u style={{ left: `${bar.timeLeft}%` }} /> : null}
      </div>
      <Rolling value={left} />
      <span className="rst">
        {bar.resetsAt !== null ? <><span className="sr-only">resets in </span>{span(bar.resetsAt - now)}</> : null}
      </span>
    </div>
  )
}

const STATUS = {
  ready: { icon: Check, tone: "", text: "Ready" },
  out: { icon: TriangleAlert, tone: "bad", text: "Out of quota" },
  down: { icon: X, tone: "bad", text: "Down" },
  empty: { icon: CircleDashed, tone: "warn", text: "No models" },
} as const

function ProviderRow({ provider: p, i, busy }: { provider: Provider; i: number; busy: boolean }) {
  const { open, toggle, now } = useHub()
  const { lowPercent } = useAlerts()
  const id = `provider:${p.id}`
  const expanded = open.has(id)
  const { icon: Icon, tone, text } = STATUS[p.status]
  return (
    <article className={`prov ${busy ? "using" : ""} ${p.status === "down" ? "stale" : ""}`} style={index(i)}>
      <button type="button" onClick={() => toggle(id)} aria-expanded={expanded}>
        <Piece agent={p.id} />
        <h3>{p.name}</h3>
        {p.bars.length === 0 && p.status === "ready" ? <span className="st">Not metered</span> : null}
        <span className={`st ${tone}`}><Icon aria-hidden="true" />{text}</span>
        <ChevronDown className="chev" aria-hidden="true" />
      </button>
      {p.reason ? <p className="why bad">{p.reason}</p> : null}
      {p.status === "empty" ? <p className="why dim">Installed, but it lists no models the hub can use.</p> : null}
      {p.bars.map((b) => (
        <div key={b.key} className={b.selected ? "inuse" : undefined}>
          <Bar bar={b} provider={p.name} low={lowPercent} now={now} />
        </div>
      ))}
      {expanded ? (
        <div className="more">
          {p.accounts.map((a) => (
            <div key={a.name} className="acct">
              <b>{a.name}{a.selected ? ", in use" : ""}</b>
              {a.bars.map((b) => <span key={b.key}>{b.label} <b>{percent(b.left)}%</b></span>)}
            </div>
          ))}
          {p.models.map((m) => (
            <p key={m.model}><span className="mono">{m.model}</span><span className="dim">{m.note}</span></p>
          ))}
          {p.models.length === 0 ? <p className="dim">No models listed.</p> : null}
        </div>
      ) : null}
    </article>
  )
}

export function Quota() {
  const { providers, live, quotaFailed } = useHub()
  const busy = new Set(live.filter((j) => !j.queued && j.quietFor === null).map((j) => j.job.agent))
  const marked = providers.some((p) => p.bars.some((b) => b.timeLeft !== null))
  return (
    <section aria-labelledby="h-quota">
      <div className="head spread">
        <h2 id="h-quota">Quota left</h2>
        <p aria-hidden="true">Resets in</p>
      </div>
      {quotaFailed ? <p className="why bad">Quota could not be read. Status below is still current.</p> : null}
      {providers.map((p, i) => <ProviderRow key={p.id} provider={p} i={i} busy={busy.has(p.id)} />)}
      {marked ? (
        <p className="key">
          <span className="tick" />
          marks the time left in the window. A bar shorter than its mark is being spent faster than time passes.
        </p>
      ) : null}
    </section>
  )
}
