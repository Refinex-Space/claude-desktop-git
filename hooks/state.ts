import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'
import type { GitActivity, GitDetail, GitDraft, GitPrefs, GitSnapshot, GitUiState } from '../types/index.js'

/**
 * Named state. Everything a drawing reads lives here, not in a module variable,
 * so a hot reload keeps the panel's place. Each atom carries a shape tag: a
 * value an earlier version stored under another tag reads as the initial.
 *
 * `dg-2`: the selection stopped being a set of ticked paths and became one
 * path. A reload that kept a `dg-1` selection would let a write act on paths
 * the new interface does not show, so the old value is declined rather than
 * reinterpreted. Settings survive it: `session.start` reads them from `$.store`.
 */

export const SHAPE = 'dg-2'

export const emptySnapshot: GitSnapshot = {
  generation: 0,
  repoKey: '',
  repo: null,
  status: null,
  refs: null,
  worktrees: [],
  log: null,
  stash: [],
  operation: null,
  conflicts: [],
  loadedAt: 0,
  isOutsideRepo: false,
  error: null,
  isLoading: false,
}

export const emptyUi: GitUiState = {
  tab: 'changes',
  selection: {
    paths: [],
    diffSide: 'unstaged',
    branchKey: null,
    commitOid: null,
    detailPath: null,
    parentIndex: null,
    stashOid: null,
    worktreePath: null,
  },
  filters: { branches: '', log: '', author: '', changes: '' },
  collapsed: [],
  logScope: { kind: 'head' },
  logLimit: 0,
  showUntracked: true,
  isDense: false,
  dialog: null,
}

export const emptyDetail: GitDetail = {
  commit: null,
  diff: null,
  isLoading: false,
  error: null,
  stages: [],
  stage: null,
  stageText: null,
  compare: null,
}

export const emptyActivity: GitActivity = { running: null, result: null, isSessionBusy: false }

export const defaultPrefs: GitPrefs = {
  repoHooks: 'repo',
  autoRefresh: 'turn',
  autoFetch: false,
  pageSize: 120,
  openOnStart: false,
}

export const emptyDraft: GitDraft = { commitMessage: '', fields: {}, flags: {} }

export const snapshot = atom({ plugin: 'desktop-git', key: 'snapshot' } as const, emptySnapshot, { shape: SHAPE })
export const ui = atom({ plugin: 'desktop-git', key: 'ui' } as const, emptyUi, { shape: SHAPE })
export const detail = atom({ plugin: 'desktop-git', key: 'detail' } as const, emptyDetail, { shape: SHAPE })
export const activity = atom({ plugin: 'desktop-git', key: 'activity' } as const, emptyActivity, { shape: SHAPE })
export const prefs = atom({ plugin: 'desktop-git', key: 'prefs' } as const, defaultPrefs, { shape: SHAPE })
export const draft = atom({ plugin: 'desktop-git', key: 'draft' } as const, emptyDraft, { shape: SHAPE })

/** Key of the store entry that keeps preferences across sessions. */
export const PREFS_STORE_KEY = 'desktop-git.prefs.v1'

/**
 * Accessors.
 *
 * The engine's source scan reads a state reference only where it is written,
 * so every `read`/`update` call lives in this file and the rest of the mod goes
 * through these functions. A drawing subscribes by reading the atoms declared
 * in its own module (see `register.tsx`).
 */

export function getSnapshot($: EngineInterface): Promise<GitSnapshot> {
  return read($, snapshot)
}
export function patchSnapshot($: EngineInterface, change: (value: GitSnapshot) => GitSnapshot): Promise<GitSnapshot> {
  return update($, snapshot, change)
}

export function getUi($: EngineInterface): Promise<GitUiState> {
  return read($, ui)
}
export function patchUi($: EngineInterface, change: (value: GitUiState) => GitUiState): Promise<GitUiState> {
  return update($, ui, change)
}

export function getDetail($: EngineInterface): Promise<GitDetail> {
  return read($, detail)
}
export function patchDetail($: EngineInterface, change: (value: GitDetail) => GitDetail): Promise<GitDetail> {
  return update($, detail, change)
}

export function getActivity($: EngineInterface): Promise<GitActivity> {
  return read($, activity)
}
export function patchActivity($: EngineInterface, change: (value: GitActivity) => GitActivity): Promise<GitActivity> {
  return update($, activity, change)
}

export function getPrefs($: EngineInterface): Promise<GitPrefs> {
  return read($, prefs)
}
export function patchPrefs($: EngineInterface, change: (value: GitPrefs) => GitPrefs): Promise<GitPrefs> {
  return update($, prefs, change)
}

export function getDraft($: EngineInterface): Promise<GitDraft> {
  return read($, draft)
}
export function patchDraft($: EngineInterface, change: (value: GitDraft) => GitDraft): Promise<GitDraft> {
  return update($, draft, change)
}