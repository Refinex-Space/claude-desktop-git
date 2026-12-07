import { GitError } from './types.ts'
import type { ExecFn, ExecResult, GitErrorKind, HooksPolicy } from './types.ts'

/**
 * Argument safety and process policy.
 *
 * Every Git call goes through an argument vector, never a shell string. Every
 * value that came from the user or from Git output is checked before it becomes
 * an argument, and revisions are passed after `--end-of-options` so a leading
 * hyphen can never turn into an option.
 */

export const NUL = String.fromCharCode(0)
export const RS = String.fromCharCode(30)

/** A value that may become one Git argument. */
export function assertArg(value: string, what: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new GitError('invalid', `${what}: empty argument`)
  }
  if (value.includes(NUL)) {
    throw new GitError('invalid', `${what}: argument holds a NUL byte`)
  }
  if (value.length > 8192) {
    throw new GitError('invalid', `${what}: argument is too long`)
  }
  return value
}

/**
 * A revision (branch, tag, oid, `HEAD~2`, `a..b`). Git accepts a wide range of
 * spellings, so this rejects only what cannot be a revision or could be read as
 * an option, and leaves the real judgement to `rev-parse --verify`.
 */
export function assertRevision(value: string, what = 'revision'): string {
  assertArg(value, what)
  if (value.startsWith('-')) {
    throw new GitError('invalid', `${what}: "${value}" starts with a hyphen`)
  }
  if (/\s/.test(value)) {
    throw new GitError('invalid', `${what}: "${value}" holds whitespace`)
  }
  // `~` and `^` are ancestry suffixes, `.` builds ranges, `@{n}` is a reflog
  // selector (needed for `stash@{0}`). Everything else git-check-ref-format
  // forbids is refused here as well.
  const withoutReflog = value.replace(/@\{\d+\}/g, '')
  if (/[:?*[\\@{}]/.test(withoutReflog)) {
    throw new GitError('invalid', `${what}: "${value}" holds a forbidden character`)
  }
  // Nothing here reaches a shell, but a revision that carries shell
  // metacharacters or control bytes is never a revision: refuse it outright
  // rather than rely on the next layer to notice.
  if (/[;&|$`()<>\x00-\x1f\x7f]/.test(value)) {
    throw new GitError('invalid', `${what}: "${value}" holds a forbidden character`)
  }
  if (value.includes('....')) {
    throw new GitError('invalid', `${what}: "${value}" is not a valid range`)
  }
  return value
}

/** A ref name such as `refs/heads/main`, validated by Git's own rules. */
export function assertRefName(value: string, what = 'ref'): string {
  assertArg(value, what)
  if (value.startsWith('-') || value.startsWith('/') || value.endsWith('/')) {
    throw new GitError('invalid', `${what}: "${value}" is not a ref name`)
  }
  if (value.endsWith('.') || value.endsWith('.lock') || value.includes('..') || value.includes('@{')) {
    throw new GitError('invalid', `${what}: "${value}" is not a ref name`)
  }
  if (/[\s~^:?*[\\]/.test(value)) {
    throw new GitError('invalid', `${what}: "${value}" holds a forbidden character`)
  }
  if (value.includes('//')) {
    throw new GitError('invalid', `${what}: "${value}" holds an empty component`)
  }
  return value
}

/** A branch name the user typed for a new branch or a rename. */
export function assertBranchName(value: string, what = 'branch name'): string {
  assertArg(value, what)
  assertRefName(value, what)
  if (value === '@' || value.startsWith('refs/')) {
    throw new GitError('invalid', `${what}: "${value}" is not a branch name`)
  }
  return value
}

/** A remote name. */
export function assertRemoteName(value: string, what = 'remote'): string {
  assertArg(value, what)
  if (value.startsWith('-') || /[\s~^:?*[\\/]/.test(value)) {
    throw new GitError('invalid', `${what}: "${value}" is not a remote name`)
  }
  return value
}

/**
 * A repo-relative pathspec. Absolute paths, `..` escapes and the `:` magic
 * prefix are refused: every path the mod acts on comes from Git's own output
 * for this working tree.
 */
export function assertRelPath(value: string, what = 'path'): string {
  assertArg(value, what)
  if (value.startsWith('/') || value.startsWith('-') || value.startsWith(':')) {
    throw new GitError('invalid', `${what}: "${value}" is not a repo-relative path`)
  }
  if (value.split('/').some(part => part === '..')) {
    throw new GitError('invalid', `${what}: "${value}" leaves the working tree`)
  }
  if (/^[A-Za-z]:/.test(value)) {
    throw new GitError('invalid', `${what}: "${value}" is not a repo-relative path`)
  }
  // Git's own output is already normalised. Anything else did not come from
  // this working tree's status, so it is not a path this panel may act on.
  if (value.startsWith('./') || value.endsWith('/') || value.includes('//')) {
    throw new GitError('invalid', `${what}: "${value}" is not a normalised repo-relative path`)
  }
  if (/[\x00-\x1f\x7f]/.test(value)) {
    throw new GitError('invalid', `${what}: "${value}" holds a control character`)
  }
  return value
}

/**
 * Mask credentials embedded in a remote URL.
 *
 * The whole userinfo goes, not just the password: a token is often the username
 * (`https://ghp_…@host/…`), and the panel never needs a login name to name a
 * remote. Query strings and fragments go too, since some hosts accept a token
 * there.
 */
export function maskUrl(url: string): string {
  if (!url) return url
  const cut = url.replace(/[?#].*$/, '')
  return cut.replace(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)[^/@]*@/, '$1***@')
}

export type GitOptions = {
  /** Working tree this call is bound to; absent, the Git instance's own. */
  cwd?: string
  /** Applied to write calls only. */
  hooks?: HooksPolicy
  /** Extra environment for this call. */
  env?: Record<string, string>
  timeoutMs?: number
  stdin?: string
  /** Marks a call that may reach the network, for error wording. */
  isNetwork?: boolean
}

const READ_CONFIG = [
  '-c',
  'core.quotePath=false',
  '-c',
  'color.ui=never',
  // A repository may name an fsmonitor program; browsing must not start one.
  '-c',
  'core.fsmonitor=false',
]

const WRITE_CONFIG = ['-c', 'core.quotePath=false', '-c', 'color.ui=never']

const READ_ENV: Record<string, string> = {
  // Browsing must not take the index lock or rewrite .git/index.
  GIT_OPTIONAL_LOCKS: '0',
  GIT_PAGER: 'cat',
  GIT_TERMINAL_PROMPT: '0',
}

const WRITE_ENV: Record<string, string> = {
  GIT_PAGER: 'cat',
  // There is no tty: fail cleanly instead of waiting for a credential prompt.
  GIT_TERMINAL_PROMPT: '0',
  // The host sets GIT_EDITOR=true; keep commits non-interactive by using -F -.
  GIT_EDITOR: 'true',
}

export const DEFAULT_READ_TIMEOUT_MS = 20_000
export const DEFAULT_WRITE_TIMEOUT_MS = 60_000
export const DEFAULT_NETWORK_TIMEOUT_MS = 120_000

function classify(stderr: string, isNetwork: boolean): GitErrorKind {
  const text = stderr.toLowerCase()
  if (text.includes('not a git repository')) return 'not-a-repository'
  if (text.includes('.lock') && (text.includes('unable to create') || text.includes('file exists'))) return 'lock'
  if (text.includes('conflict') || text.includes('could not apply') || text.includes('after resolving')) return 'conflict'
  if (
    text.includes('authentication failed') ||
    text.includes('permission denied') ||
    text.includes('could not read from remote repository') ||
    text.includes('terminal prompts disabled') ||
    text.includes('access denied') ||
    text.includes('403') ||
    text.includes('401')
  ) {
    return 'auth'
  }
  if (isNetwork && (text.includes('could not resolve host') || text.includes('connection') || text.includes('timed out'))) {
    return 'auth'
  }
  return 'failed'
}

/** One line of stderr, trimmed, for a message the user can act on. */
export function firstErrorLine(stderr: string): string {
  const lines = stderr
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)
  const fatal = lines.find(line => /^(fatal|error):/i.test(line))
  return (fatal ?? lines[0] ?? '').slice(0, 400)
}

/**
 * The Git process service. It owns argument construction, environment policy,
 * error classification and output truncation; it holds no repository state.
 */
export class Git {
  private readonly exec: ExecFn
  readonly cwd: string

  constructor(exec: ExecFn, cwd: string) {
    this.exec = exec
    this.cwd = cwd
  }

  private async invoke(args: readonly string[], options: GitOptions | undefined, isWrite: boolean): Promise<ExecResult> {
    const config = isWrite ? WRITE_CONFIG : READ_CONFIG
    const hooksArgs: string[] = []
    if (isWrite && options?.hooks?.mode === 'repo') {
      hooksArgs.push('-c', `core.hooksPath=${options.hooks.hooksPath}`)
    }
    const argv = ['git', '--no-pager', ...config, ...hooksArgs, ...args]
    for (const arg of argv) {
      if (typeof arg !== 'string' || arg.includes(NUL)) {
        throw new GitError('invalid', 'a Git argument is not a plain string', { argv })
      }
    }
    const baseEnv = isWrite ? WRITE_ENV : READ_ENV
    const timeoutMs =
      options?.timeoutMs ??
      (options?.isNetwork ? DEFAULT_NETWORK_TIMEOUT_MS : isWrite ? DEFAULT_WRITE_TIMEOUT_MS : DEFAULT_READ_TIMEOUT_MS)

    let result: ExecResult
    try {
      result = await this.exec({
        argv,
        cwd: options?.cwd ?? this.cwd,
        env: { ...baseEnv, ...(options?.env ?? {}) },
        stdin: options?.stdin,
        timeoutMs,
      })
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      if (/still running after|aborted|timed? ?out/i.test(text)) {
        throw new GitError('timeout', `git ${args[0] ?? ''} timed out after ${Math.round(timeoutMs / 1000)}s`, { argv })
      }
      if (/Executable not found|ENOENT: Executable/i.test(text)) {
        throw new GitError('git-missing', 'Git was not found on PATH', { argv })
      }
      throw new GitError('spawn-failed', text.replace(/^HooksError: [^:]*: /, ''), { argv })
    }

    if (result.isStdoutTruncated) {
      throw new GitError('truncated', `git ${args[0] ?? ''} produced more output than the host allows (4 MiB)`, {
        argv,
        exitCode: result.exitCode,
        stderr: result.stderr,
      })
    }
    return result
  }

  /** Run a read-only command and return its result, any exit code. */
  async readRaw(args: readonly string[], options?: GitOptions): Promise<ExecResult> {
    return this.invoke(args, options, false)
  }

  /** Run a read-only command; a non-zero exit becomes a GitError. */
  async read(args: readonly string[], options?: GitOptions): Promise<string> {
    const result = await this.invoke(args, options, false)
    if (result.exitCode !== 0) {
      throw new GitError(classify(result.stderr, options?.isNetwork === true), firstErrorLine(result.stderr) || `git ${args[0]} failed`, {
        argv: args,
        exitCode: result.exitCode,
        stderr: result.stderr,
      })
    }
    return result.stdout
  }

  /** Read that may legitimately fail; `null` when it did. */
  async tryRead(args: readonly string[], options?: GitOptions): Promise<string | null> {
    const result = await this.invoke(args, options, false)
    return result.exitCode === 0 ? result.stdout : null
  }

  /** Run a command that changes the repository. */
  async write(args: readonly string[], options?: GitOptions): Promise<ExecResult> {
    const result = await this.invoke(args, options, true)
    if (result.exitCode !== 0) {
      throw new GitError(classify(result.stderr, options?.isNetwork === true), firstErrorLine(result.stderr) || `git ${args[0]} failed`, {
        argv: args,
        exitCode: result.exitCode,
        stderr: result.stderr,
      })
    }
    return result
  }

  /** Write that reports failure as a result instead of throwing. */
  async tryWrite(args: readonly string[], options?: GitOptions): Promise<{ ok: true; stdout: string; stderr: string } | { ok: false; kind: GitErrorKind; message: string; stderr: string }> {
    try {
      const result = await this.write(args, options)
      return { ok: true, stdout: result.stdout, stderr: result.stderr }
    } catch (error) {
      if (error instanceof GitError) {
        return { ok: false, kind: error.kind, message: error.message, stderr: error.stderr }
      }
      return { ok: false, kind: 'failed', message: String(error), stderr: '' }
    }
  }
}