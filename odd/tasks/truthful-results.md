# ODD Feature: truthful-results (improvement plan, phases 1 and 2)

Objective: a job reported as succeeded really applied its work, its check results are visible, and the dashboard server never blocks.
Branch: `feat/truthful-results` (from `main` 2128653). Delivery: `ask-on-risk`, forecast ~400 authored lines. Runner: `npm test` (node --test), `npm test -w dashboard` (vitest).
The improvement plan is kept outside the repository. Its phases 3-7 are out of scope here.

## Specs

- **S1 — Scoped writers stay in their copy.** "En jobs con `writeScope`, reemplazar la ruta absoluta del checkout por la de la copia antes de lanzar el agente."
  - Acceptance: "la prueba que reproduce la fuga pasa y el checkout real queda intacto."
  - Paths of sibling directories that share a prefix are left alone, and so are paths that exist only in the caller's checkout (ignored files such as `node_modules`).
- **S2 — Empty writes are visible.** "Devolver `noChanges` como advertencia visible en `delegate`, `job_wait` y `job_result`."
  - The warning names files that changed in the caller's checkout during the run, when there are any. It never fails the job: the caller may edit in parallel (scratch-writers S3).
- **S3 — Check results reach metrics.** "Separar \"falló el código\" de \"no se pudo chequear\" (falta un módulo o un comando)." and "Mostrar \"terminó, chequeos fallidos\" como un resultado distinto de \"exitoso\"."
  - Acceptance: "`agents_metrics` muestra una tasa verificada real por modelo."
  - "Hasta entonces, este dato no debe influir en el ruteo": `verifiedRate` and `qualityScore`, which `src/routing/score.mjs` reads, stay as they are.
- **S4 — Light state.** "`/api/state` devuelve solo jobs activos, de las últimas 24 horas o con trabajo retenido."
  - Acceptance: "`/api/state` pesa menos de 300 KB con los datos actuales y ningún endpoint bloquea a otro."
- **S5 — Work graph never blocks.** "Quitar el cálculo síncrono de `src/workGraph.mjs:465` y el refresco automático de esa vista."

## Tasks

- [x] T1 (S1, S2) — inline. RED: the agent changed out-of-scope `docs/d.txt` in the real checkout; GREEN after the fix. High risk item 2 (guards): own commit cb0d9a5.
- [x] T2 (S3) — inline. Commit 8dae204.
- [x] T3 (S4, S5) — inline. Commit 0372a3d. Live data: `/api/state` 10.9 MB to 216 KB; graph 37 s off-thread, slowest state call meanwhile 1.2 s.
- [ ] T4 — independent verifier done (L6, L9); native review pending.

## Log

- L1 (2026-12-22) — User request, verbatim: "inicia", answering "¿Apruebo el plan como está y arranco con esas dos?" (phases 1 and 2 of the plan).
- L2 — Decision: check results get new metric fields (`checks*`) computed at read time from `verification`. This covers existing jobs without rewriting any record and cannot change routing.
- L3 — Decision: only unambiguous cases count as "could not check": the command never started, exit 126/127, a shell "not found", missing `node_modules`, or a timeout. "Cannot find module" stays a failure, because a broken import by the agent prints the same text.
- L4 — Baseline on `main`: 1962 of 1964 tests pass. Already failing: "5xx/network failure classifies as transport without corrupting local job state" and "executeWithPolicy uses a single fallback candidate once, then escalates per existing semantics".
- L5 — `test/jobrunner-scratch-guard.test.mjs` pinned the exact scoped prompt; updated because S1 adds the working-copy line.
- L6 — Independent verifier: S2, S4, S5 met; three blockers. B1: a symlinked `cwd` leaked. B2: directories such as `<repo>@next` were rewritten (regression). B3: "command not found" inside a failing test report was classified as "could not check".
- L7 — Correction batch for B1-B3, plus the title, `OLDPWD`, empty directories, `-C<repo>` and the History copy. L3 is narrowed: "could not check" now needs no exit code, 126/127, or pnpm's own not-installed warning together with the shell's "not found" line.
- L8 — Accepted: `delegate` returns before the job ends, so it cannot carry the empty-write warning; `job_status`, `job_wait` and `job_result` do. Unscoped writes that change nothing also get the warning, as S2 asks.
- L9 — Recheck: B1-B3 fixed. The correction had stopped rewriting a bare checkout path followed by typographic punctuation (`”`, `»`, `—`, `…`); fixed with a RED test. Accepted: `R#L3`, `R=1`, `R@HEAD`, `R(main)` stay unrewritten, since they are indistinguishable from a sibling directory name.
