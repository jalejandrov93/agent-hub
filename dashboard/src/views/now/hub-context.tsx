/** Everything the band and the Now view show, computed once per second from the live queries. */
import * as React from "react"
import { useAlerts } from "@/lib/alerts"
import { CREW_AGENTS } from "@/lib/crew"
import {
  cliOff,
  buildProviders,
  doneJobs,
  heldPatches,
  liveJobs,
  verdict,
  type DoneJob,
  type HeldPatch,
  type LiveJob,
  type Provider,
  type Verdict,
} from "@/lib/hub"
import { useConfigQuery, useLearningsQuery, useMetricsQuery, useProposalsQuery, useProvidersQuery, useQuotaQuery, useStateQuery } from "@/lib/queries"
import type { ProposalT } from "@/lib/types"

const MINUTE = 60_000

export type Hub = {
  now: number
  ready: boolean
  /** The hub does not answer. */
  lost: boolean
  verdict: Verdict
  live: LiveJob[]
  done: DoneJob[]
  held: HeldPatch[]
  providers: Provider[]
  /** Agents whose CLI the user turned off. */
  off: string[]
  proposals: ProposalT[]
  /** Learnings waiting for a review. */
  learnings: number
  quotaFailed: boolean
  open: ReadonlySet<string>
  toggle: (id: string) => void
  /** Opens a job's detail and brings it into view. */
  reveal: (id: string) => void
  revealed: string | null
  clearRevealed: () => void
}

const HubContext = React.createContext<Hub | undefined>(undefined)

function useNow(): number {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    const id = setInterval(() => {
      if (!document.hidden) setNow(Date.now())
    }, 1000)
    return () => clearInterval(id)
  }, [])
  return now
}

export function HubProvider({ children }: { children: React.ReactNode }) {
  const now = useNow()
  const minute = Math.floor(now / MINUTE) * MINUTE
  const alerts = useAlerts()
  const state = useStateQuery()
  const config = useConfigQuery().data
  const quota = useQuotaQuery()
  const accounts = useProvidersQuery().data
  const metrics = useMetricsQuery().data
  const proposals = useProposalsQuery().data?.proposals
  const learnings = useLearningsQuery().data?.learnings.filter((l) => l.status === "pending").length ?? 0
  const [open, setOpen] = React.useState<ReadonlySet<string>>(new Set())
  const [revealed, setRevealed] = React.useState<string | null>(null)

  const agents = state.data?.agents
  const jobs = state.data?.jobs
  const quotaRows = quota.data?.agents
  // Rounded to the minute: these lists do not change by the second.
  const providers = React.useMemo(
    () => (agents ? buildProviders({ agents, quota: quotaRows ?? [], accounts, config, now: minute }) : []),
    [agents, quotaRows, accounts, config, minute]
  )
  const off = React.useMemo(() => CREW_AGENTS.filter((agent) => cliOff(config, agent)), [config])
  const done = React.useMemo(() => doneJobs(jobs ?? [], Math.max(minute, state.dataUpdatedAt)), [jobs, minute, state.dataUpdatedAt])
  const held = React.useMemo(() => heldPatches(jobs ?? []), [jobs])
  const pending = React.useMemo(() => (proposals ?? []).filter((p) => p.status === "pending"), [proposals])
  const live = liveJobs(jobs ?? [], metrics?.rows ?? [], now, alerts.quietMin * MINUTE, state.dataUpdatedAt || now)

  const toggle = React.useCallback((id: string) => {
    setOpen((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }, [])
  const reveal = React.useCallback((id: string) => {
    setOpen((prev) => new Set(prev).add(id))
    setRevealed(id)
  }, [])
  const clearRevealed = React.useCallback(() => setRevealed(null), [])

  let headline = verdict(live, providers)
  if (state.isError) {
    headline = {
      tone: "bad",
      glyph: "!",
      title: "Cannot reach the hub",
      sub: state.data ? "What you see below is the last answer it gave." : "Check that the agent-hub dashboard service is running.",
    }
  } else if (!state.data) {
    headline = { tone: "idle", glyph: "", title: "Connecting", sub: "Reading jobs and quota." }
  }

  const value: Hub = {
    now,
    ready: Boolean(state.data),
    lost: state.isError,
    verdict: headline,
    live,
    done,
    held,
    providers,
    off,
    proposals: pending,
    learnings,
    quotaFailed: quota.isError,
    open,
    toggle,
    reveal,
    revealed,
    clearRevealed,
  }
  return <HubContext.Provider value={value}>{children}</HubContext.Provider>
}

export function useHub(): Hub {
  const hub = React.useContext(HubContext)
  if (!hub) throw new Error("useHub must be used within a HubProvider")
  return hub
}
