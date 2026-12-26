# Remove Jules

Objective: take Jules out of the hub before Google shuts it down on 2026-12-31. Branch `feat/remove-jules`, single PR (ask before publishing).
Tests: `npm test`, `cd dashboard && npx vitest run && npx tsc -b --noEmit`, `npm run build`.

## Specs

- S1 — Remove the tools, accounts, screens and docs of Jules: "herramientas, cuentas, pantallas y documentación, dejando el historial de trabajos".
- S2 — Keep the job history: old Jules jobs still open in `job_status`, `job_result`, `job_wait` and the dashboard, and their records keep the session and pull request. One left running is closed when the hub starts, because nothing follows it any more.
- S3 (assumption) — Schedules only ever started Jules jobs, so they go too.
- S4 (assumption) — The hub does not delete local files. `accounts.json` holds API keys: tell the user where it is.
- S5 (assumption) — `JULES_API_KEY` keeps being hidden from the agents the hub starts, because it can still be in the environment.

## Tasks

- [x] T1 (S1, S2, S3, S5) — server: tools, cloud code, accounts, schedules, dispatch. Inline.
- [x] T2 (S1, S2) — dashboard: Accounts page, API calls, types. Inline.
- [x] T3 (S1, S4) — docs, skill, bench. Inline.

## Log

- L1 — 2026-12-26, user: "si dale sacalo", answering: "yo lo sacaría del hub: herramientas, cuentas, pantallas y documentación, dejando el historial de trabajos. ¿Querés que lo prepare en una rama?"
- Evidence: two test delegations failed with HTTP 400 on `/sessions`; the Jules changelog says read-only after 2026-11-11 and shutdown on 2026-12-31.
- Discovery: `src/scheduler.mjs` also runs the quota refresh and the history purge, so it stays without the schedules.
- Kept on purpose: the `remote` block of old records, the cleanup rules for them, the cloud lane of the work graph, and the workflow engine's waiting state with its resume function, which nothing calls now.
- Checks: server 1681 of 1683 (the 2 failures are also on `main`), dashboard 124 of 124, types, build without inline styles. Every test that disappeared is about Jules. Real run on a scratch state folder: 25 tools and none of Jules, an old running job closed, old jobs visible in the dashboard, Accounts at 1280 and 390 px.
- Risk: item 3 (public tools removed on request; shared dispatch, reply and wait code changed).
- Independent check: no regression for the other agents. It found stale docs and `dispatch` text, and `job_reply` rejecting a missing `message` in the schema instead of with its own error; all fixed.
- Native review not run: the tool asks for `gentle-ai sync` first, which rewrites the user's global agent settings.
