/**
 * The panel's data contract.
 *
 * Self-contained by design: `claude plugin validate` requires a state contract
 * with no imports, so every shape the panel keeps in `$.state` is written here
 * once. `src/git/types.ts` re-exports these names for the Git domain, which
 * stays free of host imports and runs under Node in the integration harness.
 */

/* ------------------------------------------------------------ repository */

export type RepoContext = {
  /** Absolute path of the working tree that holds the session's cwd. */
  worktreeRoot: string
  /** Absolute git dir of this working tree (a linked worktree has its own). */
  gitDir: string
  /** Absolute common dir shared by every worktree of this repository. */
  commonDir: string
  isLinkedWorktree: boolean
  /** The session's own cwd, kept for display; never an implicit command target. */
  sessionCwd: string
  name: string
  isShallow: boolean
  isBare: boolean
  /** Set when this working tree is a submodule; the superproject's path. */
  superproject: string | null
  /** The repository's own hooks directory, as its config resolves it. */
  hooksPath: string
  hasCustomHooksPath: boolean
  gitVersion: string
}

export type HeadState =
  | { kind: 'branch'; branch: string; oid: string | null }
  | { kind: 'detached'; oid: string }
  | { kind: 'unborn'; branch: string }

export type UpstreamState = {
  ref: string
  short: string
  ahead: number
  behind: number
  isGone: boolean
}

export type OperationKind =
  | 'merge'
  | 'rebase'
  | 'rebase-merge'
  | 'rebase-apply'
  | 'cherry-pick'
  | 'revert'
  | 'bisect'
  | 'am'

export type InProgressOperation = {
  kind: OperationKind
  label: string
  headName?: string
  onto?: string
  hasConflicts: boolean
  canContinue: boolean
  canSkip: boolean
  canAbort: boolean
}

/* ---------------------------------------------------------------- status */

export type FileStatusKind =
  | 'added'
  | 'modified'
  | 'deleted'
  | 'renamed'
  | 'copied'
  | 'type-changed'
  | 'untracked'
  | 'unmerged'
  | 'ignored'
  | 'unknown'

export type FileChange = {
  kind: FileStatusKind
  code: string
}

export type StatusEntry = {
  path: string
  origPath?: string
  staged?: FileChange
  unstaged?: FileChange
  isUntracked: boolean
  isIgnored: boolean
  conflict?: string
  submodule?: string
  score?: number
}

export type StatusSnapshot = {
  head: HeadState
  upstream: UpstreamState | null
  entries: StatusEntry[]
  counts: { staged: number; unstaged: number; untracked: number; conflicted: number }
  isClean: boolean
  /** Fingerprint of the exact porcelain bytes this snapshot was parsed from. */
  fingerprint: string
}

/* ------------------------------------------------------------------ refs */

export type LocalBranch = {
  name: string
  ref: string
  oid: string
  upstream: string | null
  upstreamShort: string | null
  ahead: number
  behind: number
  upstreamGone: boolean
  isCurrent: boolean
  worktreePath: string | null
  subject: string
  updatedAt: number
}

export type RemoteBranch = {
  name: string
  short: string
  remote: string
  ref: string
  oid: string
  subject: string
  updatedAt: number
  isRemoteHead: boolean
}

export type TagInfo = {
  name: string
  ref: string
  oid: string
  commitOid: string
  isAnnotated: boolean
  subject: string
  updatedAt: number
}

export type RemoteInfo = {
  name: string
  fetchUrl: string
  pushUrl: string
  fetchUrlSafe: string
  pushUrlSafe: string
}

export type RefsSnapshot = {
  local: LocalBranch[]
  remotes: Record<string, RemoteBranch[]>
  tags: TagInfo[]
  remoteConfigs: RemoteInfo[]
  mergedIntoHead: string[]
  lastFetchAt: number | null
}

export type WorktreeInfo = {
  path: string
  head: string | null
  branch: string | null
  isDetached: boolean
  isBare: boolean
  isLocked: boolean
  lockReason: string | null
  isPrunable: boolean
  prunableReason: string | null
  isCurrent: boolean
}

/* --------------------------------------------------------------- history */

export type CommitInfo = {
  oid: string
  parents: string[]
  authorName: string
  authorEmail: string
  authorTime: number
  committerName: string
  committerTime: number
  subject: string
}

export type CommitRef = {
  kind: 'local' | 'remote' | 'tag' | 'head'
  name: string
}

export type LogScope =
  | { kind: 'head' }
  | { kind: 'all' }
  | { kind: 'ref'; ref: string }
  | { kind: 'paths'; paths: string[] }

export type LogPage = {
  commits: CommitInfo[]
  refsByOid: Record<string, CommitRef[]>
  skip: number
  requested: number
  isEnd: boolean
  scope: LogScope
  isShallow: boolean
}

export type DiffFileStat = {
  path: string
  origPath?: string
  additions: number
  deletions: number
  isBinary: boolean
}

export type FileDiff = {
  path: string
  origPath?: string
  patch: string
  isBinary: boolean
  additions: number
  deletions: number
  isTruncated: boolean
}

export type StashEntry = {
  selector: string
  oid: string
  message: string
  branch: string | null
}

export type CommitDetail = {
  oid: string
  parents: string[]
  authorName: string
  authorEmail: string
  authorTime: number
  committerName: string
  committerTime: number
  message: string
  files: DiffFileStat[]
  isTruncated: boolean
}

export type ConflictInfo = {
  path: string
  /** Which stages exist: 1 base, 2 ours, 3 theirs. */
  stages: number[]
}

/* ------------------------------------------------------------ panel state */

export type GitTab = 'changes' | 'branches' | 'log' | 'stash' | 'worktrees'

export type GitSnapshot = {
  generation: number
  repoKey: string
  repo: RepoContext | null
  status: StatusSnapshot | null
  refs: RefsSnapshot | null
  worktrees: WorktreeInfo[]
  log: LogPage | null
  stash: StashEntry[]
  operation: InProgressOperation | null
  conflicts: ConflictInfo[]
  loadedAt: number
  isOutsideRepo: boolean
  error: string | null
  isLoading: boolean
}

export type GitSelection = {
  paths: string[]
  diffSide: 'staged' | 'unstaged'
  branchKey: string | null
  commitOid: string | null
  detailPath: string | null
  parentIndex: number | null
  stashOid: string | null
  worktreePath: string | null
}

export type GitDialog =
  | { kind: 'newBranch'; startPoint: string; switchTo: boolean }
  | { kind: 'renameBranch'; branch: string }
  | { kind: 'deleteBranch'; branch: string }
  | { kind: 'deleteRemoteBranch'; remote: string; branch: string }
  | { kind: 'newTag'; target: string }
  | { kind: 'deleteTag'; name: string }
  | { kind: 'pushTag'; name: string }
  | { kind: 'push'; branch: string; remote: string; remoteBranch: string; setUpstream: boolean }
  | { kind: 'pull'; remote: string; branch: string }
  | { kind: 'merge'; source: string }
  | { kind: 'rebase'; onto: string }
  | { kind: 'cherryPick'; oids: string[]; mainline: number | null }
  | { kind: 'revert'; oids: string[]; mainline: number | null }
  | { kind: 'stashPush'; includeUntracked: boolean }
  | { kind: 'stashDrop'; selector: string; oid: string }
  | { kind: 'stashApply'; oid: string; pop: boolean }
  | { kind: 'discard'; paths: string[] }
  | { kind: 'newWorktree'; startPoint: string }
  | { kind: 'removeWorktree'; path: string }
  | { kind: 'setUpstream'; branch: string }
  | { kind: 'compare'; from: string; to: string }
  | { kind: 'amend' }
  | { kind: 'settings' }

export type GitUiState = {
  tab: GitTab
  selection: GitSelection
  filters: { branches: string; log: string; author: string; changes: string }
  collapsed: string[]
  logScope: LogScope
  logLimit: number
  showUntracked: boolean
  isDense: boolean
  /** The diff area is height-capped until the person asks for all of it. */
  diffExpanded: boolean
  dialog: GitDialog | null
}

export type GitCompare = {
  from: string
  to: string
  ahead: number
  behind: number
  files: DiffFileStat[]
}

export type GitDetail = {
  commit: CommitDetail | null
  diff: FileDiff | null
  isLoading: boolean
  error: string | null
  stages: number[]
  stage: number | null
  stageText: string | null
  compare: GitCompare | null
}

export type GitActivity = {
  running: string | null
  result: { ok: boolean; label: string; detail: string; at: number } | null
  isSessionBusy: boolean
  /**
   * A commit-message draft is being written. Not a Git operation: it reads the
   * repository and writes text into the message field, nothing else.
   */
  generating: boolean
}

export type GitLanguage = 'en' | 'zh'

/**
 * Which model writes a commit-message draft. `session` follows whatever this
 * session runs on; `custom` uses the id in `commitModelId`, so a model newer
 * than this panel's own list is still reachable.
 */
export type GitCommitModel = 'session' | 'haiku' | 'sonnet' | 'opus' | 'custom'

export type GitPrefs = {
  language: GitLanguage
  repoHooks: 'repo' | 'host'
  autoRefresh: 'turn' | 'tool' | 'off'
  autoFetch: boolean
  pageSize: number
  openOnStart: boolean
  commitModel: GitCommitModel
  commitModelId: string
}

export type GitDraft = {
  commitMessage: string
  fields: Record<string, string>
  flags: Record<string, boolean>
}

declare module 'claude-code' {
  interface PluginState {
    'desktop-git': {
      snapshot: Shaped<GitSnapshot>
      ui: Shaped<GitUiState>
      detail: Shaped<GitDetail>
      activity: Shaped<GitActivity>
      prefs: Shaped<GitPrefs>
      draft: Shaped<GitDraft>
    }
  }
}