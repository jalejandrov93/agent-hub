import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createJob, updateResult } from '../src/jobstore.mjs'
import { closeDb } from '../src/storage/index.mjs'

const BIN = path.join(import.meta.dirname, '..', 'bin', 'agent-hub')

test('agent-hub worktrees says what each worktree holds and removes nothing', () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-hub-worktrees-')))
  const env = { AGENT_HUB_HOME: path.join(base, 'home') }
  const repo = path.join(base, 'app')
  const old = new Date(Date.now() - 30 * 86_400_000)
  const gitEnv = { ...process.env, GIT_AUTHOR_DATE: old.toISOString(), GIT_COMMITTER_DATE: old.toISOString() }
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, env: gitEnv, encoding: 'utf8', stdio: 'pipe' })
  try {
    fs.mkdirSync(repo)
    git(repo, 'init', '-q', '-b', 'main')
    fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\n.env\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-qm', 'x')
    git(base, 'init', '-q', '--bare', 'remote.git')
    git(repo, 'remote', 'add', 'origin', path.join(base, 'remote.git'))
    git(repo, 'push', '-q', 'origin', 'main')
    const names = ['spare', 'dirty', 'unpushed', 'secret', 'fresh', 'busy', 'locked', 'leftover']
    const dir = Object.fromEntries(names.map((name) => [name, path.join(base, `wt-${name}`)]))
    for (const name of names) git(repo, 'worktree', 'add', '-q', '-b', name, dir[name])
    fs.mkdirSync(path.join(dir.spare, 'node_modules'))
    fs.writeFileSync(path.join(dir.spare, 'node_modules', 'big'), Buffer.alloc(200_000, 1))
    // Installed by pnpm: the same file as in its store, so it stays when the worktree goes.
    fs.writeFileSync(path.join(base, 'store'), Buffer.alloc(5_000_000, 1))
    fs.linkSync(path.join(base, 'store'), path.join(dir.spare, 'node_modules', 'linked'))
    fs.writeFileSync(path.join(dir.dirty, 'new.txt'), 'x')
    git(dir.unpushed, 'commit', '-q', '--allow-empty', '-m', 'only here')
    fs.writeFileSync(path.join(dir.secret, '.env'), 'A=1')
    git(repo, 'worktree', 'lock', dir.locked)
    // Its .git went away and a folder stayed, inside another repository: git would answer about that one.
    git(base, 'init', '-q')
    fs.rmSync(path.join(dir.leftover, '.git'))
    for (const name of names) if (name !== 'fresh') fs.utimesSync(dir[name], old, old)
    const { jobId } = createJob({ agent: 'agy', model: 'm', task: 't', cwd: dir.busy, mode: 'read', env })
    updateResult(jobId, { status: 'running' }, env)

    const cli = (...args) => execFileSync(process.execPath, [BIN, 'worktrees', ...args], { env: { ...process.env, ...env }, encoding: 'utf8', stdio: 'pipe' })
    const rows = Object.fromEntries(JSON.parse(cli('--json')).map((row) => [row.branch, row]))
    assert.deepEqual(Object.keys(rows).sort(), [...names].sort())
    assert.deepEqual(Object.fromEntries(names.map((name) => [name, rows[name].holds])), {
      spare: [],
      leftover: ['not a worktree any more, only files left behind'],
      dirty: ['1 uncommitted file(s)'],
      unpushed: ['1 commit(s) not pushed'],
      secret: ['local files: .env'],
      fresh: ['used in the last 7 days'],
      busy: ['a job is running in it'],
      locked: ['locked'],
    })
    assert.equal(rows.spare.repo, repo)
    assert.ok(rows.spare.rebuiltBytes >= 200_000 && rows.spare.bytes >= rows.spare.rebuiltBytes)
    assert.ok(rows.spare.bytes < 5_000_000, 'files shared with other folders are not counted')

    const text = cli()
    assert.match(text, /Nothing would be lost with these 1 /)
    assert.match(text, /Keep these 7 /)
    for (const name of names) assert.equal(fs.existsSync(dir[name]), true)
    assert.throws(() => cli('remove'), (error) => error.status === 1 && /Usage/.test(error.stderr))
  } finally { closeDb(env) }
})
