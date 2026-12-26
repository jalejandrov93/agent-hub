/**
 * Types inferred from the shared server contracts (src/schemas.mjs, aliased
 * as @shared). This is the ONLY place that imports zod's `z.infer` over
 * those schemas — everything else in the dashboard imports these type names.
 */
import type { z } from "zod"
import type {
  AgentStatusRow,
  AgyLineResponse,
  ModelPolicyModel,
  ModelPolicyResponse,
  JobRecord,
  HubEvent,
  StateResponse,
  ConfigResponse,
  MetricsResponse,
  MetricsRow,
  QuotaWindow,
  QuotaInfo,
  AgentQuotaRow,
  AgentsQuotaResponse,
  BreakerState,
  Override,
  Proposal,
  ProposalsResponse,
  UnmappedModel,
  CatalogDriftItem,
  Learning,
  LearningInput,
  McpToolInfo,
  McpToolsResponse,
  AgysSnapshotResponse,
  AgysProfile,
  AgysBucket,
  DiffStats,
  DiffFileEntry,
  ChangedFilesMismatch,
  DiffStatsResponse,
  RouteStep,
  RoutesResponse,
} from "@shared"

export type AgentRow = z.infer<typeof AgentStatusRow>
export type Job = z.infer<typeof JobRecord>
export type HubEventT = z.infer<typeof HubEvent>
export type StateResponseT = z.infer<typeof StateResponse>
export type ConfigResponseT = z.infer<typeof ConfigResponse>
export type MetricsResponseT = z.infer<typeof MetricsResponse>
export type MetricsRowT = z.infer<typeof MetricsRow>
export type BreakerStateT = z.infer<typeof BreakerState>
export type RouteStepT = z.infer<typeof RouteStep>
export type RoutesResponseT = z.infer<typeof RoutesResponse>
export type RouteTaskT = RoutesResponseT["tasks"][number]
export type QuotaWindowT = z.infer<typeof QuotaWindow>
export type QuotaInfoT = z.infer<typeof QuotaInfo>
export type AgentQuotaRowT = z.infer<typeof AgentQuotaRow>
export type AgentsQuotaResponseT = z.infer<typeof AgentsQuotaResponse>
export type OverrideT = z.infer<typeof Override>
export type ProposalT = z.infer<typeof Proposal>
export type ProposalsResponseT = z.infer<typeof ProposalsResponse>
export type UnmappedModelT = z.infer<typeof UnmappedModel>
export type CatalogDriftItemT = z.infer<typeof CatalogDriftItem>
export type LearningT = z.infer<typeof Learning>
export type LearningInputT = z.infer<typeof LearningInput>
export type AgysSnapshotResponseT = z.infer<typeof AgysSnapshotResponse>
export type ModelPolicyModelT = z.infer<typeof ModelPolicyModel>
export type AgyLineResponseT = z.infer<typeof AgyLineResponse>
export type ModelPolicyResponseT = z.infer<typeof ModelPolicyResponse>
export type AgysProfileT = z.infer<typeof AgysProfile>
export type AgysBucketT = z.infer<typeof AgysBucket>
export type AgysModeInput = { mode: "off" | "profile" | "auto"; profile?: string | null }

/** Diff stats (src/diffstats.mjs's output shape) — live for a running write job, persisted for a terminal one. */
export type DiffStatsT = z.infer<typeof DiffStats>
export type DiffFileEntryT = z.infer<typeof DiffFileEntry>
export type ChangedFilesMismatchT = z.infer<typeof ChangedFilesMismatch>
export type DiffStatsResponseT = z.infer<typeof DiffStatsResponse>

/** MCP tools (GET /api/tools, src/index.mjs listMcpTools) — name/title/description per registered tool. */
export type McpToolT = z.infer<typeof McpToolInfo>
export type McpToolsResponseT = z.infer<typeof McpToolsResponse>

/** Minimal shape badges.ts needs — a subset of the live query caches. */
export type DerivedState = {
  agents: AgentRow[]
  jobs: Job[]
  events: HubEventT[]
  config: ConfigResponseT | null | undefined
  proposals?: ProposalT[]
  learnings?: LearningT[]
  lastSeenTimelineTs?: string | null
  quota?: AgentQuotaRowT[]
}

export type Connection = "connecting" | "live" | "reconnecting" | "offline"


