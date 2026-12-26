# Dashboard: Key and the crew

Objective: bring Key and five friends (one per agent) to the dashboard, driven by real data. Branch `feat/key-crew` from `main`. Delivery: ask-on-risk.
Approved prototype: https://claude.ai/artifact/RA4Rk77TN2w15KnEhMQ4B1. Tests: `cd dashboard && npx vitest run && npx tsc -b --noEmit`.

## Specs

- S1 — "conservaria el halo o anillos que aparecen sobre el numero": the particle number, its rings and comets stay exactly as they are (`fx/sky.ts` untouched).
- S2 — "haria los personahes mas animados vivos, como realizando actividades, corriendo": in the Now band each agent is a character doing its own activity while it has a job. Antigravity: Bisel runs with a stack. OpenCode: Cuña pushes a cart. Copilot: Píxel runs and jumps. Codex: Muesca builds. Gentle Shell: Alero juggles. Key hands out jobs and receives finished ones. New output speeds them up, silence slows them down, no work means nap, dance, ball or watching.
- S3 — "cuando algo falla podrias hacer que miran desde los costados como asustados escondiendosen?": they run off and peek from both edges, away from the message.
- S4 — "si se esta acabando la cuota, que se vean agotados al que corresponda. que se vaya viendo como que se esta cansando": tiredness grows step by step with the quota left of that agent only, and it collapses when the quota is gone.
- S5 — A wall with one piece per job finished in the last 24 hours, by hour, and each agent's still silhouette next to its name in Now and Routing.
- S6 — Setup: Key walks the model list while the check runs, sleeps in the empty Approvals view, and a lime square moves between tabs.
- S7 — Limits: nothing waits for a scene; stops off screen and in a hidden tab; one still picture under reduced motion; a Preferences switch keeps them still; the words on the page always say the same as the picture; no new dependencies; CSP unchanged; an agent without a character gets a neutral square.

Assumptions: being out of quota is not a failure, so only that agent collapses and the others keep working. A job that fails scares everybody for a few seconds. An agent whose quota is not measured never tires.

## Tasks

- [x] T1 (S1, S2, S3, S4, S7) — rules, drawing, band. Inline. Commit 74394aa.
- [x] T2 (S5) — wall and silhouettes. Inline.
- [x] T3 (S6, S7) — Setup moments and the Preferences switch. Inline.
- [x] T4 — docs, full checks, browser check on real data, performance.

## Log

- L1 (2026-12-26) — User: "integra a Key propon artifact para integrar mas elementos visuales en la UI  y a key la mascota"; then "Me gusta la propuesta pero conservaria el halo o anillos que aparecen sobre el numero me parece que se ve muy novedoso. y haria los personahes mas animados vivos, como realizando actividades, corriendo etc, como estados que los hagan mas vivos, mas no se como que se vea entorno con vida ellos ahi corriendo con cosas jeje"; then "cuando algo falla podrias hacer que miran desde los costados como asustados escondiendosen?"; approved with "si dale".
- L2 (2026-12-26) — User, while building: "y si se esta acabando la cuota, que se vean agotados al que corresponda. que se vaya viendo como que se esta cansando". Added S4.
- Engram could not be reached (connection timeout): the mirror of this file is pending.
- 2026-12-26 — Built. Checks: dashboard 124 pass, types clean, build clean of inline styles. Browser check with sample data and the real CSP: 1280 and 390 px, light and dark, reduced motion, no console errors, no overflow. Quota at 60, 40, 25, 12, 4 and 0% seen one by one.
- Found while testing: after a passing tiny window size, whoever was walking ended far off the floor. Fixed by keeping them on it; checked by resizing 320, 60, 900 and 1600 px.
- Cost of the crew: 0.4 ms of script per frame (median, 0.8 at p95), 0 frames when scrolled away, one picture per change when still. Measured in a headless browser, painting not included.
- Risk: none. Only the dashboard changes; `animate()` gained an optional argument and its other callers keep the same default.
