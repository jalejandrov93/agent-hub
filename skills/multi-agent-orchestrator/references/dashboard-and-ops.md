# Dashboard, overrides, and no-MCP operations

## Dashboard deep links

`agent-hub-dashboard` (typically a `systemd --user` service, or `agent-hub dashboard --port 7777`)
serves a loopback-only UI at `http://127.0.0.1:7777`. Share the exact hash route with the user
instead of re-describing live state in chat:

| Route | Purpose |
|---|---|
| `#/overview` | Unhealthy agents, open breakers, 24h failures, unresolved CLIs, recent activity |
| `#/agents?filter=all\|unhealthy\|held\|breaker&q=` | Grouped CLI view with **Revalidate**, **Ping (L3)**, **Hold**/**Release**, **Reset breaker**, **Revalidate all**, **Rediscover CLIs**, and **opencode models** policy |
| `#/jobs` | Running and queued jobs with elapsed time, profile badge, diff stats, and **Cancel** |
| `#/history?status=&agent=&q=` | Terminal jobs (`failed\|succeeded\|canceled`), `errorKind`, diff stats, reply chains |
| `#/providers` | `agys` multi-account profiles, quota buckets, and mode toggle (`off\|profile\|auto`) |
| `#/graph` | Execution lineage DAG (roots, attempts, delegate/retry/resume edges) |
| `#/metrics?taskType=` | Success-rate chart and per-pair metrics table |
| `#/subagents` | Host-observed subagent runs |
| `#/timeline?source=&q=` | Live SSE event stream filtered by source and text |
| `#/approvals?tab=proposals\|learnings` | Routing proposals and learnings awaiting human accept/reject |
| `#/tools` | Registered MCP tool inventory |
| `#/config?section=delegation\|process\|breaker\|overrides\|paths` | Delegation map, CLI discovery, breakers, overrides, and paths |

Ping, Reset breaker, Cancel, and proposal/learning approvals prompt for confirmation in the UI.
The full HTTP endpoint surface is documented in the `agent-hub` repository's `docs/dashboard.md`.

## Overrides policy and status checks

`overrides.json` under `AGENT_HUB_HOME` stores manual holds and breaker resets
(`{ "agent:model": { hold?, breakerReset?, reason?, setAt } }`). Agents change it only through
dashboard actions or the dashboard HTTP endpoints, never by editing the file directly.

Direct users to the dashboard to revalidate pairs, toggle holds, reset breakers, or inspect running
and failed jobs. When the user is not in the browser, use `agents_status({refresh:true})` for an
in-session check.

## Event watcher

In hosts without MCP Tasks notifications, run the CLI watcher in the background to exit when a job
set reaches terminal status:

```bash
agent-hub watch --follow --job <jobId>[,<jobId>...] --until-terminal
agent-hub watch --follow --root <rootExecutionId> --until-terminal
```

## Tool surface (AGENT_HUB_TOOLSET)

`AGENT_HUB_TOOLSET` selects the exposed MCP tools: `full` (default, every tool) or `core`
(12 tools — `agents_status`, `agents_quota`, `route`, `dispatch`, `delegate`, `job_wait`,
`job_status`, `job_result`, `job_cancel`, `job_reply`, `jules_delegate`, `learning_propose`).
Any other value falls back to `full` with a warning on stderr.

Pick `core` for hosts without tool search or smaller orchestrator models, set in the MCP
client's server `env` block (Claude Code:
`mcpServers['agent-hub'].env.AGENT_HUB_TOOLSET = "core"`; OpenCode: `mcp['agent-hub'].environment`).
With `core`, the messaging, `task_*`, `jules_*` except `jules_delegate`, `learning_probe*`,
plan/execute and metrics tools are not exposed; use `full` when you need them.

## Measuring orchestration (eval kit)

The evaluation kit lives in `bench/orchestrator-eval/` in the agent-hub repository:
`scenarios.json` holds 14 scenarios, next to a protocol README for comparing a baseline and
a candidate skill or hub across two or more orchestrators.

```bash
npm run eval:report -- --since <iso> [--until <iso>] [--label-prefix <p>] [--json]
```

The report summarizes the jobs the hub recorded in that window: success rate per agent/model,
tokens, cost, verification, error kinds, agys profiles, and elapsed p50/p95.

## No-MCP fallback

When `agent-hub` MCP tools are unavailable in your session:

- **Preflight and self-test:** run `agent-hub preflight [--agent X] [--model Y] [--ping]`
  (L0–L2 by default; `--ping` runs an L3 round-trip) or `agent-hub selftest`.
- **Standalone `agy` wrapper:** use [scripts/agy-run.sh](../scripts/agy-run.sh) with
  `--task "<question>" [--model low|medium|high|pro|sonnet|opus|oss]`. See
  [references/agents/agy.md](agents/agy.md) for all flags, alias mappings, `GEMINI.md` injection,
  and the no-tests prompt guard (since `agy-run.sh` bypasses the MCP hub).
