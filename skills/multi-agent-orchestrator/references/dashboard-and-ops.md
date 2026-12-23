# Dashboard, overrides, and no-MCP operations

## Dashboard deep links

`agent-hub-dashboard` (typically a `systemd --user` service, or `agent-hub dashboard --port 7777`)
serves a loopback-only UI at `http://127.0.0.1:7777`. Share the exact hash route with the user
instead of re-describing live state in chat:

| Route | Purpose |
|---|---|
| `#/now` | State at a glance, quiet jobs and broken providers, quota left, running jobs with **Cancel**, and the last 24 hours with changes, checks and output |
| `#/setup?task=` | Who takes each task now and why a step is skipped; per model: on/off, test prompt, reset, removal; OpenCode models and their order |
| `#/accounts?account=` | `agys` accounts, their quota and how the next one is chosen; Jules accounts, repositories, schedules and sessions |
| `#/approvals` | Routing proposals and learnings awaiting an answer, each with Undo |
| `#/preferences` | Quiet time, low-quota limit and theme; agent commands, overrides, failure rules, time limits, tools and paths |

A test prompt asks for confirmation in the UI; Cancel must be held down. Older routes such as `#/jobs`
and `#/history` lead to `#/now`, and `#/agents`, `#/providers`, `#/cloud`, `#/config` and `#/tools` to the page that replaced them; use `agents_metrics` and `execution_graph` for metrics and lineage.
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
