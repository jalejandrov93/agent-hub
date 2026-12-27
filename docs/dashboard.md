# Observability and dashboard

## Event watcher and notifications policy

`bin/agent-hub watch [--once|--follow] [--sink console|file|webhook] [--job ID[,ID...]] [--root ID] [--until-terminal]`
tails `events.jsonl` (`src/notify/watch.mjs`, offset-tracked) and routes events
according to a declarative notification policy (`src/notify/policy.mjs`):

| Category | Channels | Severity | Default Dedup Window |
|---|---|---|---|
| `job.finished` | `console` | `info` | 0 ms (immediate) |
| `job.failed` | `console`, `file` | `error` | 0 ms (immediate) |
| `job.canceled` | `console` | `warn` | 0 ms (immediate) |
| `workflow.completed` | `console`, `file` | `info` | 0 ms (immediate) |

Sinks (`src/notify/adapters.mjs`) dispatch to `console`, file
(`<AGENT_HUB_HOME>/notifications.jsonl`), or an external HTTP webhook
(`AGENT_HUB_WEBHOOK_URL`). Adapters never throw, sanitize secrets before
logging, and suppress duplicate notifications within the category's `dedupMs`
window. The watcher runs as a standalone process outside the MCP stdio lifecycle.

### Getting told when a delegated job ends

Delegated agents finish silently; the hub, not the agent, is the source of the
signal. Run the watcher in the background (for Claude Code, a background Bash
command or a Monitor) and it exits when the work is done:

```bash
agent-hub watch --follow --job <jobId>[,<jobId>...] --until-terminal
agent-hub watch --follow --root <rootExecutionId> --until-terminal
```

- `--job` (repeatable, comma-separated) and `--root` filter routed events to
  those jobs; `--root` matches every job of that root execution.
- `--until-terminal` (requires `--job` or `--root`, `--follow` only) exits 0
  once every targeted job is `succeeded`, `failed` or `canceled`. Terminal state
  is read from the job store, so a job that already finished before the watcher
  started is counted and nothing is missed.
- A job marked `failed` with `errorKind: 'orphaned'` on startup reconcile now
  emits a `job.failed` event, so a watcher no longer waits on it forever.

## Dashboard

```bash
node bin/agent-hub dashboard --port 7777
# open http://127.0.0.1:7777
```

Binds to `127.0.0.1` only. There are two places, both with deep-linkable hash
routes: **Now** answers "is anything wrong, what is running, how much quota is
left", and **Setup** holds everything you change rarely.

`/api/state` returns only current jobs: queued or running, finished in the last
24 hours, or older but still holding an unapplied patch (`src/retention.mjs`).

### Now (`#/now`)

- **Band.** Its colour is the state: blue while jobs run, red when something is
  wrong (a quiet job, a provider down or out of quota, or no answer from the
  hub), grey when idle. The number is drawn with particles and each job orbits
  it as a comet whose tail is the share of its time limit already used. The
  headline says the same in words. Effects stop when the tab is hidden and are
  still under reduced motion.
- **The crew.** Below the number, one character per agent acts out its work:
  Antigravity runs with a stack, OpenCode pushes a cart, Copilot runs and jumps,
  Codex builds, Gentle Shell juggles, and Key hands out jobs and takes in the
  finished ones. New output speeds an agent up and silence slows it down. As its
  quota goes it carries less, sweats and stops to breathe, and with none left it
  lies down while the others go on. When a job is stuck, a provider is down or
  the hub does not answer, they hide and peek from the edges; a job that fails
  scares them for a few seconds. It repeats what the page says in words, and
  Preferences can keep it still. Rules: `dashboard/src/lib/crew.ts`; drawing:
  `dashboard/src/components/crew/`.
- **Needs you.** Shown only when there is something to decide: quiet jobs,
  providers that cannot take jobs, routing proposals, learnings to review, and
  finished jobs whose changes were kept as a patch. Nothing here deletes work.
- **Quota left.** One row per provider with its health. Antigravity shows one
  bar per account, using its tightest Gemini window. The dark mark is the time
  left in the window. Readings refresh every 5 minutes.
- **Running.** All jobs share one time scale: pale bar for the time limit, mark
  for the median time of the same kind of job, stripes for time without output.
  Hold **Cancel** to stop a job. A row expands to its changes, checks and output.
- **Last 24 hours.** Finished jobs: one piece each on a wall by hour, then the
  list. A failed check or a write that changed
  nothing is never shown as a plain success.

A job is *quiet* when output it once wrote has stopped for longer than the time
chosen in Setup (10 minutes by default). `/api/state` reports this as
`lastActivityAt` on active jobs: the modification time of the job's stdout log,
or `null` before its first output, which never counts as quiet.

### Setup

Four tabs. The band says how each one is doing, in the same colours as Now, and
a click on a comet opens what it stands for.

| Page | Route | Holds |
|---|---|---|
| Routing | `#/setup?task=` | Who takes each task now, who comes next and why a step is skipped, exactly as `route()` answers; switch, test prompt, reset and removal per model; the OpenCode models and their order |
| Accounts | `#/accounts?account=` | Antigravity accounts as tanks filled to the quota left, and how the next one is chosen |
| Approvals | `#/approvals` | Routing proposals and warnings (learnings) to answer, each with Undo; warnings in use; models no task uses |
| Preferences | `#/preferences` | Quiet time, low-quota limit, theme and moving characters, saved in this browser; under the hood: agent commands, what was changed by hand, failure rules, time limits, tools and paths |

- **Turning a model off** writes a hold, and its tasks move to the next choice.
- **Turning a whole CLI off** (the switch next to its name) is for one you do not
  use, or no longer pay for. Every CLI has its row, installed or not. The hub then acts as if it were not installed: no
  task goes to it, `delegate`, `task_assign` and `job_reply` refuse it with
  `cli_off`, its quota is not read, and it disappears from **Now** instead of
  showing as down or out of quota. A job already running finishes. Its model
  settings are kept for when you turn it on again. Claude Code has no switch.
  The free and Go pools of OpenCode have one switch each.
- **Removing a model** is offered when its CLI no longer lists it. The model
  leaves its chains, and a reviewer that ran beside it carries on alone. It
  stays on the page so it can be put back.
- **Send a test prompt** asks first, because it spends quota. So does picking an
  OpenCode model that is not free.
- **Quiet time** is dragged over the longest silence of each recent job, which
  the hub records as `longestQuietMs` when the job ends. A job that never wrote
  has no reading.

`#/agents`, `#/providers`, `#/cloud`, `#/config` and `#/tools` lead to the page that
took them over. Any other address leads to `#/now`.
Press `r` to refresh.

**Diff stats.** A write-mode job in a git work tree shows a GitHub-style
`+X −Y · N files` summary (polled every 5s while a job's row is open; a
finished job reads the persisted snapshot, so it survives worktree deletion) plus a per-file
table in the job detail view. Read-mode and non-git jobs show nothing — no
baseline was ever captured, and that is never an error. The measured file
list is capped at 200 entries (`truncated: true` when more changed); the
`+X −Y · N files` totals always reflect the true count. Additions/deletions
come from `git diff --numstat` against the baseline HEAD captured at job
start (so a commit the agent makes during the run is still measured) plus
untracked files counted as additions; a binary file is reported as
`binary: true` with 0 lines either way. When an implementation handoff
declares `changedFiles` for the same workflow/step, an informational
`changedFilesMismatch` is attached — it never blocks or fails anything.

The UI is a React 19 + TypeScript + Vite + Tailwind v4 app in the `dashboard/`
workspace, using shadcn/ui components on Base UI, with TanStack Router (hash
history) and TanStack Query. It is built to `dashboard/dist/` and served
read-only from there — see Install for the build step.

| Route | Method | Body | Notes |
|---|---|---|---|
| `/` and dashboard assets | GET | — | Built app (`index.html` + hashed assets), served from an exact-match allowlist; 503 with a build hint when `dashboard/dist/` is missing |
| `/api/state` | GET | — | `{agents, jobs, subagents, events}` |
| `/api/config` | GET | — | `{delegationMap, discovery, timeouts, breaker, ttlMs, agentHubHome, writeAllowlist, breakerState, overrides, process}` |
| `/api/routes` | GET | — | `{tasks: [{taskType, why, steps: [{agent, model, state: 'now'\|'next'\|'skipped', reason, models?, parallel?}]}], removed: [{agent, model, tasks}]}`: what `route()` would answer now for every task type |
| `/api/metrics` | GET | — | Same rows as `agents_metrics`; `?groupBy=agent,model,mode,taskType` |
| `/api/providers` | GET | — | Snapshot of agys profiles, quota buckets, mode, source, and selected profile |
| `/api/providers/mode` | POST | `{mode: 'off'\|'profile'\|'auto', profile?}` | Switch agys mode (persisted to `agys-mode.json`; invalidates sync profile cache) |
| `/api/agy-line` | GET, PUT | `{line}` (PUT) | `{catalogAvailable, lines: [{id, efforts, accounts}], chosen, inUse}`: the Antigravity line every agy task uses (persisted to `model-policy.json`); `line: null` goes back to the pinned one |
| `/api/agy-line/effort` | PUT | `{taskType, effort}` | Changes the effort of one task's Antigravity step, among those the line in use offers; answers like `/api/agy-line` |
| `/api/execution-graph` | GET | — | Lineage DAG of executions across workflows; `?rootExecutionId=` filters to subtree |
| `/api/proposals` | GET | — | `{proposals}` |
| `/api/proposals/refresh` | POST | — | Recompute proposals from current metrics and store new pending ones |
| `/api/proposals/:id/accept` | POST | — | Accept a pending proposal (supersedes the previous accepted one for that task type) |
| `/api/proposals/:id/reject` | POST | — | Reject a pending proposal (7-day cooldown before the same task type is proposed again) |
| `/api/proposals/:id/reopen` | POST | — | Undo: makes an accepted or rejected proposal pending again |
| `/api/learnings` | GET | — | `{learnings}`; `?status=pending\|approved\|rejected` |
| `/api/learnings` | POST | `{text, agent?, model?, taskType?, sourceJobId?}` | Creates a **pending** learning (201) |
| `/api/learnings/:id/approve` | POST | — | Approves a learning so matching root turns get it |
| `/api/learnings/:id/reject` | POST | — | Rejects a learning |
| `/api/learnings/:id/reopen` | POST | — | Undo: makes an answered learning pending again |
| `/api/learnings/:id` | DELETE | — | Deletes a learning |
| `/events` | GET | — | SSE stream of `events.jsonl` |
| `/api/jobs/:id/cancel` | POST | — | Cancels a running job |
| `/api/jobs/:id/result` | GET | — | Same payload as `job_result`; `?maxLines=&tailLines=` |
| `/api/jobs/:id/diff-stats` | GET | — | `{diffStats}`: the persisted snapshot for a terminal job, or a short-TTL-cached live computation for a running write-mode job; `null` for a read-mode or no-baseline job |
| `/api/agents/refresh` | POST | `{agent?, model?, ping?}` | No body = all pairs, L0-L2. `ping:true` runs L3 for exactly one agent+model. |
| `/api/discovery/refresh` | POST | — | Forces a fresh discovery pass, ignoring the TTL |
| `/api/overrides` | POST | `{agent, model, hold?, removed?, breakerReset?:true}` | Sets a manual hold, removes the model from its chains and/or clears breaker history. `opencode` + `@free` or `@go` holds that whole pool, and any agent + `*` turns the whole CLI off |
| `/api/overrides/:agent/:model` | DELETE | — | `model` must be URL-encoded (model ids contain `/`) |

**Security**: the dashboard binds only to `127.0.0.1` and is meant for the
local user. It also defends against a hostile web page open in the same
browser, because that browser connects from loopback too:

- Every request must carry a loopback `Host` header (`127.0.0.1`,
  `localhost` or `[::1]`, any port). This blocks DNS rebinding. Otherwise 403.
- Every state-changing request must come from a loopback address and use
  `Content-Type: application/json`, so a cross-origin browser request needs a
  CORS preflight the server never grants (415 otherwise). When an `Origin`
  header is present it must be the dashboard's own loopback origin (403).
- Request bodies are capped at 64 KiB (413) and must be valid JSON (400).
- Pages and assets send `Content-Security-Policy: default-src 'self';
  script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'
  data:` with no inline script or style, plus `X-Content-Type-Options:
  nosniff`. `style-src 'self'` is still enforced: the app runs Base UI with
  `CSPProvider disableStyleElements`, and chart colors come from CSS variables
  instead of injected styles.

There is no authentication: any local process can call the API. Do not
expose the port beyond loopback (no reverse proxy, no port-forward to a
shared network).

