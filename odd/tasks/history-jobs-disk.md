# ODD Feature: history, surviving jobs and disk use

Objective: finished work stops piling up, a delegated job outlives the session that asked for it, and the hub shows what uses the disk.
Delivery: one PR to `main` per task, opened when its checks pass; the user merges. Runner: `npm test`.

## Specs

- **S1 — One day of history.** "si mucho max 1 dia y ya. lo que fue fue jaja, pues a no ser que se peirdan ramas o worktrees". Jobs that may hold the only copy of some work stay. Branches and worktrees are never touched.
- **S2 — Look before deleting.** "si dale con el historial, muéstrame qué se borraría". Nothing is deleted until the owner turns it on.
- **S3 — The hub keeps what it learned.** Timeouts, routing and proposals give the same answers before and after a deletion.
- **S4 — Jobs outlive the session.** Closing the client in the middle of a job neither kills it nor marks it as orphaned.
- **S5 — Disk.** "cada agente levanta un codegraph eso se me come el disco". A report of worktrees and what they hold; it never deletes.

## Tasks

- [ ] T1 (S1, S2, S3) — history purge, dry run by default. Inline. High risk item 1 (deletes data).
- [ ] T2 (S4) — job output and ownership independent of the MCP process. Inline. High risk item 4.
- [ ] T3 (S5) — `agent-hub worktrees` report. Inline.

## Log

- L1 (2026-12-23) — User: "si dale con el historial, muéstrame qué se borraría", then "continua en modo autonomo con lo quenfalta y aoenas pasen las pruebas abre pr de cada ajuste a main".
- L2 — Dry run on the real data: 3,492 of 3,522 jobs (1.6 GB, 94% `stdout.log`) are older than a day and hold nothing. Kept: 16 unapplied patches, 5 cloud sessions, 1 open workflow, 8 recent.
