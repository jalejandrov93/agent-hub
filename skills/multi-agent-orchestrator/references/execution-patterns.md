# Execution patterns

- [Parallel reads in your checkout](#parallel-reads-in-your-checkout)
- [Parallel writes: scoped writers](#parallel-writes-scoped-writers)
- [Parallel writes without a scope (worktrees)](#parallel-writes-without-a-scope-worktrees)
- [Optional iterative workflow (plan, execute, review)](#optional-iterative-workflow-plan-execute-review)
- [Task header template](#task-header-template)
- [Write-mode never-touch policy](#write-mode-never-touch-policy)
- [Deferred-issues ledger](#deferred-issues-ledger)

## Parallel reads in your checkout

Read tasks (recon, review, second opinion, planning) fan out directly in your working checkout
without creating worktrees, leaving git management to you.

- **Launch in one turn** with `waitMode:'none'` on `dispatch`:
  - Pass `fanout:true` on a task type with a `parallelWith` pair (such as `adversarial-review`)
    to start both the primary and its paired reviewer together (`parallelJobs[]`).
  - Give N identical calls distinct `label` values so `dispatch` does not deduplicate them into
    one job during its 10-minute window.
  - Use `delegate` only when pinning exact agent/model pairs.
- **Collect results together** with `job_wait({jobIds})` (use `until:'any'` to process each as it
  completes) followed by `job_result`. Pass `output:'review'` to receive structured JSON in
  `review.findings`, falling back to text if `reviewError` is present.
- **Automatic isolation (`isolation:'auto'`):**
  - `agy` runs in a hub-managed scratch copy of your checkout (including uncommitted and untracked
    files, removed once the job finishes).
  - `copilot`, `codex`, `opencode`, and `gentle-shell` run in place because their CLIs enforce
    read-only behavior.
  - Browser evidence from `ui-test` (`.playwright-mcp/` screenshots and snapshots) is copied out
    of the scratch copy into `runs/<jobId>/artifacts/` and listed in `isolation.artifacts`, even
    when `.playwright-mcp/` is gitignored. Read artifacts from there rather than setting
    `isolation:'in-place'`, because scratch directory paths are deleted after the run.
  - If files change during a read run, the job still succeeds and reports `readGuard.level:'warn'`
    with the modified paths; inspect any path you did not edit yourself. Setting
    `AGENT_HUB_READGUARD=strict` fails the run on any tree change (`read_mode_violation`).

## Parallel writes: scoped writers

The default pattern for concurrent edits in your checkout is a scoped writer: `dispatch` or
`delegate` with `mode:'write'` and `writeScope` (repo-relative globs such as
`['src/features/users/**']`).

- **No worktree needed:** the worker edits a hub-managed scratch copy even from your primary
  checkout. On success, the hub applies only changes inside `writeScope` to your working tree
  (`scratchWrite.appliedPaths`) and discards out-of-scope edits (`scratchWrite.discardedPaths`).
- **Same concurrency as subagents:** launch multiple writers with disjoint scopes in one turn,
  continue editing unrelated files locally, wait with `job_wait({jobIds})`, inspect
  `scratchWrite.discardedPaths` to confirm the scope covered the work, and review `git diff`
  before committing. Nothing is staged or committed for you.
- **Conflicts:** if you or another writer modified the same lines while the scoped writer ran, no
  edits apply. The job ends with `errorKind:'apply_conflict'` and `scratchWrite.patchPath` points
  to `scope.patch` for manual `git apply` or re-running on the current tree.
- **Keep git rewinds out of scoped writes:** the hub automatically prepends a guard telling scoped
  writers not to run `git reset`, `git checkout -- <path>`, or `git stash`. Because the scratch
  copy starts with your uncommitted changes, a rewind inside the copy produces a diff that reverts
  them within scope, and the hub would apply that revert to your working tree.

## Parallel writes without a scope (worktrees)

Without `writeScope`, `mode:'write'` requires a secondary `git worktree add` checkout or an entry
in `WRITE_ALLOWLIST` (`config.mjs`, empty by default); targeting the primary checkout fails with
`errorKind:'worktree_denied'`. The hub's write lock (`errorKind:'locked'`) serializes jobs per
`cwd` only, so coordinate across worktrees explicitly:

- **One worktree per file-disjoint block:** separate worktrees run in parallel without git index
  contention or mixed test state.
- **Serialize overlapping work inside one worktree:** run tasks that touch the same files one at
  a time, oldest first, and state the ordering dependency in the task brief.
- **Name paths and titles clearly:** include the exact worktree path and branch in every brief, and
  set a short `title` (`<agent>-<task>`) so running jobs and history views remain distinguishable.
- **Sync sibling worktrees after merges:** rebase or recreate open worktrees once changes land on
  the integration branch so drift does not accumulate.
- **Post-edit verification:** review `git diff`, then run repo type-check, lint, test, and codegen
  checks (`AGENT_HUB_POST_EDIT_CHECK` prints a reminder when using `scripts/agy-run.sh`).

## Optional iterative workflow (plan, execute, review)

Use `plan → execute → delivery review` via `job_reply` for ambiguous or high-blast-radius changes.
For changes with deterministic checks, prefer running directly in a `writeScope` with `verify`
(accepting `argv`, `artifact`, `diff`, and `schema` checks; invalid entries fail before job
creation) and use `job_reply` only when `verify` or `git diff` fails.

`job_reply` resumes `sessionId` on `agy` (`--conversation`) and `opencode` (`-s`); `copilot` does
not support session resume.

1. **Plan (`mode:'read'`):** ask for a plan without editing files. Because `agy --mode plan` can
   still write files with or without `--dangerously-skip-permissions` (`opencode`'s plan agent
   respected read mode in testing), `agy` read turns execute in a scratch copy. Non-empty
   `isolation.discardedPaths` means the model tried to write, not that the plan failed; avoid
   absolute checkout paths in the prompt so writes do not escape the scratch copy and trigger
   `readGuard.level:'warn'`.
2. **Plan review:** inspect the plan against real repository code, not only internal consistency
   (reuse existing schemas, preserve legacy invariants, enforce file boundaries). Iterate with
   `job_reply({jobId, message:'<numbered feedback>', mode:'read'})` until sound.
3. **Execute:** call `job_reply({jobId, message:'execute the approved plan', mode:'write'})` so
   execution inherits the negotiated plan context.
4. **Delivery review:** inspect `git diff` and `verification` results; if behavior, tests, or
   scope drifted, reply in the same conversation in `mode:'write'` with numbered corrections before
   committing. Once `turnDepth` reaches 5, `job_reply` emits a `warning` recommending a fresh
   `delegate` with a concise summary.

## Task header template

For multi-step or write-mode tasks, prepend a consistent header so workers share the exact
boundaries without per-call guesswork:

```text
Repo: <absolute path or worktree> (branch <name>). Target: <package or module>.
Read first: <rules file path(s) — external CLIs may not auto-load repo rules, so restate load-bearing rules inline>.
Rules: 1) preserve baseline behavior unless the spec changes it; 2) TDD — write a failing test first, without executing tests or builds yourself (pass commands in `verify`); 3) do not touch: <explicit denylist>; 4) no commit, no push; 5) do not start dev servers; 6) <repo-specific constraints>.
Delivery: files touched, new tests added. Max <N> lines.
```

Keep test and build execution commands out of prose and pass them via `verify` instead so workers
never lose work to CLI background-command kills.

## Write-mode never-touch policy

File-pattern denylists are caller policy (enforced via `writeScope` exclusions, `verify` `forbid`
checks, or prompt rules). By default, exclude these generic categories from automated worker edits:

- Generated or derived artifacts (schemas, compiled bundles, generated clients).
- Database migration tooling or destructive schema commands.
- Build, bundler, or deployment configuration files.
- Test files when strict TDD reserves test authoring for the orchestrator or user.

## Deferred-issues ledger

When a worker discovers a valid out-of-scope issue (a pre-existing bug, an intentional legacy
quirk, or a product decision), avoid stalling the active task or losing the finding. Maintain one
running Markdown ledger table across the effort and file issues from it once the work merges:

| ID | Source task | Problem | Evidence (`file:line`) | Proposed fix |
|---|---|---|---|---|
