# Claude Code host integration

## Running `claude` tiers via the Agent tool

`route` and `dispatch` chains can return `{agent:'claude', model:'haiku'|'sonnet'|'opus'}`. Those
entries represent Claude Code's native subagent tiers: run them via Claude Code's `Agent` tool and
never pass `'claude'` to `delegate` (which only accepts external CLIs).

Claude subagents are not CLI-preflighted, do not appear in `agents_status`, and are treated as
always usable during routing.

## Mapping route tiers to subagent models

- `implementation-with-repo-rules` → `claude` `sonnet` (primary). Keep this task type local in
  Claude Code because only Claude Code automatically loads `CLAUDE.md`, Claude Code skills, and
  session hooks (build conventions, migration bans, generated-file sync, TDD workflows). External
  CLIs start cold unless those rules are restated inline.
- `architecture` → `claude` `opus` (primary), with external `agy` `claude-opus-4-6-thinking` as a
  zero-Claude-quota fallback.
- `structured-mechanical` → `claude` `haiku` (primary), the cheapest tier for repo-aware,
  low-reasoning edits that still rely on `CLAUDE.md` context.
- Fallback tiers on external chains: `recon` falls back to `claude` `haiku`, and
  `call-chain-trace` falls back to `claude` `sonnet`.
- When `route` returns `primary:null` (every external candidate unavailable or breaker-open), run
  the task with a Claude subagent via the `Agent` tool or handle it in your main session.

## Hook observability (`SubagentStart` / `SubagentStop`)

When Claude Code hooks are wired to `agent-hub hook`, the hub records native subagent runs for
observability without affecting routing:

- `agent-hub hook` reads hook JSON from stdin and always exits `0` so a hook failure never blocks
  execution.
- Because the hook payload omits the model name, `SubagentStop` reads
  `subagents/agent-<id>.meta.json` (retried 3 times at 200ms intervals to tolerate flush lag) for
  `model`, `agentType`, `description`, and `toolUseId`, and sums `message.usage` from the
  subagent's transcript for token counts.
- Recorded runs populate the dashboard's `#/subagents` panel and emit `subagent.start` /
  `subagent.stop` events in `#/timeline`.
