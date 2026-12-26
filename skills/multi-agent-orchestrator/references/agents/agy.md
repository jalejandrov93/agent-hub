# agy (Antigravity) — reference

## Contents

- [What it is for](#what-it-is-for)
- [Headless invocation (what agent-hub's adapter builds)](#headless-invocation-what-agent-hubs-adapter-builds)
- [Model tiers](#model-tiers)
- [Prompt patterns, batching, and anti-patterns](#prompt-patterns-batching-and-anti-patterns)
- [Multi-account profiles (agys)](#multi-account-profiles-agys)
- [Health / quota signal](#health--quota-signal)
- [Gotchas (measured)](#gotchas-measured)
- [No-MCP fallback](#no-mcp-fallback)

## What it is for

`agy` provides a separate quota for context compression: it reads files and returns a concise
summary into the orchestrator's context. Delegate when the files to read far outweigh the answer
plus any verification reads needed to trust it; read directly when the answer is inherently long
or needs line-by-line auditing.

## Headless invocation (what agent-hub's adapter builds)

```
agy -p "<task>" --output-format stream-json --model <model> --mode plan|accept-edits \
    --add-dir <cwd> --dangerously-skip-permissions [--print-timeout <timeoutS>s] \
    [--conversation <sessionId>]
```

- `mode:'read'` maps to `--mode plan` and `mode:'write'` maps to `--mode accept-edits` because
  agy only accepts those two `--mode` values.
- **Read mode is not enforced by agy**: `--mode plan` can write files with or without
  `--dangerously-skip-permissions`. On the MCP path, the hub runs agy read jobs in a managed
  scratch copy of your checkout (`AGENT_HUB_HOME/scratch/`, including uncommitted and untracked
  files, cleaned up when the job ends), so pass your own checkout as `cwd` without creating a
  worktree yourself. Writes inside the scratch copy are discarded and listed in
  `isolation.discardedPaths`, keeping commits, branches, and config out of your repository. An
  absolute-path write into your checkout bypasses the copy and surfaces as
  `readGuard.level:'warn'`, so keep absolute checkout paths out of the task text. Passing
  `isolation:'in-place'` runs in your tree under the strict guard (`errorKind:'read_mode_violation'`
  on any file change).
- **No-tests/builds guard (MCP path only)**: agy auto-detaches slow `run_command` calls into
  background tasks and kills them on idle-exit while still reporting `SUCCESS`. On the MCP path,
  the hub prepends a fixed guard instructing agy to write code and an unexecuted RED test only and
  to leave tests, builds, dev servers, and installs to the hub. Pass verification commands via
  `verify` on `delegate`/`dispatch` so the hub runs them in the foreground after the job ends.
- `--add-dir <cwd>` is required for hosted Claude models (`claude-sonnet-4-6`,
  `claude-opus-4-6-thinking`): without it they answer *"You don't have an active workspace set"*
  and leave the filesystem untouched, whereas Gemini models inherit `cwd` anyway. A `sonnet` review
  returning `INSUFFICIENT_EVIDENCE` at baseline token count signals a missing workspace rather than
  zero findings — check `--add-dir` first.
- `--print-timeout <timeoutS>s` sets agy's turn timeout to the hub's resolved `timeoutS`. The
  hub's hard kill fires `KILL_GRACE_S` (30s) later so agy can exit gracefully with partial output.
- `--conversation <sessionId>` resumes a prior turn for `job_reply` and allows `mode` to switch
  between turns (verified live: `plan` -> `plan` with feedback -> `accept-edits`).
- Result parsing (`stream-json`, NDJSON): `init`, `step_update` (`agent_response` `text_delta`
  kept as partial/fallback text), and `result` (whose nested `.result` carries `.status`,
  `.response`, `.usage.total_tokens`, `.conversation_id`, and `.duration_seconds`). Legacy
  single-line `--output-format json` envelopes also parse.

## Model tiers

Live model ids come from `route({taskType, includeCatalog: true})` or `agy models` because the
catalog moves over time. Start at `low`, and escalate only when `low` answers
`INSUFFICIENT_EVIDENCE` or returns a provably wrong answer.

The user picks the Gemini line in the dashboard (Setup → Routing), so `route()` may answer
`gemini-helium-*` where this table says `gemini-4-hydrogen-*`: same efforts, same uses. The
user can also raise a task to `-xhigh`. Use the model `route()` returns.

| Model | Tier | Use it for |
|---|---|---|
| `gemini-4-hydrogen-low` | cheap | recon, single-file facts, inventories, greps, counts |
| `gemini-4-hydrogen-medium` | cheap | multi-file lookups with light reasoning, mechanical edits |
| `gemini-4-hydrogen-high` | mid | call-chain-trace, cross-module tracing, 1M ctx, `ui-test` |
| `gemini-3.1-pro-low` / `-high` | mid / expensive | second architectural opinion, dense reasoning |
| `claude-sonnet-4-6` | mid | adversarial diff review, judge (hosted Claude, zero host Claude quota) |
| `claude-opus-4-6-thinking` | expensive | architecture, hardest review, disagreement resolution |
| `gpt-oss-120b-medium` | mid | opinion diversity on a contested call |

## Prompt patterns, batching, and anti-patterns

Use concrete shapes in `task` prompts (works the same in MCP `delegate`/`dispatch` and `agy-run.sh`):

- **Locate**:
  `"Which files under src/ define a cache key? One relative path per line."` (`low`, max 15 lines)
- **Bounded fact**:
  `"Does src/cache/keys.ts define a buildSessionKey helper? Answer yes/no plus the line number."` (`low`, max 3 lines)
- **Inventory with positions**:
  `"In src/config/loader.ts, list exported functions that read environment variables. One per line as name:line."` (`low`, max 15 lines)
- **Compress an artifact**:
  `"Read /tmp/ci.log. List only the failing test names and their assertion messages."` (`low`, max 30 lines)
- **Adversarial review on the agy quota**:
  `"Review the diff in src/router.ts for correctness and edge cases. List concrete defects as path:line — claim. No praise, no summary."` (`sonnet`, max 40 lines)

**Batching:** Every call carries a `~21k` input-token baseline (from global `~/.gemini/GEMINI.md`,
~80KB), so packing related questions into one numbered prompt costs roughly a third of separate
calls:

```
Answer as three numbered blocks, max 5 lines each:
1) Which files import parseConfig?
2) Where is CONFIG_PATH read?
3) Does any client module read it directly?
```

| Anti-pattern | Why it fails | Do instead |
|---|---|---|
| "Map this module" with no shape | 108s and ~27k tokens of `file://` noise | Name the exact fields and line budget |
| Relying on `--json-schema` | Returned empty `structured_output` while text held the answer | Shape the output in the prompt |
| Several small sequential calls | Each call pays the baseline input cost | Batch related questions as numbered blocks in one task |
| Delegating a design decision | Re-reading the files to verify pays both quotas | Use `agy` for evidence and decide in the orchestrator |
| Writing into off-limits paths (migrations, generated files) | `agy` does not load repo rules on its own | State off-limits paths inline and exclude them from `writeScope` |
| Calling raw `agy -p` without a wrapper or hub | Drops the output contract and floods context | Use the `agent-hub` MCP tools or `scripts/agy-run.sh` |
| Assuming `agy` read the repo's `GEMINI.md` | Only global `~/.gemini/GEMINI.md` is auto-loaded | Restate load-bearing rules inline (or use `agy-run.sh`) |

## Multi-account profiles (agys)

`agys` is a separate CLI that isolates multi-account `agy` profiles under
`~/.agys/profiles/<name>/` by overriding `HOME`, wrapping invocations as
`agys run <profile> -- <agy argv>`.

- **Modes and precedence** (highest to lowest):
  1. `AGENT_HUB_AGYS_PROFILE=<name>`: forces `mode: 'profile'` for that account.
  2. `AGENT_HUB_AGYS=auto|off`: forces `auto` or `off` at the process level.
  3. Dashboard setting in `AGENT_HUB_HOME/agys-mode.json` (`{ mode, profile }`).
  4. Default: `auto`.
- **Load-aware rotation (`auto` mode)**: selects the non-exhausted profile with the highest score
  for the job's model group (Gemini vs Claude/GPT):
  `remainingQuota(profile, modelGroup) - 0.15 * inFlightJobs(profile, modelGroup)`.
  Ties break by least-recently-assigned, priority, then name. Snapshots (`agys list`,
  `agys quota --json`) cache for 60s, while selection recomputes per call with a 10s in-process
  reservation so same-tick bursts spread across accounts.
- **Per-call `profile` parameter**: `delegate` and `dispatch` accept `profile` for `agy` jobs only
  (passing it for another agent or non-agy routed candidate fails fast). The value is validated
  against `agys list`, overrides both `auto` and global pins (even under `mode: 'off'`), and sets
  `profileStatus: 'pinned'`. In `dispatch()`, candidate failover keeps the pinned profile fixed.
- **Safe degradation**: if `agys` is missing from `PATH` or fails, the resolver returns
  `{ profile: null, status: 'unavailable' }` and `agy` runs unchanged as a plain `agy` process.
- **Sharing base setup (`agent-hub agys sync`)**: symlinks `~/.gemini/GEMINI.md`, `skills`,
  `antigravity/skills`, `antigravity-cli/skills`, and `config/mcp_config.json` into every
  `~/.agys/profiles/<name>/.gemini/`. Pass `--dry-run` to preview changes without writing, or
  `--mcp-merge` to merge base `mcpServers` into a per-profile `mcp_config.json` copy instead of
  symlinking it.
- **Observability and `invalid_model`**: job records and `job.started`, `job.finished`, and
  `job.failed` events carry `profile` and `profileStatus` (`selected`, `fallback`, `pinned`,
  `exhausted`, `unavailable`). The hub passes suffixed model ids untouched; if `agy` rejects a
  model or `--effort` flag (`invalid model selection`, `--effort is not supported for model ...`),
  it is classified as `errorKind: 'invalid_model'` and rerouted to the next chain candidate like a
  quota error.

### Fan-out across accounts

Launch N `dispatch` calls in one turn with distinct `label`s and let `auto` mode spread them
across accounts (since the score penalizes in-flight jobs per account), or pin `profile` per call
when you need a specific account. Give parallel writers disjoint `writeScope`s, and watch
`profileStatus` (plus `quotaExhaustedUntil` under `AGENT_HUB_QUOTA_ROUTING=skip`) for exhausted
accounts.

## Health / quota signal

- `agy models` is the L1 listing check.
- CodexBar reads `antigravity` quota split into Gemini vs 3p (Claude/GPT) windows, alongside
  `agys quota --json` per profile. The circuit breaker opens for an agent+model pair after two or
  more `quota` or `canceled` `job.failed` events within 30 minutes.
- Typical refresh cadence: Flash tier ~5h, Pro/Claude tiers weekly.
- Ignore `cli.log` `"not logged in"` lines — models still listed and ran with that line present.

## Gotchas (measured)

1. **Silent cancel.** Headless `agy` auto-denies any tool needing a permission prompt and exits 0
   with `status:CANCELED` and an empty response. The hub passes `--dangerously-skip-permissions`
   and classifies non-`SUCCESS` statuses as errors rather than trusting the exit code.
2. **`--json-schema` is unreliable.** It returned `structured_output:{"files":[]}` while free text
   held the answer; shape output through the prompt instead.
3. **`agy -p` does not auto-load repo `GEMINI.md` / `CLAUDE.md`.** Only the global
   `~/.gemini/GEMINI.md` reaches it, so restate load-bearing repo rules inline on MCP calls (or use
   `agy-run.sh`, which injects `<cwd>/GEMINI.md`).
4. **Latency varies widely and timeouts abandon the turn.** Measured runs on `low` ranged from 4s
   to over 300s, and `medium`/`high` runs reached 278s/303s. Static timeouts in `config.mjs`
   (`DEFAULT_TIMEOUTS_S`) are 300s (`low`), 600s (`medium`), 900s (`high`/rest), and 1200s
   (`xhigh`). When agy's `--print-timeout` fires, it prints `[agy] print timeout after <n> with
   turn in progress; returning partial output` and exits 0 with `status:SUCCESS` and an empty
   response (resuming returned `UNFINISHED`). The hub classifies this as `errorKind:'timeout'` and
   records `sessionId` and streamed `text_delta` so `job_reply` can resume the conversation.
5. **Classic `gemini` CLI WSL hang.** The older `gemini` CLI hangs under WSL; keep a timeout on
   every probe.

## No-MCP fallback

When `agent-hub` is unavailable, run [scripts/agy-run.sh](../../scripts/agy-run.sh):

```bash
skills/multi-agent-orchestrator/scripts/agy-run.sh \
  --task "<question>" [--model low|medium|high|pro|sonnet|opus|oss] \
  [--max-lines N] [--timeout S] [--write] [--raw] [--cwd DIR] [--out PATH] [--no-rules]
```

Aliases map `low`/`medium`/`high` -> `gemini-4-hydrogen-{low,medium,high}`, `pro` ->
`gemini-3.1-pro-high`, `sonnet` -> `claude-sonnet-4-6`, `opus` -> `claude-opus-4-6-thinking`, and
`oss` -> `gpt-oss-120b-medium`. It writes the full response to a scratch file and prints only a
header (`model · seconds · tokens · lines · mode`), the file path, and the first `--max-lines`
lines, so use it instead of a raw `agy` call. It prepends the output contract, passes
`--dangerously-skip-permissions` and `--add-dir`, and injects `<cwd>/GEMINI.md` (<8KB). Because
`agy-run.sh` calls `agy` directly and does **not** get the hub's no-tests/builds guard, restate in
`--task` that `agy` should write code and an unexecuted RED test only without running tests,
builds, or dev servers.
