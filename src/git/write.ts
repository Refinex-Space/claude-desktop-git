import { Git, assertBranchName, assertRelPath, assertRemoteName, assertRevision } from './exec.ts'
import { GitError } from './types.ts'
import type { HooksPolicy, RepoContext, StatusEntry } from './types.ts'
import { parseStatus } from './parse.ts'

/**
 * Write operations.
 *
 * Every one of them is bound to what the user saw: the working tree, HEAD and
 * either the whole status fingerprint or the exact paths involved. The guard is
 * re-read from Git immediately before the command runs, and a mismatch refuses
 * the operation instead of acting on a different state.
 */

export type PathExpectation = {
  path: string
  staged?: string
  unstaged?: string
  untracked?: boolean
  conflict?: string
}

export type Guard = {
  headOid: string | null
  headBranch: string | null
  /** Whole-tree fingerprint, required by operations that move the baseline. */
  fingerprint?: string
  /** Per-path expectations, required by index operations. */
  paths?: PathExpectation[]
}

export type WriteContext = {
  git: Git
  repo: RepoContext
  hooks: HooksPolicy
  /**
   * Canonicalise a path (symlinks and `..` resolved). The host supplies
   * `$.fs.stat(path, { resolve: true }).realPath`; tests supply `realpathSync`.
   * Without it, comparisons fall back to the spelling Git reported.
   */
  resolvePath?: (path: string) => Promise<string>
}

function entryMatches(entry: StatusEntry | undefined, expected: PathExpectation): boolean {
  if (!entry) return false
  if (expected.conflict !== undefined) return entry.conflict === expected.conflict
  if (expected.untracked) return entry.isUntracked
  return (entry.staged?.code ?? undefined) === expected.staged && (entry.unstaged?.code ?? undefined) === expected.unstaged
}

/** Re-read Git and refuse when the state the user acted on has moved. */
export async function verify(context: WriteContext, guard: Guard): Promise<void> {
  const text = await context.git.read(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'])
  const current = parseStatus(text)
  const currentOid = current.head.kind === 'unborn' ? null : current.head.oid
  const currentBranch = current.head.kind === 'detached' ? null : current.head.branch

  if (currentOid !== guard.headOid || currentBranch !== guard.headBranch) {
    throw new GitError('stale', 'HEAD moved since this action was chosen. Refresh and try again.')
  }
  if (guard.fingerprint !== undefined && current.fingerprint !== guard.fingerprint) {
    throw new GitError('stale', 'The working tree or index changed since this action was chosen. Refresh and try again.')
  }
  if (guard.paths) {
    const byPath = new Map(current.entries.map(entry => [entry.path, entry]))
    const moved = guard.paths.filter(expected => !entryMatches(byPath.get(expected.path), expected))
    if (moved.length > 0) {
      const names = moved.slice(0, 3).map(item => item.path).join(', ')
      throw new GitError('stale', `These paths changed since they were listed: ${names}${moved.length > 3 ? ` (+${moved.length - 3} more)` : ''}. Refresh and try again.`)
    }
  }
}

function pathArgs(paths: readonly string[]): string[] {
  if (paths.length === 0) throw new GitError('invalid', 'no paths were selected')
  return ['--', ...paths.map(path => assertRelPath(path, 'selected path'))]
}

export type WriteOutcome = {
  ok: boolean
  /** Git's own stdout/stderr, trimmed, for the result panel. */
  detail: string
  kind?: string
  /** New HEAD after a commit, when one was made. */
  newOid?: string
}

async function run(context: WriteContext, args: string[], extra?: { stdin?: string; isNetwork?: boolean; timeoutMs?: number }): Promise<WriteOutcome> {
  const result = await context.git.tryWrite(args, { hooks: context.hooks, ...extra })
  if (result.ok) {
    return { ok: true, detail: [result.stdout, result.stderr].filter(text => text.trim().length > 0).join('\n').trim() }
  }
  // Git's own words: the headline plus the hints and rejected-ref lines that
  // say what to do next. Never just the first line.
  const full = result.stderr.trim() || result.message
  return { ok: false, detail: full.slice(0, 4000), kind: result.kind }
}

async function headOid(git: Git): Promise<string | null> {
  const text = await git.tryRead(['rev-parse', '--verify', '--quiet', 'HEAD'])
  return text === null ? null : text.trim()
}

/* ---------------------------------------------------------------- index */

export async function stagePaths(context: WriteContext, guard: Guard, paths: readonly string[]): Promise<WriteOutcome> {
  await verify(context, guard)
  return run(context, ['add', ...pathArgs(paths)])
}

export async function unstagePaths(context: WriteContext, guard: Guard, paths: readonly string[]): Promise<WriteOutcome> {
  await verify(context, guard)
  const isUnborn = guard.headOid === null
  return run(context, isUnborn ? ['rm', '--cached', '--quiet', ...pathArgs(paths)] : ['restore', '--staged', ...pathArgs(paths)])
}

export type CommitRequest = {
  message: string
  isAmend: boolean
  /** The staged paths the user saw; the commit refuses if the index differs. */
  expectedStaged: PathExpectation[]
  /** Allow an empty commit only when the user asked for it explicitly. */
  allowEmpty: boolean
}

export async function commit(context: WriteContext, guard: Guard, request: CommitRequest): Promise<WriteOutcome> {
  const message = request.message.replace(/\r\n/g, '\n').trim()
  if (message.length === 0 && !request.isAmend) {
    throw new GitError('invalid', 'A commit message is required.')
  }
  if (message.length > 64_000) throw new GitError('invalid', 'The commit message is too long.')

  await verify(context, guard)

  // The index must still hold exactly what the user reviewed.
  const staged = await context.git.read(['diff', '--cached', '--name-only', '-z'])
  const actual = staged.split(String.fromCharCode(0)).filter(part => part.length > 0)
  const expected = request.expectedStaged.map(item => item.path).sort()
  const actualSorted = [...actual].sort()
  const differs = expected.length !== actualSorted.length || expected.some((path, index) => path !== actualSorted[index])
  if (differs && !request.isAmend) {
    throw new GitError(
      'stale',
      `The index holds ${actual.length} path(s) but ${expected.length} were reviewed. Nothing was committed; refresh and check the staged list.`,
    )
  }
  if (actual.length === 0 && !request.allowEmpty && !request.isAmend) {
    throw new GitError('invalid', 'Nothing is staged. Stage the changes you want to commit first.')
  }

  const args = ['commit', '--cleanup=whitespace', '-F', '-']
  if (request.isAmend) args.push('--amend')
  if (request.allowEmpty) args.push('--allow-empty')
  const outcome = await run(context, args, { stdin: message + '\n' })
  if (outcome.ok) outcome.newOid = (await headOid(context.git)) ?? undefined
  return outcome
}

/* --------------------------------------------------------------- branches */

export type CreateBranchRequest = {
  name: string
  startPoint: string
  switchTo: boolean
  /** Set up tracking when the start point is a remote-tracking branch. */
  track: boolean
}

export async function createBranch(context: WriteContext, guard: Guard, request: CreateBranchRequest): Promise<WriteOutcome> {
  const name = assertBranchName(request.name)
  const start = assertRevision(request.startPoint, 'start point')
  await verify(context, guard)
  if (request.switchTo) {
    const args = ['switch', '-c', name]
    if (request.track) args.push('--track')
    args.push('--end-of-options', start)
    return run(context, args)
  }
  const args = ['branch']
  if (request.track) args.push('--track')
  args.push('--end-of-options', name, start)
  return run(context, args)
}

export async function switchBranch(context: WriteContext, guard: Guard, branch: string): Promise<WriteOutcome> {
  assertBranchName(branch)
  await verify(context, guard)
  return run(context, ['switch', '--end-of-options', branch])
}

export async function switchDetached(context: WriteContext, guard: Guard, revision: string): Promise<WriteOutcome> {
  assertRevision(revision)
  await verify(context, guard)
  return run(context, ['switch', '--detach', '--end-of-options', revision])
}

/** Create a local branch that tracks a remote-tracking branch, then switch to it. */
export async function trackRemoteBranch(context: WriteContext, guard: Guard, remoteRef: string, localName: string): Promise<WriteOutcome> {
  const name = assertBranchName(localName)
  const remote = assertRevision(remoteRef, 'remote branch')
  await verify(context, guard)
  return run(context, ['switch', '-c', name, '--track', '--end-of-options', remote])
}

export async function renameBranch(context: WriteContext, guard: Guard, from: string, to: string): Promise<WriteOutcome> {
  assertBranchName(from)
  assertBranchName(to)
  await verify(context, guard)
  return run(context, ['branch', '-m', '--end-of-options', from, to])
}

/** Safe delete only: Git refuses a branch that is not merged. Never `-D`. */
export async function deleteBranch(context: WriteContext, guard: Guard, branch: string): Promise<WriteOutcome> {
  assertBranchName(branch)
  if (branch === guard.headBranch) throw new GitError('invalid', 'The current branch cannot be deleted.')
  await verify(context, guard)
  return run(context, ['branch', '-d', '--end-of-options', branch])
}

export async function setUpstream(context: WriteContext, guard: Guard, branch: string, upstream: string | null): Promise<WriteOutcome> {
  assertBranchName(branch)
  await verify(context, guard)
  if (upstream === null) return run(context, ['branch', '--unset-upstream', '--end-of-options', branch])
  return run(context, ['branch', `--set-upstream-to=${assertRevision(upstream, 'upstream')}`, '--end-of-options', branch])
}

/** Delete a remote branch. Only ever called with an explicit remote and ref. */
export async function deleteRemoteBranch(context: WriteContext, guard: Guard, remote: string, branch: string): Promise<WriteOutcome> {
  assertRemoteName(remote)
  assertBranchName(branch)
  await verify(context, guard)
  return run(context, ['push', '--delete', remote, `refs/heads/${branch}`], { isNetwork: true })
}

/* ----------------------------------------------------------------- sync */

export async function fetch(context: WriteContext, remote: string, options?: { prune: boolean; tags: boolean }): Promise<WriteOutcome> {
  assertRemoteName(remote)
  const args = ['fetch']
  if (options?.prune) args.push('--prune')
  if (options?.tags) args.push('--tags')
  args.push(remote)
  return run(context, args, { isNetwork: true })
}

export type PullStrategy = 'ff-only' | 'merge' | 'rebase'

export async function pull(context: WriteContext, guard: Guard, remote: string, branch: string, strategy: PullStrategy): Promise<WriteOutcome> {
  assertRemoteName(remote)
  assertBranchName(branch)
  await verify(context, guard)
  const args = ['pull']
  if (strategy === 'ff-only') args.push('--ff-only')
  else if (strategy === 'merge') args.push('--no-rebase', '--no-edit')
  else args.push('--rebase')
  args.push(remote, `refs/heads/${branch}`)
  return run(context, args, { isNetwork: true })
}

export async function push(context: WriteContext, guard: Guard, remote: string, localBranch: string, remoteBranch: string, setUpstream: boolean): Promise<WriteOutcome> {
  assertRemoteName(remote)
  assertBranchName(localBranch)
  assertBranchName(remoteBranch)
  await verify(context, guard)
  const args = ['push']
  if (setUpstream) args.push('--set-upstream')
  args.push(remote, `refs/heads/${localBranch}:refs/heads/${remoteBranch}`)
  return run(context, args, { isNetwork: true })
}

/* ----------------------------------------------------------------- tags */

export async function createTag(context: WriteContext, guard: Guard, name: string, target: string, message: string | null): Promise<WriteOutcome> {
  assertBranchName(name, 'tag name')
  assertRevision(target, 'tag target')
  await verify(context, guard)
  const args = message === null ? ['tag', '--end-of-options', name, target] : ['tag', '-a', '-F', '-', '--end-of-options', name, target]
  return run(context, args, message === null ? undefined : { stdin: message + '\n' })
}

export async function deleteTag(context: WriteContext, guard: Guard, name: string): Promise<WriteOutcome> {
  assertBranchName(name, 'tag name')
  await verify(context, guard)
  return run(context, ['tag', '-d', '--end-of-options', name])
}

export async function pushTag(context: WriteContext, remote: string, name: string): Promise<WriteOutcome> {
  assertRemoteName(remote)
  assertBranchName(name, 'tag name')
  return run(context, ['push', remote, `refs/tags/${name}`], { isNetwork: true })
}

/* ------------------------------------------------------------ worktrees */

export async function addWorktree(context: WriteContext, path: string, options: { newBranch: string | null; startPoint: string }): Promise<WriteOutcome> {
  if (!path.startsWith('/') && !/^[A-Za-z]:/.test(path)) throw new GitError('invalid', 'A worktree path must be absolute.')
  if (path.includes(String.fromCharCode(0))) throw new GitError('invalid', 'A worktree path holds a NUL byte.')
  const start = assertRevision(options.startPoint, 'worktree start point')
  const args = ['worktree', 'add']
  if (options.newBranch !== null) args.push('-b', assertBranchName(options.newBranch))
  args.push('--end-of-options', path, start)
  return run(context, args)
}

export async function removeWorktree(context: WriteContext, repo: RepoContext, path: string): Promise<WriteOutcome> {
  const resolve = context.resolvePath ?? (async (value: string) => value)
  const [target, own, sessionRoot] = await Promise.all([
    resolve(path).catch(() => path),
    resolve(repo.worktreeRoot).catch(() => repo.worktreeRoot),
    context.git.tryRead(['rev-parse', '--path-format=absolute', '--show-toplevel']).then(text => (text ?? '').trim()),
  ])
  if (target === own || (sessionRoot !== '' && target === sessionRoot)) {
    throw new GitError('invalid', "This session's own working tree cannot be removed.")
  }
  // Git refuses a worktree with local changes; --force is never passed.
  return run(context, ['worktree', 'remove', '--end-of-options', path])
}

/* ------------------------------------------------- merge / rebase / pick */

export type MergeRequest = { source: string; strategy: 'default' | 'ff-only' | 'no-ff'; message: string | null }

export async function merge(context: WriteContext, guard: Guard, request: MergeRequest): Promise<WriteOutcome> {
  assertRevision(request.source, 'merge source')
  await verify(context, guard)
  const args = ['merge', '--no-edit']
  if (request.strategy === 'ff-only') args.push('--ff-only')
  if (request.strategy === 'no-ff') args.push('--no-ff')
  if (request.message !== null) args.push('-m', request.message)
  args.push('--end-of-options', request.source)
  return run(context, args)
}

export async function rebase(context: WriteContext, guard: Guard, onto: string): Promise<WriteOutcome> {
  assertRevision(onto, 'rebase base')
  await verify(context, guard)
  return run(context, ['rebase', '--end-of-options', onto])
}

export type SequenceAction = 'continue' | 'skip' | 'abort'

export async function advanceOperation(context: WriteContext, kind: 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'am', action: SequenceAction): Promise<WriteOutcome> {
  if (kind === 'merge') {
    if (action === 'abort') return run(context, ['merge', '--abort'])
    // A merge is finished by committing the resolved index, not by --continue.
    return run(context, ['commit', '--no-edit', '--cleanup=whitespace'])
  }
  const command = kind === 'am' ? 'am' : kind
  return run(context, [command, `--${action}`])
}

export async function cherryPick(context: WriteContext, guard: Guard, oids: readonly string[], mainline: number | null): Promise<WriteOutcome> {
  if (oids.length === 0) throw new GitError('invalid', 'No commits were selected.')
  for (const oid of oids) assertRevision(oid, 'cherry-pick commit')
  await verify(context, guard)
  const args = ['cherry-pick']
  if (mainline !== null) {
    if (mainline < 1) throw new GitError('invalid', 'Mainline must be 1 or greater.')
    args.push('-m', String(mainline))
  }
  args.push('--end-of-options', ...oids)
  return run(context, args)
}

export async function revert(context: WriteContext, guard: Guard, oids: readonly string[], mainline: number | null): Promise<WriteOutcome> {
  if (oids.length === 0) throw new GitError('invalid', 'No commits were selected.')
  for (const oid of oids) assertRevision(oid, 'revert commit')
  await verify(context, guard)
  const args = ['revert', '--no-edit']
  if (mainline !== null) {
    if (mainline < 1) throw new GitError('invalid', 'Mainline must be 1 or greater.')
    args.push('-m', String(mainline))
  }
  args.push('--end-of-options', ...oids)
  return run(context, args)
}

/* ---------------------------------------------------------------- stash */

export async function stashPush(context: WriteContext, guard: Guard, message: string, includeUntracked: boolean, paths: readonly string[] | null): Promise<WriteOutcome> {
  await verify(context, guard)
  const args = ['stash', 'push']
  if (includeUntracked) args.push('--include-untracked')
  if (message.trim()) args.push('-m', message.trim())
  if (paths && paths.length > 0) args.push(...pathArgs(paths))
  return run(context, args)
}

/** Apply or pop by object id, so a re-numbered stash list cannot mislead. */
export async function stashApply(context: WriteContext, guard: Guard, oid: string, pop: boolean): Promise<WriteOutcome> {
  assertRevision(oid, 'stash')
  await verify(context, guard)
  return run(context, ['stash', pop ? 'pop' : 'apply', '--end-of-options', oid])
}

/** Drop only after re-checking that the selector still names the same object. */
export async function stashDrop(context: WriteContext, selector: string, expectedOid: string): Promise<WriteOutcome> {
  if (!/^stash@\{\d+\}$/.test(selector)) throw new GitError('invalid', 'A stash selector must look like stash@{0}.')
  const current = await context.git.tryRead(['rev-parse', '--verify', '--quiet', '--end-of-options', selector])
  if (current === null || current.trim() !== expectedOid) {
    throw new GitError('stale', 'The stash list changed since it was listed. Refresh and choose again.')
  }
  return run(context, ['stash', 'drop', selector])
}

/* -------------------------------------------------------------- discard */

/**
 * Discard unstaged changes to tracked files, restoring them from the index.
 *
 * This destroys working-tree content, so the caller must have confirmed it and
 * the guard carries the whole fingerprint. Untracked files are never touched.
 */
export async function discardUnstaged(context: WriteContext, guard: Guard, paths: readonly string[]): Promise<WriteOutcome> {
  await verify(context, guard)
  for (const path of paths) {
    const expected = guard.paths?.find(item => item.path === path)
    if (expected?.untracked) throw new GitError('invalid', 'Untracked files are not discarded by this action.')
  }
  return run(context, ['restore', '--worktree', ...pathArgs(paths)])
}