import { Git, assertRelPath, assertRemoteName, assertRevision } from './exec.ts'
import { GitError } from './types.ts'
import type {
  CommitDetail,
  ConflictInfo,
  CommitRef,
  DiffFileStat,
  FileDiff,
  LogPage,
  LogScope,
  RefsSnapshot,
  RepoContext,
  StashEntry,
  StatusSnapshot,
  WorktreeInfo,
} from './types.ts'
import type { FsAdapter } from './repo.ts'
import { joinPath } from './repo.ts'
import {
  LOG_FORMAT,
  REF_FORMAT,
  STASH_FORMAT,
  buildRefs,
  hunksOnly,
  makeFileDiff,
  parseLog,
  parseNumstat,
  parseRefRows,
  parseRemotes,
  parseStash,
  parseStatus,
  parseUnmerged,
  parseWorktrees,
  splitPatch,
  splitRecords,
} from './parse.ts'

/** Diff flags that keep a repository's own diff drivers and filters out. */
const DIFF_FLAGS = ['--no-color', '--no-ext-diff', '--no-textconv', '--find-renames']

/**
 * A patch larger than this is cut between hunks, and the cut is shown.
 *
 * Under the host's own ceiling: one `Code` drawing takes 100,000 characters in
 * all, so a patch above that would be refused rather than drawn.
 */
export const MAX_PATCH_CHARS = 90_000
export const MAX_FILE_BYTES = 512_000

export async function loadStatus(git: Git): Promise<StatusSnapshot> {
  const text = await git.read(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'])
  const snapshot = parseStatus(text)
  if (snapshot.upstream) {
    const exists = await git.tryRead(['rev-parse', '--verify', '--quiet', '--end-of-options', `${snapshot.upstream.ref}^{commit}`])
    snapshot.upstream.isGone = exists === null
  }
  return snapshot
}

export async function loadWorktrees(git: Git, repo: RepoContext): Promise<WorktreeInfo[]> {
  const text = (await git.tryRead(['worktree', 'list', '--porcelain', '-z'])) ?? ''
  return parseWorktrees(text, repo.worktreeRoot)
}

export async function loadRefs(git: Git, repo: RepoContext, fs: FsAdapter, currentBranch: string | null): Promise<RefsSnapshot> {
  const [refText, remoteText, worktreeText, mergedText, headRows] = await Promise.all([
    git.read(['for-each-ref', `--format=${REF_FORMAT}`, 'refs/heads', 'refs/remotes', 'refs/tags']),
    git.tryRead(['remote', '-v']),
    git.tryRead(['worktree', 'list', '--porcelain', '-z']),
    git.tryRead(['for-each-ref', '--merged=HEAD', '--format=%(refname)%00', 'refs/heads']),
    git.tryRead(['for-each-ref', '--format=%(refname)%00%(symref)%00', 'refs/remotes']),
  ])

  const worktreeByBranch = new Map<string, string>()
  for (const worktree of parseWorktrees(worktreeText ?? '', repo.worktreeRoot)) {
    if (worktree.branch && !worktree.isCurrent) worktreeByBranch.set(`refs/heads/${worktree.branch}`, worktree.path)
  }

  const remoteHeads = new Set<string>()
  for (const fields of splitRecords(headRows ?? '', 2)) {
    const refname = fields[0] ?? ''
    const symref = fields[1] ?? ''
    if (symref !== '' || refname.endsWith('/HEAD')) remoteHeads.add(refname)
  }

  const mergedIntoHead = splitRecords(mergedText ?? '', 1)
    .map(fields => fields[0] ?? '')
    .filter(ref => ref.startsWith('refs/heads/'))
    .map(ref => ref.slice('refs/heads/'.length))

  const lastFetchAt = await fs.mtimeMs(joinPath(repo.commonDir, 'FETCH_HEAD'))

  return buildRefs({
    rows: parseRefRows(refText),
    currentBranch,
    worktreeByBranch,
    remoteConfigs: parseRemotes(remoteText ?? ''),
    mergedIntoHead,
    remoteHeads,
    lastFetchAt,
  })
}

export type LogQuery = {
  scope: LogScope
  skip: number
  limit: number
  /** `--grep` over the commit message, or a literal oid prefix. */
  search?: string
  author?: string
  /** Restrict to commits touching these repo-relative paths. */
  paths?: string[]
}

function scopeArgs(scope: LogScope): string[] {
  switch (scope.kind) {
    case 'head':
      return ['HEAD']
    case 'all':
      return ['--all']
    case 'ref':
      return ['--end-of-options', assertRevision(scope.ref, 'log range')]
    case 'paths':
      return ['HEAD']
    default:
      return ['HEAD']
  }
}

export async function loadLog(git: Git, repo: RepoContext, query: LogQuery): Promise<LogPage> {
  const args = ['log', '--topo-order', `--format=${LOG_FORMAT}`, `--skip=${Math.max(0, query.skip)}`, `--max-count=${Math.max(1, query.limit)}`]
  if (query.search) {
    const search = query.search.trim()
    if (/^[0-9a-fA-F]{7,40}$/.test(search)) {
      args.push('--end-of-options', search)
      const text = await git.read(args)
      const commits = parseLog(text)
      return { commits, refsByOid: {}, skip: query.skip, requested: query.limit, isEnd: true, scope: query.scope, isShallow: repo.isShallow }
    }
    args.push('--regexp-ignore-case', `--grep=${search}`)
  }
  if (query.author) args.push(`--author=${query.author}`)
  args.push(...scopeArgs(query.scope))

  const paths = query.scope.kind === 'paths' ? query.scope.paths : query.paths
  if (paths && paths.length > 0) {
    args.push('--')
    for (const path of paths) args.push(assertRelPath(path, 'log path'))
  }

  const text = await git.read(args)
  const commits = parseLog(text)
  return {
    commits,
    refsByOid: {},
    skip: query.skip,
    requested: query.limit,
    isEnd: commits.length < query.limit,
    scope: query.scope,
    isShallow: repo.isShallow,
  }
}

/** Attach branch/tag/HEAD markers to a loaded page, from the refs snapshot. */
export function decorateLog(page: LogPage, refs: RefsSnapshot, head: { branch: string | null; oid: string | null }): LogPage {
  const byOid: Record<string, CommitRef[]> = {}
  const add = (oid: string, ref: CommitRef) => {
    const list = byOid[oid] ?? (byOid[oid] = [])
    list.push(ref)
  }
  for (const branch of refs.local) {
    add(branch.oid, { kind: 'local', name: branch.name })
    if (branch.name === head.branch) add(branch.oid, { kind: 'head', name: 'HEAD' })
  }
  for (const list of Object.values(refs.remotes)) {
    for (const branch of list) {
      if (branch.isRemoteHead) continue
      add(branch.oid, { kind: 'remote', name: branch.short })
    }
  }
  for (const tag of refs.tags) add(tag.commitOid, { kind: 'tag', name: tag.name })
  if (head.branch === null && head.oid) add(head.oid, { kind: 'head', name: 'HEAD' })
  return { ...page, refsByOid: byOid }
}

export async function loadCommitDetail(git: Git, oid: string, parentIndex: number | null): Promise<CommitDetail> {
  assertRevision(oid, 'commit')
  const meta = await git.read(['show', '--no-patch', '--format=%H%x00%P%x00%an%x00%ae%x00%at%x00%cn%x00%ct%x00%B%x00', '--end-of-options', oid])
  const fields = meta.split(String.fromCharCode(0))
  const parents = (fields[1] ?? '').split(' ').filter(part => part.length > 0)

  const diffArgs =
    parentIndex !== null && parents.length > 1
      ? ['diff', ...DIFF_FLAGS, '--numstat', '-z', '--end-of-options', `${oid}^${parentIndex + 1}`, oid]
      : ['show', ...DIFF_FLAGS, '--diff-merges=first-parent', '--format=', '--numstat', '-z', '--end-of-options', oid]
  const numstat = await git.read(diffArgs)
  const files = parseNumstat(numstat)

  return {
    oid: fields[0] ?? oid,
    parents,
    authorName: fields[2] ?? '',
    authorEmail: fields[3] ?? '',
    authorTime: Number(fields[4] ?? '0') || 0,
    committerName: fields[5] ?? '',
    committerTime: Number(fields[6] ?? '0') || 0,
    message: (fields[7] ?? '').replace(/\n$/, ''),
    files: files.slice(0, 2000),
    isTruncated: files.length > 2000,
  }
}

export type DiffSource =
  | { kind: 'staged'; path: string }
  | { kind: 'unstaged'; path: string }
  | { kind: 'untracked'; path: string }
  | { kind: 'conflicted'; path: string }
  | { kind: 'commit'; oid: string; path: string; parentIndex: number | null }
  | { kind: 'compare'; from: string; to: string; path: string }
  | { kind: 'stash'; oid: string; path: string }

export async function loadFileDiff(git: Git, fs: FsAdapter, repo: RepoContext, source: DiffSource): Promise<FileDiff> {
  const path = assertRelPath(source.path, 'diff path')

  if (source.kind === 'untracked') {
    const absolute = joinPath(repo.worktreeRoot, path)
    const text = await fs.read(absolute)
    if (text === null) return { path, patch: '', isBinary: false, additions: 0, deletions: 0, isTruncated: false }
    if (text.includes(String.fromCharCode(0))) {
      return { path, patch: '', isBinary: true, additions: 0, deletions: 0, isTruncated: false }
    }
    const cut = text.length > MAX_PATCH_CHARS
    const body = cut ? text.slice(0, MAX_PATCH_CHARS) : text
    const lines = body.split('\n')
    if (lines[lines.length - 1] === '') lines.pop()
    const patch = [`@@ -0,0 +1,${lines.length} @@`, ...lines.map(line => `+${line}`)].join('\n')
    return { path, patch, isBinary: false, additions: lines.length, deletions: 0, isTruncated: cut }
  }

  let args: string[]
  switch (source.kind) {
    case 'staged':
      args = ['diff', ...DIFF_FLAGS, '--cached', '--', path]
      break
    case 'unstaged':
      args = ['diff', ...DIFF_FLAGS, '--', path]
      break
    case 'conflicted':
      args = ['diff', ...DIFF_FLAGS, '--ours', '--', path]
      break
    case 'commit': {
      assertRevision(source.oid, 'commit')
      args =
        source.parentIndex !== null
          ? ['diff', ...DIFF_FLAGS, '--end-of-options', `${source.oid}^${source.parentIndex + 1}`, source.oid, '--', path]
          : ['show', ...DIFF_FLAGS, '--diff-merges=first-parent', '--format=', '--end-of-options', source.oid, '--', path]
      break
    }
    case 'compare':
      args = ['diff', ...DIFF_FLAGS, '--end-of-options', assertRevision(source.from), assertRevision(source.to), '--', path]
      break
    case 'stash':
      args = ['show', ...DIFF_FLAGS, '--format=', '--end-of-options', assertRevision(source.oid), '--', path]
      break
  }

  const result = await git.readRaw(args)
  if (result.exitCode !== 0 && result.stdout === '') {
    throw new GitError('failed', result.stderr.trim().split('\n')[0] || 'git diff failed', { argv: args, exitCode: result.exitCode, stderr: result.stderr })
  }
  const patch = result.stdout
  const isBinary = /Binary files .* differ|GIT binary patch/.test(patch)
  const files = splitPatch(patch)
  const first = files[0]
  let hunks = first ? hunksOnly(first.body) : ''
  let isTruncated = false
  if (hunks.length > MAX_PATCH_CHARS) {
    // Cut between hunks, never inside one: the host's diff renderer reads
    // `@@ … @@` followed by its lines, and a hunk cut in half parses as no
    // hunks at all — which drops the whole patch back to plain, uncoloured,
    // unnumbered text.
    const boundary = hunks.lastIndexOf('\n@@', MAX_PATCH_CHARS)
    const cut = boundary > 0 ? boundary : hunks.lastIndexOf('\n', MAX_PATCH_CHARS)
    hunks = hunks.slice(0, cut === -1 ? MAX_PATCH_CHARS : cut)
    isTruncated = true
  }
  const made = makeFileDiff(path, first ? first.body : '', isBinary)
  return { ...made, patch: hunks, isTruncated }
}

export async function loadStash(git: Git): Promise<StashEntry[]> {
  const text = (await git.tryRead(['stash', 'list', `--format=${STASH_FORMAT}`])) ?? ''
  return parseStash(text)
}

export async function loadStashFiles(git: Git, oid: string): Promise<DiffFileStat[]> {
  assertRevision(oid, 'stash')
  const text = await git.read(['show', ...DIFF_FLAGS, '--format=', '--numstat', '-z', '--end-of-options', oid])
  return parseNumstat(text)
}

export type { ConflictInfo } from './types.ts'

export async function loadConflicts(git: Git): Promise<ConflictInfo[]> {
  const text = (await git.tryRead(['ls-files', '-u', '-z'])) ?? ''
  const map = parseUnmerged(text)
  return [...map.entries()].map(([path, stages]) => ({ path, stages: [...stages].sort() }))
}

export async function readStage(git: Git, stage: number, path: string): Promise<string | null> {
  assertRelPath(path, 'conflict path')
  if (![1, 2, 3].includes(stage)) throw new GitError('invalid', 'stage must be 1, 2 or 3')
  return git.tryRead(['show', `:${stage}:${path}`])
}

/** Files that differ between two refs, for branch comparison. */
export async function compareRefs(git: Git, from: string, to: string): Promise<{ ahead: number; behind: number; files: DiffFileStat[] }> {
  assertRevision(from, 'compare base')
  assertRevision(to, 'compare target')
  const counts = await git.tryRead(['rev-list', '--left-right', '--count', '--end-of-options', `${from}...${to}`])
  const [behind = '0', ahead = '0'] = (counts ?? '0\t0').trim().split('\t')
  const numstat = await git.read(['diff', ...DIFF_FLAGS, '--numstat', '-z', '--end-of-options', from, to])
  return { ahead: Number(ahead) || 0, behind: Number(behind) || 0, files: parseNumstat(numstat) }
}

/** Remote names, for pickers. */
export async function remoteNames(git: Git): Promise<string[]> {
  const text = (await git.tryRead(['remote'])) ?? ''
  return text
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .map(name => assertRemoteName(name))
}