import { Git, NUL, assertArg } from './exec.ts'
import { GitError } from './types.ts'
import type { ExecFn, InProgressOperation, OperationKind, RepoContext } from './types.ts'
import { parseScopedConfig, parseWorktrees, fingerprintOf } from './parse.ts'

/**
 * The filesystem seam the resolver needs. The mod supplies `$.fs`; the Node
 * integration harness supplies `node:fs`. Nothing here reads a path outside the
 * repository it resolved.
 */
export type FsAdapter = {
  list(path: string): Promise<{ name: string; kind: 'file' | 'dir' | 'other' }[]>
  read(path: string): Promise<string | null>
  mtimeMs(path: string): Promise<number | null>
}

/** Platform-neutral path join: Git always reports POSIX separators. */
export function joinPath(base: string, ...parts: string[]): string {
  let out = base.replace(/\/+$/, '')
  for (const part of parts) {
    const clean = part.replace(/^\/+/, '').replace(/\/+$/, '')
    if (clean) out += '/' + clean
  }
  return out
}

export function baseName(path: string): string {
  const trimmed = path.replace(/\/+$/, '')
  const slash = trimmed.lastIndexOf('/')
  return slash === -1 ? trimmed : trimmed.slice(slash + 1)
}

/**
 * Make a path absolute against a base, using POSIX rules. Git's own output is
 * already absolute for `--absolute-git-dir`; `--git-common-dir` may be relative
 * to the working tree.
 */
export function absolutise(path: string, base: string): string {
  if (path.startsWith('/')) return normalise(path)
  if (/^[A-Za-z]:[\\/]/.test(path)) return normalise(path)
  return normalise(joinPath(base, path))
}

function normalise(path: string): string {
  const isWindows = /^[A-Za-z]:/.test(path)
  const parts = path.split('/')
  const out: string[] = []
  for (const part of parts) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') out.pop()
      continue
    }
    out.push(part)
  }
  const joined = out.join('/')
  if (isWindows) return joined
  return '/' + joined
}

const MIN_GIT_MAJOR = 2
const MIN_GIT_MINOR = 31

export function parseGitVersion(text: string): { major: number; minor: number; raw: string } {
  const match = /git version (\d+)\.(\d+)/.exec(text)
  return {
    major: match ? Number(match[1]) : 0,
    minor: match ? Number(match[2]) : 0,
    raw: text.trim(),
  }
}

export function isGitSupported(version: { major: number; minor: number }): boolean {
  return version.major > MIN_GIT_MAJOR || (version.major === MIN_GIT_MAJOR && version.minor >= MIN_GIT_MINOR)
}

/**
 * Resolve the repository that holds a session's working directory.
 *
 * Returns `null` when the folder is in no repository. Never changes the
 * session's cwd and never touches the repository's configuration.
 */
export async function resolveRepo(exec: ExecFn, sessionCwd: string): Promise<RepoContext | null> {
  const git = new Git(exec, sessionCwd)
  const versionText = await git.read(['--version'])
  const version = parseGitVersion(versionText)
  if (!isGitSupported(version)) {
    throw new GitError('unsupported', `Git ${MIN_GIT_MAJOR}.${MIN_GIT_MINOR} or newer is required (found ${version.raw})`)
  }

  const paths = await git.tryRead([
    'rev-parse',
    '--path-format=absolute',
    '--show-toplevel',
    '--absolute-git-dir',
    '--git-common-dir',
    '--is-bare-repository',
    '--is-shallow-repository',
  ])
  if (paths === null) {
    // A bare repository has no working tree, so `--show-toplevel` fails.
    const bare = await git.tryRead(['rev-parse', '--path-format=absolute', '--absolute-git-dir', '--git-common-dir', '--is-bare-repository'])
    if (bare === null) return null
    const bareLines = bare.split('\n').filter(line => line.length > 0)
    if (bareLines.length < 3 || bareLines[2] !== 'true') return null
    const commonDir = absolutise(bareLines[1] ?? '', sessionCwd)
    const hooks = await resolveHooksPath(git, commonDir, commonDir)
    return {
      worktreeRoot: commonDir,
      gitDir: absolutise(bareLines[0] ?? '', sessionCwd),
      commonDir,
      isLinkedWorktree: false,
      sessionCwd,
      name: baseName(commonDir),
      isShallow: false,
      isBare: true,
      superproject: null,
      hooksPath: hooks.path,
      hasCustomHooksPath: hooks.isCustom,
      gitVersion: version.raw,
    }
  }
  const lines = paths.split('\n').filter(line => line.length > 0)
  if (lines.length < 5) return null

  const toplevel = lines[0] ?? ''
  const gitDir = absolutise(lines[1] ?? '', sessionCwd)
  const commonDir = absolutise(lines[2] ?? '', sessionCwd)
  const isBare = lines[3] === 'true'
  const isShallow = lines[4] === 'true'
  if (!toplevel && !isBare) return null

  const worktreeRoot = toplevel || commonDir.replace(/\/\.git$/, '')

  const hooks = await resolveHooksPath(git, commonDir, worktreeRoot)
  // A submodule is its own repository; the superproject is shown, never acted on.
  const superproject = (await git.tryRead(['rev-parse', '--show-superproject-working-tree']))?.trim() || null

  return {
    worktreeRoot,
    gitDir,
    commonDir,
    isLinkedWorktree: normalise(gitDir) !== normalise(commonDir),
    sessionCwd,
    name: baseName(worktreeRoot) || baseName(commonDir),
    isShallow,
    isBare,
    superproject,
    hooksPath: hooks.path,
    hasCustomHooksPath: hooks.isCustom,
    gitVersion: version.raw,
  }
}

/**
 * The repository's own hooks directory.
 *
 * The host's process API runs Git with `core.hooksPath=/dev/null`, which
 * `git config --get` reports. `git config --list` reads the configuration files
 * only, so the value the repository actually configures is still readable
 * there; the last scope that names it wins, as Git's own precedence does.
 */
export async function resolveHooksPath(git: Git, commonDir: string, worktreeRoot: string): Promise<{ path: string; isCustom: boolean }> {
  const fallback = joinPath(commonDir, 'hooks')
  const text = await git.tryRead(['config', '--list', '--show-scope', '-z'])
  if (text === null) return { path: fallback, isCustom: false }
  // The `command` scope is the host's own `-c core.hooksPath=/dev/null`; the
  // repository's configuration is everything else, last scope winning.
  const rows = parseScopedConfig(text).filter(row => row.key === 'core.hookspath' && row.scope !== 'command')
  const last = rows[rows.length - 1]
  if (!last || last.value === '') return { path: fallback, isCustom: false }
  const value = last.value
  // Git resolves a relative core.hooksPath against the working tree it runs in.
  const path = value.startsWith('/') || /^[A-Za-z]:/.test(value) ? value : joinPath(worktreeRoot, value)
  return { path: normalise(path), isCustom: true }
}

const OPERATION_FILES: { name: string; kind: OperationKind; label: string }[] = [
  { name: 'rebase-merge', kind: 'rebase-merge', label: 'Rebase in progress' },
  { name: 'rebase-apply', kind: 'rebase-apply', label: 'Rebase / am in progress' },
  { name: 'MERGE_HEAD', kind: 'merge', label: 'Merge in progress' },
  { name: 'CHERRY_PICK_HEAD', kind: 'cherry-pick', label: 'Cherry-pick in progress' },
  { name: 'REVERT_HEAD', kind: 'revert', label: 'Revert in progress' },
  { name: 'BISECT_LOG', kind: 'bisect', label: 'Bisect in progress' },
]

/**
 * Which Git operation, if any, the working tree is in the middle of.
 *
 * Read from the git dir's own markers, which is what Git itself uses; a linked
 * worktree keeps its own markers, so this is per-worktree and not per-repository.
 */
export async function detectOperation(fs: FsAdapter, gitDir: string, hasConflicts: boolean): Promise<InProgressOperation | null> {
  let names: Set<string>
  try {
    names = new Set((await fs.list(gitDir)).map(entry => entry.name))
  } catch {
    return null
  }

  for (const marker of OPERATION_FILES) {
    if (!names.has(marker.name)) continue
    if (marker.kind === 'rebase-merge' || marker.kind === 'rebase-apply') {
      const dir = joinPath(gitDir, marker.name)
      const headName = (await fs.read(joinPath(dir, 'head-name'))) ?? ''
      const onto = (await fs.read(joinPath(dir, 'onto'))) ?? ''
      const isApply = marker.kind === 'rebase-apply'
      const isAm = isApply && names.has('rebase-apply') && (await fs.read(joinPath(dir, 'applying'))) !== null
      return {
        kind: isAm ? 'am' : marker.kind,
        label: isAm ? 'git am in progress' : 'Rebase in progress',
        headName: headName.trim().replace(/^refs\/heads\//, '') || undefined,
        onto: onto.trim() || undefined,
        hasConflicts,
        canContinue: !isAm,
        canSkip: true,
        canAbort: true,
      }
    }
    return {
      kind: marker.kind,
      label: marker.label,
      hasConflicts,
      canContinue: marker.kind !== 'bisect',
      canSkip: marker.kind === 'cherry-pick' || marker.kind === 'revert',
      canAbort: true,
    }
  }
  return null
}

/** Fingerprint of the index and working tree, used to refuse a stale action. */
export async function statusFingerprint(git: Git): Promise<string> {
  const text = await git.read(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'])
  return fingerprintOf(text)
}

/** The branch each worktree has checked out, keyed by full ref. */
export async function worktreeBranches(git: Git, currentRoot: string): Promise<Map<string, string>> {
  const text = (await git.tryRead(['worktree', 'list', '--porcelain', '-z'])) ?? ''
  const map = new Map<string, string>()
  for (const worktree of parseWorktrees(text, currentRoot)) {
    if (worktree.branch && !worktree.isCurrent) {
      map.set(`refs/heads/${worktree.branch}`, worktree.path)
    }
  }
  return map
}

/** Names Git reserves, which a new branch or tag may not use. */
export function isReservedName(name: string): boolean {
  return name === 'HEAD' || name === 'FETCH_HEAD' || name === 'ORIG_HEAD' || name === 'MERGE_HEAD' || name.startsWith('-')
}

export { NUL, assertArg }