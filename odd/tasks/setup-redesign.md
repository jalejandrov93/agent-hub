# Dashboard: new Setup

Objective: ship the approved Setup prototype with real data. Branch `feat/setup-redesign` (stacked on `feat/dashboard-now`). Delivery: ask-on-risk. Tests: `npm test`, `cd dashboard && npx vitest run && npx tsc -b --noEmit`.

## Specs

- S1 — "haz artifact de las opciones de setup tambien para mejorarlas ... que se ven muy simples"; approved with "sii me gusta aprovado". Six pages become four: Routing, Accounts, Approvals, Preferences, as in the prototype. Old addresses lead to the page that took over.
- S2 — Routing shows what `route()` answers, never a copy of its rules: who takes each task now, what comes next, and why a step is skipped. Turning a model off moves its tasks. A model that is no longer offered can be removed from its tasks, and put back.
- S3 — Everything shown is real. "Stuck" readings are the longest silence each job had, recorded by the hub from now on; with no readings the page says so.
- S4 — Decisions on proposals and learnings can be undone.
- S5 — No action of the old pages is lost: check, test prompt (asks first, spends quota), hold, breaker reset, OpenCode models and order, account mode, Jules accounts, repositories, schedules and sessions, learnings (add, decide, delete), overrides, system facts.
- S6 — Still but readable under reduced motion; canvases pause when hidden or off screen; usable at 390 px.

## Tasks

- [x] T1 (S2, S3, S4) — hub: `GET /api/routes`, removed models, pool holds, `longestQuietMs`, reopening decisions. Inline. Commits 9290cb4, d64dfd1.
- [x] T2 (S1, S2, S5) — view model with tests, band, routes, Routing page. Inline. Commit 77f7e1d.
- [x] T3 (S1, S3, S4, S5) — Accounts, Approvals, Preferences; old views removed. Inline. Commit 77f7e1d.
- [x] T4 (S6) — docs, full checks, browser check on real data, install.

## Log

- L1 (2026-12-22) — User: "y haz artifact de las opciones de setup tambien para mejorarlas /superpowers:brainstorming /impeccable  que se ven muy simples"; then "sii me gusta aprovado".
- Finding: `route("adversarial-review")` answers no model at all today. Its first step (agy claude-sonnet-4-6) is no longer listed, so the whole step is skipped, its parallel Copilot reviewer included. Removing the gone model must leave Copilot as the step.
- Finding: the old Agents page sent `breakerReset` as a date, but the API only accepts `true`, so "Reset breaker" did nothing.

- 2026-12-22 — Dashboard done. Checks: vitest 103/103, tsc clean, no new oxlint errors, hub suite 1983 pass and the 2 failures already on main. Browser check on real data with writes blocked: 1440, 720 and 390 px, light and dark, reduced motion, no console errors, no overflow.
- 2026-12-22 — Found while testing: Undo was lost when the answered card unmounted before the save finished (mutate callbacks do not run then); the cards now await the promise.
- 2026-12-22 — Risk: item 3 (router chain resolution and readTail are used by every delegation). Independent verifier launched; route() compared with the base commit.
- 2026-12-22 — route() vs base on a copy of the real state: 48 cases (12 tasks; nothing changed, a model held, Copilot held, a model removed), 47 identical, the other is the new removal.
- 2026-12-22 — Verifier: route(), readTail, quiet meter and guards pass (1800 comparisons, 0 differences). Two defects fixed with tests: undoing several accepted proposals in a row, and a model shown twice when a successor was already in the chain. A third, older one found by a flaky run: the dashboard crashed if events.jsonl disappeared between its size check and the read. Suite 1986 pass, the same 2 known failures.
- 2026-12-22 — Native review: `feat/truthful-results` approved. This branch exceeds the review size as a whole, so it was reviewed as the hub commit (d64dfd1) and the later fixes; both approved after one correction each: a successor model can be removed, and undo restores proposals replaced before `supersededBy` existed. The Setup pages commit (77f7e1d) is too large for native review and was not reviewed. Open, minor: `removed` on a single OpenCode pool member has no effect (the Setup pages use the model policy for those).
- 2026-12-23 — After the review: switches change at once and go back if the hub refuses; the "a" logo, its Overpass lettering and the codedbyjav.cc credit. Dashboard 105 pass. Commit ids here were updated when a private planning note was left out of the branches before publishing; the code did not change.
