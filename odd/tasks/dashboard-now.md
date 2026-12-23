# Dashboard: Now and Setup

Objective: ship the approved two-view design with real data. Branch `feat/dashboard-now` (stacked on `chore/deps-latest`). Delivery: ask-on-risk. Tests: `npm test`, `cd dashboard && npx vitest run && npx tsc -b --noEmit`.

## Specs

- S1 — "tengo muchas subrutas que ni uso, no las reviso casi nunca deberia ser mas optimizada y puntual ... casi siempre reviso quota, corriendo, estado." Two places: Now (state, quota, running, last 24 h, what needs a decision) and Setup (the existing Agents, Accounts, Approvals, Cloud and System panels, plus Alerts). Old addresses redirect to Now.
- S2 — "agregale animaciones o efectos wao que me sorprendan": particle number, one comet per job with its tail as time used, finish/cancel effects, theme reveal, as in the approved prototype. Still but readable under reduced motion; paused when hidden or off screen.
- S3 — Everything shown is real. A job is "quiet" only when its output stopped for the chosen time; a job with no output yet is never called stuck. Quota is shown per Antigravity account.
- S4 — Nothing on Now deletes work. Unapplied changes are listed with the path of their patch.
- Assumption: the default quiet time is 10 min (the prototype used 5), to avoid false alarms during long test runs.

## Tasks

- [x] T1 (S3) — `lastActivityAt` on active jobs in `/api/state`. Inline.
- [x] T2 (S1, S3, S4) — view model with tests, Now view, new shell and routes, old views removed. Inline.
- [x] T3 (S2) — effects ported to typed modules with cleanup. Inline.
- [x] T4 — docs, full checks, browser check on real data. Installed and checked live at 127.0.0.1:7777. Commits: 7590227, de8cb37, a06beed.

## Log

- L1 (2026-12-22) — User, on the prototype "¿Lo implemento así en la dashboard real, con tus datos?": "si me gusta".
- L2 — Output streaming measured on the last 25 successful jobs of agy, copilot, opencode and gentle-shell: stdout grows until the end, so its modification time is a usable activity signal. Codex has no recent jobs to measure.
- L3 — RED/GREEN: `lastActivityAt` test failed before the field, passes after. Hub 1972 pass, 2 failures that also exist on `main`. Dashboard 121 pass (removed views took their tests with them), `tsc` clean.
- L4 — Browser check with the user's saved data and the real CSP: running, stuck, idle, finish, cancel, theme, 390 px, reduced motion. No console errors, no overflow, 60 frames in 983 ms (worst 17 ms).
- L5 — Found on the way: `agys list` now prints `Profiles:` as its heading and the parser took it for an account the hub could pick. Fixed with a test. Its columns also changed (STATUS, TIER), so email and priority are read from the wrong column; not changed here.
- Risk: item 2 no, item 3 no (additive field; the requested redesign removes routes, which redirect).
