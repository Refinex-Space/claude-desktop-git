/**
 * Git domain types.
 *
 * The plain data shapes live in the mod's state contract (`types/index.d.ts`),
 * which must be self-contained; they are re-exported here so the domain reads
 * naturally and nothing is written twice. This module holds no host imports,
 * so it runs unchanged under Node in the real-Git integration harness.
 */

export type {
  CommitDetail,
  CommitInfo,
  CommitRef,
  ConflictInfo,
  DiffFileStat,
  FileChange,
  FileDiff,
  FileStatusKind,
  HeadState,
  InProgressOperation,
  LocalBranch,
  LogPage,
  LogScope,
  OperationKind,
  RefsSnapshot,
  RemoteBranch,
  RemoteInfo,
  RepoContext,
  StashEntry,
  StatusEntry,
  StatusSnapshot,
  TagInfo,
  UpstreamState,
  WorktreeInfo,
} from '../../types/index.js'

/** One child process, run by argument vector. The host adapter supplies this. */
export type ExecRequest = {
  argv: readonly string[]
  cwd: string
  env?: Record<string, string>
  stdin?: string
  timeoutMs?: number
}

export type ExecResult = {
  exitCode: number
  stdout: string
  stderr: string
  isStdoutTruncated: boolean
  isStderrTruncated: boolean
}

export type ExecFn = (request: ExecRequest) => Promise<ExecResult>

export type GitErrorKind =
  | 'not-a-repository'
  | 'git-missing'
  | 'timeout'
  | 'spawn-failed'
  | 'failed'
  | 'truncated'
  | 'lock'
  | 'auth'
  | 'conflict'
  | 'stale'
  | 'busy'
  | 'invalid'
  | 'unsupported'

export class GitError extends Error {
  readonly kind: GitErrorKind
  readonly argv: readonly string[]
  readonly exitCode: number | undefined
  readonly stderr: string

  constructor(
    kind: GitErrorKind,
    message: string,
    detail?: { argv?: readonly string[]; exitCode?: number; stderr?: string },
  ) {
    super(message)
    this.name = 'GitError'
    this.kind = kind
    this.argv = detail?.argv ?? []
    this.exitCode = detail?.exitCode
    this.stderr = detail?.stderr ?? ''
  }
}

export type HooksPolicy =
  /** Follow the host's process policy: repo hooks stay disabled. */
  | { mode: 'host' }
  /** Restore the repository's own hooks for this call. */
  | { mode: 'repo'; hooksPath: string }

/** What a write operation was bound to, re-checked before it runs. */
export type OperationBinding = {
  worktreeRoot: string
  commonDir: string
  headOid: string | null
  headBranch: string | null
  statusFingerprint: string
}