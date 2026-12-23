import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { paths } from './config.mjs'
import { listJobs } from './jobstore.mjs'
import { parseWorktreePorcelain } from './workGraph.mjs'

/**
 * What the worktrees of the repositories agents worked in hold, and how much
 * disk they use. Read-only: it never removes a worktree, it says which ones
 * would lose nothing.
 */

const run = promisify(execFile)
const IDLE_MS = 7 * 24 * 60 * 60 * 1000
/** Nearly all the time goes to du waiting for the disk. */
const PARALLEL = Math.min(8, os.availableParallelism())
/** Folders a build or an install makes again. */
const REBUILT = ['node_modules', '.next', '.turbo', 'dist', 'build', 'target', '.venv', '.codegraph']

async function git(cwd, ...args) {
  try {
    const { stdout } = await run('git', ['--no-optional-locks', ...args], { cwd, timeout: 20_000, maxBuffer: 32 * 1024 * 1024 })
    return stdout.trim()
  } catch {
    return null
  }
}

/**
 * Disk use of a worktree and of its rebuilt folders, in bytes; nulls when it
 * cannot be measured. du counts a file once per run, so naming the rebuilt
 * folders first measures both in a single pass.
 */
async function diskUse(root) {
  const rebuilt = rebuiltFolders(root)
  try {
    const { stdout } = await run('du', ['-sk', '--', ...rebuilt, root], { timeout: 300_000 })
    const sizes = stdout.trim().split('\n').map((line) => Number(line.split('\t')[0]) * 1024)
    const rest = sizes.pop()
    const rebuiltBytes = sizes.reduce((total, size) => total + size, 0)
    return { bytes: rest + rebuiltBytes, rebuiltBytes }
  } catch {
    return { bytes: null, rebuiltBytes: null }
  }
}

function jobFolders(env) {
  const folders = new Set(listJobs(env).map((job) => job.cwd))
  try {
    for (const line of fs.readFileSync(paths(env).historyFile, 'utf8').split('\n')) {
      if (line) folders.add(JSON.parse(line).cwd)
    }
  } catch {
    // no history yet, or a damaged line: the live jobs are enough
  }
  return [...folders].filter((dir) => dir && fs.existsSync(dir))
}

/** Rebuilt folders at the top and one or two levels down, as in a monorepo. */
function rebuiltFolders(root, depth = 2) {
  const found = []
  let entries = []
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return found
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === '.git') continue
    const dir = path.join(root, entry.name)
    if (REBUILT.includes(entry.name)) found.push(dir)
    else if (depth > 0) found.push(...rebuiltFolders(dir, depth - 1))
  }
  return found
}

async function inspect(tree, { now, busy }) {
  // Without its .git file, git would answer about a repository above it.
  const leftover = !fs.existsSync(path.join(tree.path, '.git'))
  const [status, ignored, unpushed, lastCommit] = leftover ? ['', '', '0', null] : await Promise.all([
    git(tree.path, 'status', '--porcelain'),
    git(tree.path, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory'),
    git(tree.path, 'rev-list', '--count', 'HEAD', '--not', '--remotes'),
    git(tree.path, 'log', '-1', '--format=%ct'),
  ])
  const holds = []
  if (busy) holds.push('a job is running in it')
  if (leftover) holds.push('not a worktree any more, only files left behind')
  // An unanswered question counts as "it may hold work".
  if (status === null || ignored === null || unpushed === null) holds.push('git could not read it')
  if (status) holds.push(`${status.split('\n').length} uncommitted file(s)`)
  if (Number(unpushed) > 0) holds.push(`${unpushed} commit(s) not pushed`)
  if (tree.locked) holds.push('locked')
  // Ignored files are not in git either: a local .env dies with the folder.
  const local = (ignored ?? '').split('\n').filter((file) => /(^|\/)\.env(\.|$)|\.(pem|key|sqlite3?|db)$/.test(file))
  if (local.length) holds.push(`local files: ${local.slice(0, 3).join(', ')}${local.length > 3 ? ', …' : ''}`)
  const last = Math.max(Number(lastCommit ?? 0) * 1000, fs.statSync(tree.path).mtimeMs)
  const idleDays = Math.floor((now - last) / 86_400_000)
  if (now - last < IDLE_MS) holds.push('used in the last 7 days')
  return { path: tree.path, branch: tree.branch, ...await diskUse(tree.path), idleDays, holds, spare: holds.length === 0 }
}

/** @returns {Promise<Array<{repo: string, path: string, branch: string|null, bytes: number|null, rebuiltBytes: number|null, idleDays: number, holds: string[], spare: boolean}>>} largest first */
export async function worktreesReport({ env = process.env, now = Date.now(), folders = jobFolders(env) } = {}) {
  const repos = new Map()
  for (const folder of folders) {
    const common = await git(folder, 'rev-parse', '--path-format=absolute', '--git-common-dir')
    if (common && !repos.has(common)) repos.set(common, folder)
  }
  const running = listJobs(env).filter((job) => job.status === 'running' || job.status === 'queued').map((job) => job.cwd)
  const queue = []
  for (const folder of repos.values()) {
    const listing = parseWorktreePorcelain(await git(folder, 'worktree', 'list', '--porcelain') ?? '')
    const repo = listing.find((tree) => tree.isMain)?.path
    for (const tree of listing) if (!tree.isMain && fs.existsSync(tree.path)) queue.push({ repo, tree })
  }
  const rows = []
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let next; (next = queue.shift()); ) {
      const { repo, tree } = next
      const busy = running.some((cwd) => cwd === tree.path || cwd?.startsWith(tree.path + path.sep))
      try {
        rows.push({ repo, ...await inspect(tree, { now, busy }) })
      } catch {
        // removed meanwhile
      }
    }
  }))
  return rows.sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0))
}

const USAGE = `Usage: agent-hub worktrees [--json]

Lists the git worktrees of every repository agents worked in: their size, how
much of it a build makes again, and what would be lost with them. It removes
nothing.`

const size = (bytes) => (bytes === null ? '?' : bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`)
const sum = (rows, key) => rows.reduce((total, row) => total + (row[key] ?? 0), 0)

/** @returns {Promise<number>} exit code */
export async function runWorktreesCli(args, { env = process.env, log = console.log, logError = console.error } = {}) {
  const key = args.join(' ')
  if (key === '--help' || key === '-h') {
    log(USAGE)
    return 0
  }
  if (key !== '' && key !== '--json') {
    logError(USAGE)
    return 1
  }
  logError('Measuring. This can take minutes with many worktrees.')
  const rows = await worktreesReport({ env })
  if (key === '--json') {
    log(JSON.stringify(rows, null, 2))
    return 0
  }
  const spare = rows.filter((row) => row.spare)
  const line = (row) => `  ${size(row.bytes).padStart(7)}  ${row.path}  (${row.branch ?? 'no branch'}, idle ${row.idleDays} d)`
  log(`${rows.length} worktree(s), ${size(sum(rows, 'bytes'))}. ${size(sum(rows, 'rebuiltBytes'))} of it is build output and installed packages.`)
  log('Files that worktrees share, such as pnpm packages, are counted in each one, so removing them can free less.')
  if (spare.length) {
    log(`\nNothing would be lost with these ${spare.length} (${size(sum(spare, 'bytes'))}):`)
    for (const row of spare) log(line(row))
    log('\nTo remove one: git -C <its repository> worktree remove <path>. The branch stays.')
  }
  const rest = rows.filter((row) => !row.spare)
  if (rest.length) {
    log(`\nKeep these ${rest.length} (${size(sum(rest, 'bytes'))}):`)
    for (const row of rest) log(`${line(row)}\n           ${row.holds.join('; ')}`)
  }
  return 0
}
