# Storage

## SQLite as coordination state

`better-sqlite3` is a runtime dependency; `initDb()` runs at MCP and
dashboard startup (`AGENT_HUB_HOME/agent-hub.db`, WAL, singleton per state
dir). Coordination state is partitioned across seven tables:
- `workflows`: DAG definitions (`definition_json`), run status, and timestamps.
- `workflow_nodes`: step status (`pending`, `running`, `waiting`, `succeeded`, `failed`, `skipped`, `canceled`), CAS `claimed_by` leases, and result JSON.
- `jobs`: mirrors execution records, workflow links (`workflow_id`, `step_id`, `parent_execution_id`, `root_execution_id`), `attempt`, `remote_state`, `verified`, and `judge_verdict`.
- `leases`: distributed single-writer locks for write-mode checkouts (`job_id`, `owner`, `expires_at`).
- `harness_origins`: maps dispatched jobs to their originating harness sessions for completion waking.
- `task_handoffs`: structured cross-step handoff payloads per step.
- `task_context`: append-only workflow-scoped notes, findings, and decisions.

Dual-mode storage writes to both SQLite and the filesystem: `createJob`/`updateResult`
persist `runs/<jobId>/result.json` for filesystem compatibility, while SQLite
serves as the authority for state transitions and cross-process coordination.
The read path is configurable via `AGENT_HUB_STORE`: `json` (default; reads
`result.json`), `sqlite` (reads SQLite first with JSON fallback), or `shadow`
(reads JSON, verifies against SQLite, and logs divergences without blocking).
If `better-sqlite3` is unavailable, storage falls back to `storage.json` under
`AGENT_HUB_HOME` with a one-time warning.

## One day of history

`agent-hub history` lists what a purge would delete and keep, and changes
nothing. `agent-hub history purge --yes` deletes it. With
`AGENT_HUB_HISTORY_PURGE=on`, the dashboard service does it every hour.

A finished job older than 24 hours is deleted (its `runs/` folder and database
rows) unless:

| It stays because | Why |
|---|---|
| Unapplied patch | It may be the only copy of the changes. |
| Unsaved copy | A scoped writer's scratch copy still exists. |
| Open cloud session | An old Jules job whose session had not finished, or whose state is unknown. |
| Cloud session without a pull request | Its patch exists only in that session. |
| Undecided learning | Its probe still has to be compared. |
| Open assignment or workflow | Something can still continue from it. |
| Earlier turn of a kept job | A reply resumes the turn before it. |

Branches, worktrees and your own files are never touched. Each deleted job
leaves one line in `history.jsonl` (agent, model, times, outcome, folder and
branch), so metrics, adaptive timeouts and routing keep their numbers. That file
holds the last 20,000 jobs.

`events.jsonl` starts again once it is a day old; the previous day stays in
`events.previous.jsonl`.

If the hub dies while a scoped writer runs, the changes in its scratch copy are
saved as the job's `scope.patch` before the copy is removed.

## Disk used by worktrees

`agent-hub worktrees` (`--json` for scripts) lists the git worktrees of every
repository agents worked in, largest first. A worktree is listed under "Nothing
would be lost" only when it has no uncommitted files, no commits missing from a
remote, no local files such as `.env`, no running job, no lock, and no use in the
last 7 days. The command removes nothing.

The size is what removing the worktree would free. Files with more hard links,
such as the packages pnpm keeps in its store, are not counted, because they stay.

## Jobs whose session was closed

An agent's output reaches `runs/<jobId>/stdout.log` through a small logger
process (`cat`), not through the hub, so both keep working when the hub process
that started them ends. The record's `owner` says
which hub and which agent process are behind a running job. The dashboard
service and every MCP server look every 30 seconds for jobs whose hub is gone:

- The agent ended: the job is finished as usual, checks and patch included.
- The agent is still running: it is left alone until its timeout, then stopped.
- The log has no end of run: the job fails as `orphaned`. What the agent said is
  kept, and a scoped writer's changes are saved as `scope.patch`, not applied.

The folder stays locked while such an agent writes in it. Files that
changed in the caller's tree during a read job are a warning here, not a failure,
because the caller may have edited them after the agent ended.
Turning the computer off still ends the agents.

## Who asked for a job

Besides `repo` (the project the job runs in), `result.json` records its
dispatcher:

| Field | Value |
|---|---|
| `dispatcherRoot` | Git root of the MCP server's cwd, or the cwd itself outside a repository. |
| `harnessSessionId` | Session that asked for the job, from the MCP request or `CLAUDE_CODE_SESSION_ID`. Absent when unknown. |

The session id is also written to the `harness_origins` table.
