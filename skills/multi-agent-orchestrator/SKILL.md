---
name: multi-agent-orchestrator
description: >
  Orchestrates bounded read, review, research, and scoped-write subtasks across local and cloud
  agents (agy/agys, opencode, copilot, codex, jules) via the `agent-hub` MCP server, for parallel
  fan-out, context compression, external quota offloading, cross-model second opinions, or
  unattended cloud PRs. Trigger: multi-agent, delegate, orchestrate, parallelize, agent team,
  agent swarm, second opinion, save tokens, "agy", "antigravity", "agys", "gemini", "gemini flash",
  "opencode", "muse", "copilot", "codex", "jules", free model, cheap model, which agent,
  don't burn Claude, distribute this task, use all agents, adversarial review, revalidate agents,
  agent-hub dashboard.
license: MIT
metadata:
  author: jalejandrov93
  version: "3.0"
---

## When to delegate vs. handle locally

Apply the break-even rule before spawning an external worker:

```
tokens(files the worker reads)  >>  tokens(answer returned) + tokens(verification you still need)
```

People often skip the third term. If you have to reopen the same files to trust the answer, you
paid two quotas for one result. Delegate when the useful output is a *location*, *list*, *count*,
or *summary*; keep judgments you must audit in your own session.

Handle work locally when it depends on instructions, hooks, or context already loaded in your
current session, when the output is inherently long, or when silent mistakes are costly and hard
to spot. Keep secrets, `.env` contents, credentials, and tokens out of `task` strings, `cwd`
trees passed to read workers, and write-mode diff reviews, because external CLIs run outside your
host's sandbox.

## Default execution model

Use `dispatch` by default: it resolves routing, retries transient startup failures, falls back
along the chain, and deduplicates identical requests (`label` keeps N identical fan-out calls
separate; `fanout:true` launches declared `parallelWith` pairs together). Reserve `route` +
`delegate` for inspecting routing or pinning a specific agent, model, or profile. Call
`agents_status` (`refresh:true` bypasses the 15-minute discovery cache) or `agents_metrics`
(success rate, p50/p95 latency, error kinds per pair) when health or history should decide. Pass
the same `taskType` to `dispatch`, `route` and `delegate`: it feeds metrics, adaptive timeouts and
learnings. Hosts that surface MCP prompts also get `recon`, `adversarial-review` and `guided-write`.

Check `agents_quota` (or the cached `quota` annotation on `route` candidates) before a costly
delegation: by default the hub does not skip exhausted pairs (only `AGENT_HUB_QUOTA_ROUTING=skip`
does; codex has its own gate). When a chosen candidate is `held`, `cli_not_found`, or
quota-exhausted, tell the user with the reset time instead of routing around it, because
overriding a human hold or spending an exhausted account is the user's decision.

Candidates marked `runsOn:'host'` (`agent:'claude'`) in the routing result are host-run tiers: execute them in your
own loop or via your host's native subagents rather than passing them to `delegate`; when running
in Claude Code, see [references/hosts/claude-code.md](references/hosts/claude-code.md). A
`primary:null` result means no external candidate is usable, so handle the task yourself.

Launch independent jobs in one turn (`waitMode:'none'` on `dispatch`). Hosts supporting the MCP
Tasks extension are notified automatically when jobs finish; otherwise wait in batches with
`job_wait({jobIds})` in slices of at most 60s (`until:'any'` handles each completion as it
arrives; re-call with the returned `pending`) or check `job_status`, and continue useful local
work meanwhile. Both report `timing: {elapsedS, timeoutS}` so you can judge whether to keep
waiting, cancel, or fan out more. To stop a running job, `job_cancel` signals the whole
process group via a SIGINT → SIGTERM → SIGKILL ladder (see
[references/agents/opencode.md](references/agents/opencode.md)).

Read `job_result` head-first (default 20 lines) and open `fullPath` only when the head lacks the
evidence you need. Synthesize findings across workers and flag disagreements instead of pasting raw
output.

## Writing worker briefs (task)

- Specify the exact output shape and a strict line budget for recon or extraction on verbose CLIs.
  On `agy`, an unshaped prompt measured 108s / ~27k tokens versus 4s / 233 tokens with an explicit
  contract. Shape structure in prose rather than relying on `--json-schema` flags.
- Batch related questions into one `task` as numbered blocks because each CLI call pays a large
  startup baseline (`agy` loads ~21k tokens at startup).
- Restate load-bearing repository rules inline, because external workers start cold and may not
  auto-load `AGENTS.md`, `CLAUDE.md`, or `GEMINI.md`.
- Pass `output:'review'` for structured findings in `job_result.review` (fall back to text if
  `reviewError` is set).
- Put test, build, and lint commands in `verify` instead of the `task` prose. Ask write workers
  for code and an unexecuted RED test only, because `agy` silently kills slow background commands
  while reporting `SUCCESS`. Example: `verify:[{name:'tests', argv:['npm','test']}]` (also
  `expectExitCode`, `cwd`, `timeoutS`; kinds `argv`/`artifact`/`diff`/`schema`). The hub runs the
  checks in the foreground, never through a shell, only after the job reaches `succeeded`; a
  failing check never changes job `status` or trips a breaker, so read `verification.ok` and
  `verification.checks[]` (`name, ok, exitCode, durationMs, outputTail`). A job that ends
  `incomplete`/`failed`/`canceled` reports `{ok:null, skipped:true, reason}`: never ran, not failed.
- For parallel edits in your checkout, use `mode:'write'` with `writeScope` globs. The worker runs
  in a scratch copy and only in-scope diffs apply; inspect `scratchWrite.discardedPaths` and
  review `git diff` before committing, since you own git.

## Task types

Pass one of these 12 exact `taskType` names to `dispatch` or `route` (unknown values throw):

- `recon` — locate symbols, files, counts, and structure
- `call-chain-trace` — trace multi-hop execution across files
- `research` — broad codebase or documentation synthesis
- `triage` — fast classification and initial narrowing
- `second-opinion` — cross-model check on a design or bug
- `adversarial-review` — parallel dual-model blind code review
- `github-context` — GitHub issues, pull requests, and repo metadata
- `mechanical-edit` — bounded, straightforward code changes
- `implementation-with-repo-rules` — edits needing host-loaded repo instructions
- `architecture` — high-level system design decisions
- `structured-mechanical` — low-reasoning, format-bound host work
- `ui-test` — browser verification via Playwright MCP

The live agent and model chain comes from `route({taskType})` rather than a static table because
model catalogs move. Pass `includeCatalog:true` only when you need live model ids, as full catalogs
add several kilobytes of context.

## References (load on demand)

- [references/execution-patterns.md](references/execution-patterns.md) — parallel reads, scoped
  writers, worktree writes, `job_reply` workflows, task headers, and deferred-issues ledger.
- [references/error-recovery.md](references/error-recovery.md) — `errorKind` recovery table,
  `route` `skipped` reasons, `primary:null` fallback, and the learning/proposal loop.
- [references/cloud-jules.md](references/cloud-jules.md) — unattended cloud PR delegation via Jules
  (`jules_*` tools, check/resume, and cancel semantics).
- [references/dashboard-and-ops.md](references/dashboard-and-ops.md) — dashboard deep links,
  `overrides.json` policy, event watcher, and no-MCP CLI fallbacks.
- [references/hosts/claude-code.md](references/hosts/claude-code.md) — running `claude` tiers via
  Claude Code's Agent tool, hook observability, and repo-rule boundaries.
- [references/agents/agy.md](references/agents/agy.md) — Antigravity (`agy`) and `agys`
  multi-account profiles, model groups, latencies, and CLI quirks.
- [references/agents/opencode.md](references/agents/opencode.md) — OpenCode `@free`/`@go` pools,
  model policy, `variant` effort, and cancel kill ladder.
- [references/agents/copilot.md](references/agents/copilot.md) — GitHub Copilot `auto` usage,
  subscription allowlists, and `github-context` notes.
- [references/agents/codex.md](references/agents/codex.md) — Codex CLI usage, quota gating on
  `triage`/`mechanical-edit`, and fallback behavior.
