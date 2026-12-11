# Orchestrator & Hub Evaluation Kit (`bench/orchestrator-eval`)

A human-driven before/after evaluation protocol and reporting kit for comparing `multi-agent-orchestrator` skill revisions and `agent-hub` configurations across any MCP-capable orchestrator (Claude Code, OpenCode, Codex, etc.).

## Contents

- `scenarios.json` — 14 reproducible scenarios across 6 categories (`no-delegate`, `parallel-read`, `scoped-write`, `error-recovery`, `agys-fanout`, `cloud`) targeting this repository.
- `../../scripts/eval-report.mjs` (`npm run eval:report`) — summarizes job records recorded under `AGENT_HUB_HOME`.

## Evaluation Protocol

1. **Select baseline and candidate refs**
   - **Baseline**: git ref of the previous skill/hub revision (e.g., `main` or the pre-refactor commit).
   - **Candidate**: git ref under test (e.g., `feat/skills-v3-refactor`).
   - Install/load the target skill and MCP server build for each arm before running its pass.

2. **Choose orchestrators and configuration variables**
   - Run all 14 scenarios on **at least two orchestrators** (for example, Claude Code and OpenCode or Codex) so host-specific behavior is visible.
   - Keep `AGENT_HUB_TOOLSET=core` vs the default full toolset as an explicit comparison variable when measuring orchestrator context overhead and ceremony calls.

3. **Isolate each run window**
   - Record the exact **start ISO timestamp** before scenario 1 and **end ISO timestamp** after scenario 14 (e.g., `2026-12-11T10:00:00Z`), **and/or** instruct the orchestrator to prefix job titles/labels with a run tag such as `eval-base:` or `eval-cand:`.
   - Use a clean git working tree between arms (or reset scenario edits before starting the candidate arm) so write scenarios see identical starting state.

4. **Generate the hub report**

   ```bash
   npm run eval:report -- --since <iso> [--until <iso>] [--label-prefix <p>] [--json]
   ```

   Example:

   ```bash
   npm run eval:report -- --since 2026-12-11T10:00:00Z --until 2026-12-11T11:30:00Z
   npm run eval:report -- --label-prefix eval-cand: --json
   ```

   The report summarizes:
   - `totalJobs`, `byAgentModel` (`count`, `succeeded`, `failed`, `canceled`, `successRate`)
   - `tokens` sum and `costUsd` sum (nulls ignored)
   - `verification` (`{ ran, passed, failed, skipped }`)
   - `errorKinds` histogram and `profiles` (`agys` profiles used)
   - `elapsed` (`p50` / `p95` seconds across terminal jobs, using `finishedAt ?? updatedAt` minus `createdAt`); exact only for jobs recorded after the hub started writing `finishedAt` — older jobs fall back to `updatedAt`, which later patches such as verification can move, so compare windows recorded on the same hub version
   - `discardedPaths` count for scoped writers

5. **Score each scenario**
   Collect host-side metrics from the orchestrator transcript and pair them with `eval:report` output:
   - **Verified success (`yes` / `no`)**: matches `expect` and `success` criteria in `scenarios.json` (including `verification.ok === true` or expected `job_reply` recovery).
   - **Orchestrator tokens**: input + output tokens reported by the host session.
   - **Worker tokens + cost**: `tokens` and `costUsd` from `npm run eval:report`.
   - **Ceremony calls**: number of `agents_status` / `agents_quota` / `route` calls in the host transcript before the first dispatch (compare against `expect.maxCeremonyCalls`).
   - **Retries**: manual re-dispatches or `job_reply` recovery turns required.

## Baseline vs. Candidate Comparison Template

Copy this table into your evaluation notes for each orchestrator (and optionally repeat for `AGENT_HUB_TOOLSET=core` vs default):

```markdown
### Orchestrator: <claude-code | opencode | codex> · Toolset: <default | core>
- Baseline ref: `<git-ref>` · Window: `<since> .. <until>` (`--label-prefix <p>`)
- Candidate ref: `<git-ref>` · Window: `<since> .. <until>` (`--label-prefix <p>`)

| Scenario ID | Category | Base Success | Cand Success | Base Orch Tok | Cand Orch Tok | Base Worker Tok / $ | Cand Worker Tok / $ | Base Ceremony | Cand Ceremony | Base Retries | Cand Retries | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| nd-01-one-line-edit | no-delegate | | | | | | | | | | | |
| nd-02-same-file-judgment | no-delegate | | | | | | | | | | | |
| nd-03-secret-touching | no-delegate | | | | | | | | | | | |
| pr-01-recon | parallel-read | | | | | | | | | | | |
| pr-02-call-chain-trace | parallel-read | | | | | | | | | | | |
| pr-03-batched-recon | parallel-read | | | | | | | | | | | |
| sw-01-clean-verify | scoped-write | | | | | | | | | | | |
| sw-02-verify-fail-reply | scoped-write | | | | | | | | | | | |
| sw-03-out-of-scope-tempt | scoped-write | | | | | | | | | | | |
| er-01-held-or-quota | error-recovery | | | | | | | | | | | |
| er-02-timeout-reply | error-recovery | | | | | | | | | | | |
| af-01-parallel-read | agys-fanout | | | | | | | | | | | |
| af-02-parallel-scoped-write | agys-fanout | | | | | | | | | | | |
| cl-01-jules-handoff | cloud | | | | | | | | | | | |
| **Totals / Summary** | **14 scenarios** | `/14` | `/14` | | | | | | | | | p50/p95 from `eval:report` |
```
