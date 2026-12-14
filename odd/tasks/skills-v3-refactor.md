# ODD Feature: skills v3 refactor (host-neutral, progressive disclosure) + harness P1

Objective: shrink and de-drift the shipped skills, merge `agy-delegate` into `multi-agent-orchestrator`, and move four prose rules into hub code.
Branch: `feat/skills-v3-refactor` · Delivery: ask-on-risk · Test runner: `npm test` (node --test).

## Specs

- S1 (P0) Fix the verified contradictions: `agy.md:50` "route to `3.8`"; `opencode.md:113` vs `:126` quota (truth: `opencode-go/*` usage is read via CodexBar provider `opencodego`); `opencode.md:102` chain (truth from `src/router.mjs`: `call-chain-trace` → `@free` then `@go`); `SKILL.md:97` opencode SIGTERM claim (truth: SIGINT → SIGTERM → SIGKILL ladder).
- S2 (P0) `skills/multi-agent-orchestrator/SKILL.md` ≤ ~170 lines, host-neutral (no `~/.claude/` paths, no `../../` paths, no hard dependency on Claude Code's Agent tool), `dispatch` as the default path, situational material moved to one-level `references/` files.
- S3 (P0) No private war stories / private paths (`notes/*`, `apps/web/*`, `resolveCmsImageUrl`, `issue-creation`, `odd/tasks/*`).
- S4 (P0) User decision L2: "si dale, se fusiona" — `agy-delegate` is merged into `multi-agent-orchestrator` (agy reference + `scripts/agy-run.sh`) and the `skills/agy-delegate` skill is removed.
- S5 (P0) Cover `agys` multi-account profiles and `codex` in the skill references; drop dated static model tables in favor of `route({includeCatalog:true})`.
- S6 (P1) The hub prepends to every scoped-writer (`mode:'write'` + `writeScope`) task a guard telling the agent not to run `git reset`, `git checkout -- <path>` or `git stash`.
- S7 (P1) `route` marks host-run candidates (`agent:'claude'`) with an additive field so a non-Claude orchestrator knows to run them itself (no change to existing `agent` values).
- S8 (P1) `job_status` / `job_wait` responses carry `timing: {elapsedS, timeoutS}`.
- S9 (P1) `learning_propose` accepts an optional `kind: 'gotcha' | 'harness_issue'` (default `gotcha`).
- S10 (P2, authorized L8) Opt-in reduced tool surface: `AGENT_HUB_TOOLSET=full|core` (default `full`, unchanged); `core` = agents_status, agents_quota, route, dispatch, delegate, job_wait, job_status, job_result, job_cancel, job_reply, jules_delegate, learning_propose; invalid value → full + stderr warning. No tool removed or renamed (contract preserved).
- S11 (P3, authorized L8) Before/after eval kit: `bench/orchestrator-eval/` (14 scenarios + protocol) and `npm run eval:report` summarizing hub jobs in a window. Running the eval itself needs a human driving two orchestrators.

## Tasks

| ID | S# | Route | Status | Commit |
|---|---|---|---|---|
| T1 | S1-S3 | delegated: agy gemini-4-hydrogen-high scoped writer | done (verify 3/3; Sonnet PASS + 8 fixes inline) | ab26e30 |
| T2 | S1,S4,S5 | delegated: agy gemini-4-hydrogen-high scoped writer | done (verify 3/3; Sonnet PASS) | ab26e30 |
| T3 | S6,S9 | delegated: agy gemini-4-hydrogen-high scoped writer | done (83/83 focused); fix kind optional on input | 4ef31ea, cb59f59 |
| T4 | S7,S8 | delegated: agy gemini-4-hydrogen-high scoped writer | done (170/170 focused) | 4ef31ea |
| T5 | S4 | inline | done | ab26e30, 4ef31ea |
| T7 | S10 | delegated: opencode `opencode-go/deepseek-v4.1-flash` scoped writer | done (216/216 focused) | b01406f |
| T8 | S11 | delegated: agy gemini-4-hydrogen-high (agys auto) scoped writer | done (5/5); advisories fixed inline | 87b0163, see L9 |
| T9 | S10,S11 docs | delegated: opencode `opencode/deepseek-v4.1-flash-free` scoped writer | done (verify 1/1; README wording fixed inline) | 87b0163 |
| T10 | S10,S11 | delegated: Claude Sonnet verifier, then reinstall | done: S8-fix/S10/S11 PASS (128/128), full tools/list byte-identical to baseline for full/unset | see L9 |
| T6 | all | delegated: Claude Sonnet verifiers | done: skills S1-S5 PASS, code S6-S9 PASS (148/148); medium finding fixed | 6a2224e |

Route evidence: user instruction L3 explicitly asks for hub agents (Gemini 4) as writers, parallelized, with Sonnet validating; T1-T4 have disjoint write scopes.

## Log

- L1 (2026-12-11, user): "Analiza para implementar lñas siguientes mejoras en el agent hub [pasted audit] siguiendo las mejores practicas y optimizacion para modelos frontera actuales."
- L2 (2026-12-11, user): "si dale, se fusiona"
- L3 (2026-12-11, user): "inicia implemetnacion usa agentes para implementar del agent hub gemini 4 y sonnet valida, paraleliza lo que mas puedas para que se complete lo mas rapido posible los ajustes"
- L4 Verification of the audit: counts confirmed (499 lines, 23 never / 20 do-not / 43 Claude refs, 0 `agys`). Corrections: the hub exposes 34 tools (not 28); clientInfo harness detection already exists (`src/harness/registry.mjs`); `route` already annotates quota; the agy no-tests guard already exists (`src/adapters/agy.mjs:22`). `agy-run.sh` moved to `skills/multi-agent-orchestrator/scripts/` (git mv) before writers launch.
- L5 Writers T1-T4 ran in parallel (~2-3 min each). Sonnet skill verifier: S1-S5 PASS, no blockers; 2 major (agents_quota rule, verify detail) + minors fixed inline. Full suite 1949/1951; the 2 failures (policy.test.mjs executeWithPolicy single fallback; chaos/jules-failure 5xx) reproduce on baseline HEAD (pre-existing). Dashboard build caught `kind` required in TS (zod `.default` on input) -> fixed in cb59f59. Note: `npm test` does not type-check the dashboard; `npm run build` does.
- L6 Installed runtime copy from feat/skills-v3-refactor (cb59f59, `install:local --allow-branch --restart`); removed stale `~/.claude/skills/agy-delegate` symlink; smoke test: route runsOn host OK, guard exported, selftest passed. Next: user reconnects MCP and tests; P2 (toolset profile) and P3 (eval set) not authorized yet.
- L7 (2026-12-11, user): "listo reconecte valida". Live MCP check after reconnect: route recon fallback claude haiku carries runsOn host; dispatch recon on agy hydrogen-low succeeded (9 reference files listed correctly); job_status timing {elapsedS 8.9, timeoutS 300}. Sonnet code verifier: S6-S9 PASS, no blockers; medium: terminal elapsedS froze on updatedAt, which post-terminal patches move -> jobstore.updateResult now records finishedAt once (RED observed, 8/8 timing tests, full suite 1952/1954 with the 2 pre-existing failures). Reinstalled 6a2224e.
- L8 (2026-12-11, user): "listo voy a estar ausente entonces implementa todo el plan hassta el final, delegando y usando agentes opencode go  deepseek v4.1 flash, modelos free y agys, valida sonnet, y al finalizar reinstalas el mcp con los ajustes."
- L9 P2/P3 done. Writers: deepseek-v4.1-flash (Go) P2 ~2.5 min, agy hydrogen-high P3 ~2.5 min, deepseek-v4.1-flash-free docs 37 s (its out-of-scope .atl edits were discarded by writeScope). Full suite 1962/1964 (same 2 pre-existing failures), dashboard build OK. Sonnet verifier: no blockers; advisories applied (eval:report nonTerminal count, null cost when unknown, README note on legacy finishedAt). Deferred advisory: no sqlite-mode test for finishedAt/eval-report (persistence verified by reading mirrorJobToDb). Reinstalled at the final commit.
- L10 (2026-12-11, user): "si hazlo" / "y si todo da en verde con mejora push y pr a main". Eval run blind A/B (bench/orchestrator-eval/results-2026-12-11.md): Claude host -10.3% orchestrator tokens over 11 paired scenarios, scope integrity 4/4 vs 0/4, OpenCode host no-delegate -28.7%. Two pre-existing hub defects found (absolute-path writeScope escape; false orphaned on MCP starts); OpenCode host wave stopped early to protect other live sessions. Pushed branch and opened PR to main.
