# Error recovery and self-improvement

- [Route skipped reasons and model policy](#route-skipped-reasons-and-model-policy)
- [Failure handling by errorKind](#failure-handling-by-errorkind)
- [Handling primary:null](#handling-primarynull)
- [Self-improvement loop](#self-improvement-loop)

## Route skipped reasons and model policy

When `route` filters out a candidate before execution, it records `{agent, model, reason}` in
`skipped`:

- `held` — manual hold set by a human in the dashboard overrides; report to the user instead of
  routing around it.
- `cli_off` — the user turned that whole CLI off in the dashboard, so they do not use it: carry on
  with the next candidate and do not report it. Starting a job on it throws with code `cli_off`.
- `cli_not_found` — CLI binary is missing from `PATH`; report to the user so it can be installed
  or configured.
- `cached_unavailable` — recent preflight marked that agent/model pair unavailable.
- `breaker_open` (or `breaker_open:<class>`) — circuit breaker tripped after recent failures.
- `pool_empty` — an `opencode` pool (`@free` or `@go`) expanded to zero allowed models (catalog
  unavailable or every model blocked by policy).
- `missing_capabilities:<list>` — candidate lacks a capability required by the `taskType` (such as
  `browser` for `ui-test`; the page under test must already be running).
- `model_blocked` — returned as `skipped` reason or thrown with error code `model_blocked` when a
  model is blocked by the dashboard model policy; pick an allowed model or ask the user to allow
  it rather than retrying.

## Failure handling by errorKind

| `errorKind` | Meaning | Action |
|---|---|---|
| `quota` | 429 / `RESOURCE_EXHAUSTED` or rate limit | Retriable on next fallback; repeats >=2 in 30 min open the circuit breaker. Report reset time to the user when the chosen primary is exhausted. |
| `canceled` | `agy` auto-denied a permission prompt (`status:CANCELED`, empty text, exit 0) | Retriable once; if it repeats, the task requires a mode or tool the CLI will not grant headless. |
| `billing` | Provider returned 402 / insufficient balance | Not retriable on that model; a single failure opens the breaker immediately. Route to a free model. |
| `model_unavailable` | CLI (such as `copilot`) rejected an explicit `--model` id | Not retriable on that id; switch to `auto` or an allowed catalog model. |
| `invalid_model` | `agys` or CLI rejected an effort/model selection at startup | Non-retriable on that selection; the supervisor reroutes across fallbacks like `quota`. |
| `timeout` | Turn genuinely abandoned by the CLI's own timeout or the hub's kill; resuming it returns `UNFINISHED`. | Partial streamed text stays in `job_result`. Retry via `job_reply` on the same `sessionId` with a narrower ask rather than a cold re-delegate (latency varies 4s–300s+). |
| `empty` | Stream dropped output (`opencode`) or `agy` returned `status:SUCCESS` with no text | Retriable once via `job_reply` on the same `sessionId` (or fresh `delegate` if no session exists). |
| `crash` | Missing result envelope or unexpected process exit | Not retriable unchanged; inspect the error and adjust the task or inputs. |
| `read_mode_violation` | Read-mode job with strict guard (`AGENT_HUB_READGUARD=strict` or `isolation:'in-place'`) saw the tree change | Inspect `git status` and re-run with default `isolation:'auto'` so `agy` uses a scratch copy. |
| `orphaned` | The hub stopped and the agent ended without a final answer | What it said is in the result, and a scoped write is in `scope.patch`. Start a fresh `dispatch` or `delegate` if you need the rest. |
| `apply_conflict` | Scoped writer succeeded, but your tree or another writer modified the same lines | Nothing applied; inspect `scratchWrite.patchPath` (`scope.patch`) and apply manually or re-run. |
| `scratch_unavailable` | Could not create scratch copy (non-git dir, no commits, too many untracked files, ignored `cwd`) | Fix the condition in the error message or run in a secondary worktree without `writeScope`. |
| `auth` | CLI not authenticated | Not retriable; ask the user to sign in. |
| `not_terminal` | `job_reply` called while parent job is still running | Wait for a terminal status before replying. |
| `no_session` | `job_reply` called on a job with no recorded `sessionId` | Start a fresh `dispatch` or `delegate` instead. |
| `unsupported` | `job_reply` called on an agent without session resume (e.g. `copilot`) | Nothing spawned; start a fresh `dispatch` or `delegate` instead. |

Other write/verification statuses you may see: `incomplete` (`agy` background-command idle-kill
marker), `worktree_denied` (`mode:'write'` on primary checkout without `writeScope` or
`WRITE_ALLOWLIST`), and `locked` (another write job holds the lock on that `cwd`).

## Handling primary:null

When every candidate in a `taskType` chain is skipped, breaker-open, or filtered out by quota
gates, `route` returns `primary:null` with `skipped` details and `reason`. Handle the task directly
in your own session or through your host's native subagents, and summarize the skipped reasons if
the user expected external execution.

## Self-improvement loop

The hub records metrics and candidate improvements, while keeping mutations human-gated:

- **Propose a gotcha:** when you encounter a reproducible agent/model/taskType quirk, call
  `learning_propose({text, agent?, model?, taskType?, sourceJobId?})`. It saves as `pending`;
  once approved at `#/approvals?tab=learnings`, matching root turns prepend up to 3 sanitized
  learnings (300 chars each).
- **Gather comparison evidence:** `learning_probe({learningId})` runs 2 parallel read jobs (with
  and without the pending learning, defaulting task/`cwd` from `sourceJobId`);
  `learning_probe_result({probeId})` stores the diff and a `verdictHint` for the reviewer. Probing
  costs 2 jobs and never auto-approves.
- **Routing reorder proposals:** `#/approvals?tab=proposals` surfaces chain-reorder proposals once
  an alternative's 95% Wilson lower bound beats the current primary's upper bound (10+ samples
  each). Only human acceptance applies a reorder, which `route` then reports as `appliedProposal`.
  Check `agents_metrics` first.
- **Adaptive timeouts:** once an agent/model/taskType pair reaches 10 samples, timeouts adjust
  automatically from observed p95 (`p95 * 1.5`, capped at 3600s); inspect values with `agents_metrics`.
