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

- [x] T1 (S1, S2, S3) — history purge, dry run by default. Inline. 985568a, 45133a9, becb4a7 (PR #154). High risk item 1 (deletes data).
- [x] T2 (S4) — job output and ownership independent of the MCP process. Inline. High risk item 4. 492ed3d, d5f8ea9 and the commit after it.
- [x] T3 (S5) — `agent-hub worktrees` report. Inline. 038fa06 (PR #155).
- [x] T4 — release the key of a dispatch that never started a job, found on the way. Inline. cf36c15 (PR #153).

## Log

- L1 (2026-12-23) — User: "si dale con el historial, muéstrame qué se borraría", then "continua en modo autonomo con lo quenfalta y aoenas pasen las pruebas abre pr de cada ajuste a main".
- L2 — Dry run on the real data: 3,492 of 3,522 jobs (1.6 GB, 94% `stdout.log`) are older than a day and hold nothing. Kept: 16 unapplied patches, 5 cloud sessions, 1 open workflow, 8 recent.
- L3 — Independent check of T1: S1 failed (two rescues at once damaged a patch in 2 of 16 runs), S2 and S3 passed. Fixed in becb4a7 with a test per finding; the same probe then gave 0 of 16.
- L4 — T2 route: the agent writes to its log file and the record names the hub and agent processes. In 882 finished opencode runs, 881 end in a way `ranToEnd` accepts.
- L5 — Independent check of T2: failed. A hub that died after applying a scoped patch had it applied again; `> /dev/stderr` emptied the log; jobs closed while background children still worked; adopted read jobs lost their artifacts; a result that could not be saved left the job running. Fixed: output goes through a detached logger process, the apply is recorded before and after it happens, snapshots are kept on disk. One regression test each.
- L6 — Recheck of T2: the six findings are fixed. It left one gap, a hub killed during `git apply` itself; the files are now fingerprinted first, and a test kills the real apply before and after it happens.
