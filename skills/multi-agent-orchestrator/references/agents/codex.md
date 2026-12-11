# codex (OpenAI Codex CLI) — reference

## What it is for

`codex` is a limited-quota fallback (`tier: 'limited'`, model `default` in the hub's model registry).
Each call carries a ~17-19k-token baseline (its system prompt), so batch related questions into
one task. Because plan quota is scarce, the hub's `DELEGATION_MAP` places `codex` only as
the last-resort fallback in `triage` (read) and `mechanical-edit` (write). `default` tells the
adapter to omit `-m` and let the CLI pick its configured model. Default timeout: 600s.

## Quota gate (`triage` and `mechanical-edit`)

Unlike other agents whose quota data is informational by default, `codex` has a dedicated quota
gate for `triage` and `mechanical-edit` based on its most
constrained CodexBar `codex` window (`primary`, optional `secondary`/`tertiary`):

- **Below 20% remaining**: dropped from the chain entirely so scarce quota is preserved.
- **At or above 50% remaining and on pace** (`usedPercent / 100 <= elapsedFraction`): promoted to
  position 2 instead of sitting last.
- **Unknown, stale, or unavailable quota**: left unchanged in its last-resort slot.

## Read/write behaviour and headless invocation

`codex` enforces read mode in its own sandbox (`readPolicy = 'enforced'`), so read jobs may run in
the caller's checkout without a scratch copy:

```
codex exec --json --skip-git-repo-check [--ignore-user-config] \
    -s read-only|workspace-write -C <cwd> [-m <model>] "<prompt>"
```

- `mode:'read'` sets `read-only`; `mode:'write'` sets `workspace-write`.
- The prompt is passed as the final argv element, never via stdin (`spawnDetached` sets stdin to
  `'ignore'` because `codex exec` blocks indefinitely if stdin stays open; `"Reading additional
  input from stdin..."` on stderr is normal noise).
- `--ignore-user-config` is opt-in via `AGENT_HUB_CODEX_IGNORE_USER_CONFIG=1`; by default the hub
  respects `~/.codex`.

## Session resume

`codex` supports `sessionResume`: `parseResult` captures `sessionId`
from the `thread.started` event's `thread_id`, and `job_reply` invokes:

```
codex exec resume --json --skip-git-repo-check [--ignore-user-config] \
    -c sandbox_mode="read-only|workspace-write" [-m <model>] <sessionId> "<prompt>"
```

Because `codex exec resume` does not accept `-s`/`--sandbox` or `-C`/`--cd`, the adapter sets the
sandbox via `-c sandbox_mode="..."` and relies on the spawned process `cwd` (inferred from
`codex exec resume --help`, not yet verified live).

## Health signals and parsing

- `codex` exposes no model-list command (`listModels()` returns only `default`), so model
  autodiscover produces no gaps. Quota is read from CodexBar provider `codex`, and repeated
  failures trip the circuit breaker.
- JSONL parsing joins `item.completed` events of `item.type === 'agent_message'` and reads usage
  from the last `turn.completed` event (`input`, `cachedInput`, `output`, `reasoning`).
- `turn.failed` is the failure signal (`item.completed` with `item.type === 'error'` is a
  recoverable warning): 429/rate/quota -> `quota`, 401/403/auth -> `auth`, 400 model error ->
  `model_unavailable`, other -> `crash`. Missing `agent_message` without `turn.failed` classifies
  as `empty`, and hard timeouts classify as `timeout`.
