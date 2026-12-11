# Cloud delegation (Jules)

Local agents run as CLI processes on your machine. Jules is a REST API that runs on Google's
servers against a GitHub repository connected in the Jules web UI, producing a pull request rather
than editing your local `cwd`. Use Jules when the user wants to hand off a task and walk away, not
when waiting interactively.

Jules is absent from `DELEGATION_MAP`, so `route` never selects it and `delegate` cannot reach it.
Use the dedicated `jules_*` tools instead:

- `jules_sources` — lists repositories connected to Jules. The API cannot connect new repos; a
  human must add an unlisted repo in the Jules web UI first.
- `jules_delegate` — requires `JULES_API_KEY` and either `cwd` (infers source and branch from the
  `origin` git remote) or an explicit `source`. Supports `startingBranch`, `requirePlanApproval`,
  `automationMode`, and `timeoutS`. Returns `{jobId, status:'queued'}`; `job_status`, `job_wait`,
  and `job_result` then work as for local jobs.
- `job_reply({jobId, message})` or `job_reply({jobId, action:'approve_plan'})` — relays messages or
  plan approval to the live remote session (required before coding when `requirePlanApproval:true`).
- `jules_check({jobId})` — performs one live API read (state, pull-request URL, branch, last
  message) without starting a poller. Also finalizes a locally stale `running` record so
  `job_result` returns the PR link.
- `jules_sessions({limit?, state?})` — lists all account sessions with their local `jobId` or
  `null`.

## Offline resilience and cancellation

- **Machine sleep or MCP restart is normal:** if the local machine turns off or the MCP server
  restarts, Jules continues running remotely. When the user returns and asks for status, call
  `jules_check` (or `jules_sessions` when there is no `jobId`) and report the live state rather
  than stale local status.
- **`job_cancel` does not stop Jules:** Jules has no cancel endpoint. Calling `job_cancel` marks
  the local job `canceled` and stops local polling, while the remote session keeps running and can
  still open a pull request. State that clearly instead of telling the user the remote run stopped.
- **Quotas and limits:** the API is alpha with per-account quotas (Pro: 100 tasks/day, 15
  concurrent); exhaustion surfaces as `errorKind:'quota'` from HTTP 429.
