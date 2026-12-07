import type { EngineInterface } from 'claude-code'

import { Git } from '../src/git/exec.ts'
import { GitError } from '../src/git/types.ts'
import type { HooksPolicy, LogScope, RepoContext } from '../src/git/types.ts'
import { detectOperation, resolveRepo } from '../src/git/repo.ts'
import {
  decorateLog,
  loadCommitDetail,
  loadConflicts,
  loadLog,
  loadRefs,
  loadStash,
  loadStatus,
  loadWorktrees,
} from '../src/git/read.ts'
import { execAdapter, fsAdapter } from './host.ts'
import { emptyDetail, getActivity, getPrefs, getSnapshot, getUi, patchActivity, patchDetail, patchSnapshot, patchUi } from './state.ts'
import type { GitSnapshot } from '../types/index.js'

export const PANE_ID = 'desktop-git'
export const PANE_TITLE = 'Git'

/** Debounce for refreshes triggered by the model's own file edits. */
const REFRESH_DEBOUNCE_MS = 700

let refreshTimer: { cancel: () => void } | null = null
let pendingRefresh = false

export function repoKeyOf(repo: RepoContext): string {
  return `${repo.commonDir}|${repo.worktreeRoot}`
}

export function hooksPolicyFor(mode: 'repo' | 'host', repo: RepoContext): HooksPolicy {
  return mode === 'repo' ? { mode: 'repo', hooksPath: repo.hooksPath } : { mode: 'host' }
}

/**
 * The working tree the session is in right now.
 *
 * `cwd` is left unset so the host uses the session's own working directory,
 * which follows a worktree move; nothing here changes it.
 */
async function currentRoot($: EngineInterface): Promise<string | null> {
  try {
    const result = await $.process.run(['git', 'rev-parse', '--path-format=absolute', '--show-toplevel'], { timeoutMs: 10_000 })
    if (result.exitCode !== 0) return null
    const root = result.stdout.split('\n')[0]?.trim()
    return root && root.length > 0 ? root : null
  } catch {
    return null
  }
}

export type RefreshOptions = {
  /** Re-resolve the repository even when the key looks unchanged. */
  isFull?: boolean
  /** Load the history page as well. */
  withLog?: boolean
}

/**
 * Load the panel's data.
 *
 * Every load carries a generation and a repository key; a result whose
 * generation is no longer current, or whose repository is no longer the one on
 * screen, is dropped instead of overwriting newer state.
 */
export async function refresh($: EngineInterface, options?: RefreshOptions): Promise<void> {
  const mine = (await getSnapshot($)).generation + 1
  await patchSnapshot($, current => ({ ...current, generation: mine, isLoading: true }))

  const commit = async (change: (current: GitSnapshot) => GitSnapshot) => {
    await patchSnapshot($, current => (current.generation === mine ? change(current) : current))
  }

  try {
    const exec = execAdapter($)
    const fs = fsAdapter($)
    const root = await currentRoot($)
    if (root === null) {
      await commit(current => ({
        ...current,
        repo: null,
        repoKey: '',
        status: null,
        refs: null,
        worktrees: [],
        log: null,
        stash: [],
        operation: null,
        conflicts: [],
        isOutsideRepo: true,
        error: null,
        isLoading: false,
        loadedAt: Date.now(),
      }))
      return
    }

    const previous = await getSnapshot($)
    let repo = previous.repo
    if (options?.isFull || repo === null || repo.worktreeRoot !== root) {
      repo = await resolveRepo(exec, root)
    }
    if (repo === null) {
      await commit(current => ({ ...current, isOutsideRepo: true, repo: null, isLoading: false, error: null }))
      return
    }

    const git = new Git(exec, repo.worktreeRoot)
    const key = repoKeyOf(repo)
    const status = await loadStatus(git)
    const currentBranch = status.head.kind === 'detached' ? null : status.head.branch
    const [refs, worktrees, stash, conflicts] = await Promise.all([
      loadRefs(git, repo, fs, currentBranch),
      loadWorktrees(git, repo),
      loadStash(git),
      status.counts.conflicted > 0 ? loadConflicts(git) : Promise.resolve([]),
    ])
    const operation = await detectOperation(fs, repo.gitDir, status.counts.conflicted > 0)

    const state = await getUi($)
    const settings = await getPrefs($)
    const wantsLog = options?.withLog === true || state.tab === 'log'
    let log = previous.repoKey === key ? previous.log : null
    if (wantsLog) {
      const limit = state.logLimit > 0 ? state.logLimit : settings.pageSize
      const page = await loadLog(git, repo, {
        scope: state.logScope,
        skip: 0,
        limit,
        search: state.filters.log || undefined,
        author: state.filters.author || undefined,
      })
      log = decorateLog(page, refs, {
        branch: currentBranch,
        oid: status.head.kind === 'unborn' ? null : status.head.oid,
      })
    }

    await patchSnapshot($, current =>
      current.generation === mine
        ? {
            ...current,
            repo,
            repoKey: key,
            status,
            refs,
            worktrees,
            stash,
            conflicts,
            operation,
            log,
            isOutsideRepo: false,
            error: null,
            isLoading: false,
            loadedAt: Date.now(),
          }
        : current,
    )
  } catch (error) {
    const message = error instanceof GitError ? error.message : String(error)
    await commit(current => ({ ...current, isLoading: false, error: message }))
  }
}

/** Coalesce a burst of file edits into one refresh. */
export function scheduleRefresh($: EngineInterface): void {
  pendingRefresh = true
  if (refreshTimer !== null) return
  const timer = $.clock.after(REFRESH_DEBOUNCE_MS, () => {
    refreshTimer = null
    if (!pendingRefresh) return
    pendingRefresh = false
    void refresh($)
  })
  refreshTimer = timer
}

export function cancelRefreshTimer(): void {
  if (refreshTimer !== null) {
    refreshTimer.cancel()
    refreshTimer = null
  }
  pendingRefresh = false
}

/** Append the next history page. */
export async function loadMoreLog($: EngineInterface): Promise<void> {
  const current = await getSnapshot($)
  const state = await getUi($)
  const settings = await getPrefs($)
  if (current.repo === null || current.log === null || current.log.isEnd) return
  const nextLimit = (state.logLimit > 0 ? state.logLimit : settings.pageSize) + settings.pageSize
  await patchUi($, value => ({ ...value, logLimit: nextLimit }))
  await refresh($, { withLog: true })
}

export async function setLogScope($: EngineInterface, scope: LogScope): Promise<void> {
  await patchUi($, value => ({ ...value, logScope: scope, logLimit: 0, selection: { ...value.selection, commitOid: null, detailPath: null } }))
  await patchDetail($, () => emptyDetail)
  await refresh($, { withLog: true })
}

/**
 * Run one write operation.
 *
 * Writes are serialised inside this session: a second press while one is
 * running is refused, not queued. Git's own locks protect against other
 * clients; this only keeps the panel from racing itself.
 */
export async function runOperation<T extends { ok: boolean; detail: string; kind?: string }>(
  $: EngineInterface,
  label: string,
  body: () => Promise<T>,
  options?: { requiresIdle?: boolean },
): Promise<T | null> {
  const current = await getActivity($)
  if (current.running !== null) {
    await patchActivity($, value => ({
      ...value,
      result: { ok: false, label, detail: `Another operation is still running (${value.running}). Wait for it to finish.`, at: Date.now() },
    }))
    return null
  }
  if (options?.requiresIdle) {
    const info = await $.session.info()
    const status = info.state?.status ?? 'idle'
    if (status !== 'idle') {
      const refusal = {
        ok: false as const,
        detail:
          status === 'busy'
            ? 'Claude is working in this session. Changing the working tree now could pull the ground from under its edits — wait for the turn to end, then run this again.'
            : 'Claude is waiting for an answer. Finish that first, then run this again.',
        kind: 'busy',
      }
      await patchActivity($, value => ({ ...value, isSessionBusy: true, result: { ok: false, label, detail: refusal.detail, at: Date.now() } }))
      return refusal as unknown as T
    }
  }

  await patchActivity($, value => ({ ...value, running: label, result: null }))
  let outcome: T
  try {
    outcome = await body()
  } catch (error) {
    const message = error instanceof GitError ? error.message : String(error)
    const kind = error instanceof GitError ? error.kind : 'failed'
    outcome = { ok: false, detail: message, kind } as unknown as T
  }
  await patchActivity($, value => ({ ...value, running: null, result: { ok: outcome.ok, label, detail: outcome.detail, at: Date.now() } }))
  await refresh($)
  return outcome
}

/** Load a commit's detail panel. */
export async function openCommit($: EngineInterface, oid: string, parentIndex: number | null): Promise<void> {
  const current = await getSnapshot($)
  if (current.repo === null) return
  const git = new Git(execAdapter($), current.repo.worktreeRoot)
  await patchUi($, value => ({ ...value, selection: { ...value.selection, commitOid: oid, parentIndex, detailPath: null } }))
  await patchDetail($, value => ({ ...value, isLoading: true, error: null, commit: null, diff: null, compare: null, stage: null, stageText: null }))
  try {
    const commitDetail = await loadCommitDetail(git, oid, parentIndex)
    await patchDetail($, value => (value.isLoading ? { ...value, commit: commitDetail, isLoading: false } : value))
  } catch (error) {
    await patchDetail($, value => ({ ...value, isLoading: false, error: error instanceof Error ? error.message : String(error) }))
  }
}