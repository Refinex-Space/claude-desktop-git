import type { EngineInterface } from 'claude-code'

import { Git } from '../src/git/exec.ts'
import { GitError } from '../src/git/types.ts'
import type { StatusEntry } from '../src/git/types.ts'
import * as ops from '../src/git/write.ts'
import type { Guard, PathExpectation, WriteContext } from '../src/git/write.ts'
import { compareRefs, loadConflicts, loadFileDiff, loadStashFiles, readStage } from '../src/git/read.ts'
import type { DiffSource } from '../src/git/read.ts'
import { MAX_SUBJECT_SAMPLES, buildCommitPrompt, cleanCommitMessage } from '../src/git/message.ts'
import type { ContextFile } from '../src/git/message.ts'
import { translate } from './ui/strings.ts'
import { execAdapter, fsAdapter } from './host.ts'
import { emptyDetail, getActivity, getDraft, getPrefs, getSnapshot, getUi, patchActivity, patchDetail, patchDraft, patchPrefs, patchUi } from './state.ts'
import { hooksPolicyFor, loadMoreLog, openCommit, refresh, runOperation, setLogScope } from './controller.ts'
import type { GitDialog, GitSnapshot, GitTab } from '../types/index.js'

/**
 * Handlers.
 *
 * A render hook may not write state, so every press lands here. Each handler
 * builds its guard from the snapshot the user is looking at, and the operation
 * re-checks that guard against Git before it runs.
 */

function expectationOf(entry: StatusEntry): PathExpectation {
  return {
    path: entry.path,
    staged: entry.staged?.code,
    unstaged: entry.unstaged?.code,
    untracked: entry.isUntracked || undefined,
    conflict: entry.conflict,
  }
}

function baseGuard(current: GitSnapshot): Guard {
  const head = current.status?.head
  return {
    headOid: head === undefined || head.kind === 'unborn' ? null : head.oid,
    headBranch: head === undefined || head.kind === 'detached' ? null : head.branch,
    fingerprint: current.status?.fingerprint,
  }
}

function pathGuard(current: GitSnapshot, entries: StatusEntry[]): Guard {
  return { ...baseGuard(current), fingerprint: undefined, paths: entries.map(expectationOf) }
}

async function writeContext($: EngineInterface): Promise<WriteContext> {
  const current = await getSnapshot($)
  const settings = await getPrefs($)
  if (current.repo === null) throw new GitError('not-a-repository', 'This folder is not a Git repository.')
  return {
    git: new Git(execAdapter($), current.repo.worktreeRoot),
    repo: current.repo,
    hooks: hooksPolicyFor(settings.repoHooks, current.repo),
    resolvePath: async path => {
      const stat = await $.fs.stat(path, { resolve: true })
      return stat.realPath ?? path
    },
  }
}

export async function closeDialog($: EngineInterface): Promise<void> {
  await patchUi($, value => ({ ...value, dialog: null }))
  await patchDraft($, value => ({ ...value, fields: {}, flags: {} }))
}

export async function openDialog($: EngineInterface, dialog: GitDialog): Promise<void> {
  const fields: Record<string, string> = {}
  const flags: Record<string, boolean> = {}
  switch (dialog.kind) {
    case 'newBranch':
      fields.name = ''
      flags.switchTo = dialog.switchTo
      flags.track = dialog.startPoint.includes('/') && !dialog.startPoint.startsWith('refs/')
      break
    case 'renameBranch':
      fields.name = dialog.branch
      break
    case 'newTag':
      fields.name = ''
      fields.message = ''
      flags.annotated = false
      break
    case 'push':
      fields.remote = dialog.remote
      fields.remoteBranch = dialog.remoteBranch
      flags.setUpstream = dialog.setUpstream
      break
    case 'pushTag':
      fields.remote = (await getSnapshot($)).refs?.remoteConfigs[0]?.name ?? 'origin'
      break
    case 'pull':
      fields.strategy = 'ff-only'
      break
    case 'merge':
      fields.strategy = 'default'
      break
    case 'stashPush':
      fields.message = ''
      flags.includeUntracked = dialog.includeUntracked
      break
    case 'newWorktree':
      fields.path = ''
      fields.branch = ''
      break
    case 'setUpstream':
      fields.upstream = ''
      break
    case 'cherryPick':
    case 'revert':
      fields.mainline = dialog.mainline === null ? '' : String(dialog.mainline)
      break
    default:
      break
  }
  await patchDraft($, value => ({ ...value, fields, flags }))
  await patchUi($, value => ({ ...value, dialog }))
}

export async function setField($: EngineInterface, name: string, value: string): Promise<void> {
  await patchDraft($, current => ({ ...current, fields: { ...current.fields, [name]: value } }))
}

export async function setFlag($: EngineInterface, name: string, value: boolean): Promise<void> {
  await patchDraft($, current => ({ ...current, flags: { ...current.flags, [name]: value } }))
}

export async function setTab($: EngineInterface, tab: GitTab): Promise<void> {
  await patchUi($, value => ({ ...value, tab }))
  if (tab === 'log') {
    const current = await getSnapshot($)
    if (current.log === null) await refresh($, { withLog: true })
  }
}

export async function setFilter($: EngineInterface, key: 'branches' | 'log' | 'author' | 'changes', value: string): Promise<void> {
  await patchUi($, current => ({ ...current, filters: { ...current.filters, [key]: value } }))
  if (key === 'log' || key === 'author') await refresh($, { withLog: true })
}

export async function toggleGroup($: EngineInterface, key: string): Promise<void> {
  await patchUi($, value => ({
    ...value,
    collapsed: value.collapsed.includes(key) ? value.collapsed.filter(item => item !== key) : [...value.collapsed, key],
  }))
}

export async function toggleDense($: EngineInterface): Promise<void> {
  await patchUi($, value => ({ ...value, isDense: !value.isDense }))
}

export async function dismissResult($: EngineInterface): Promise<void> {
  await patchActivity($, value => ({ ...value, result: null }))
}

/* -------------------------------------------------------------- changes */

/** Load the diff for the path being viewed. */
async function showPath($: EngineInterface, path: string, side: 'staged' | 'unstaged'): Promise<void> {
  const current = await getSnapshot($)
  const entry = current.status?.entries.find(item => item.path === path)
  const source: DiffSource =
    entry?.conflict !== undefined
      ? { kind: 'conflicted', path }
      : entry?.isUntracked
        ? { kind: 'untracked', path }
        : { kind: side === 'staged' ? 'staged' : 'unstaged', path }
  await openDiff($, source)
}

/**
 * Keep the file view truthful after a write: follow the path to the side it
 * still has (a staged file is shown staged), or leave the view when the change
 * is gone. Without it the view would keep drawing a patch Git no longer has.
 */
async function reconcileDetail($: EngineInterface, prefer: 'staged' | 'unstaged', touched?: readonly string[]): Promise<void> {
  const state = await getUi($)
  const path = state.selection.detailPath
  if (path === null || state.tab !== 'changes') return
  if (touched !== undefined && !touched.includes(path)) return
  const current = await getSnapshot($)
  const entry = current.status?.entries.find(item => item.path === path)
  if (!entry) {
    await closeFile($)
    return
  }
  const has = (side: 'staged' | 'unstaged') =>
    side === 'staged' ? entry.staged !== undefined : entry.unstaged !== undefined || entry.isUntracked || entry.conflict !== undefined
  const side = has(prefer) ? prefer : has(state.selection.diffSide) ? state.selection.diffSide : has('staged') ? 'staged' : 'unstaged'
  await patchUi($, value => ({ ...value, selection: { ...value.selection, diffSide: side } }))
  await showPath($, path, side)
}

/** The header's Refresh: re-read the repository, then the file on screen. */
export async function refreshAll($: EngineInterface): Promise<void> {
  await refresh($, { isFull: true })
  const state = await getUi($)
  await reconcileDetail($, state.selection.diffSide)
}

/**
 * Open one file's diff. This is the row's name, not its checkbox: what is on
 * screen and what is ticked are two different things, as in an IDE.
 */
export async function selectPath($: EngineInterface, path: string, side: 'staged' | 'unstaged'): Promise<void> {
  const state = await getUi($)
  const closing = state.selection.detailPath === path && state.selection.diffSide === side
  await patchUi($, value => ({
    ...value,
    selection: { ...value.selection, detailPath: closing ? null : path, diffSide: side },
  }))
  if (closing) {
    await patchDetail($, value => ({ ...value, diff: null, stage: null, stageText: null }))
    return
  }
  await showPath($, path, side)
}

/**
 * Tick one path in or out of the set a Stage / Unstage will act on.
 *
 * The set spans sections, so a staged file and an untracked one can be picked
 * together. The Mod UI's press carries no modifier keys, so the checkbox is
 * the multi-select — drawn with the host's own Box and Text, inside the Button
 * that takes the press, because an `Svg` passes no press through.
 */
export async function togglePath($: EngineInterface, path: string): Promise<void> {
  await patchUi($, value => {
    const already = value.selection.paths.includes(path)
    const paths = already ? value.selection.paths.filter(item => item !== path) : [...value.selection.paths, path]
    return { ...value, selection: { ...value.selection, paths } }
  })
}

export async function clearSelection($: EngineInterface): Promise<void> {
  await patchUi($, value => ({ ...value, selection: { ...value.selection, paths: [] } }))
}

/**
 * Tick a whole group, or untick it when every path in it is already ticked —
 * the group heading's checkbox, and the toolbar's "all".
 */
export async function toggleMany($: EngineInterface, paths: readonly string[]): Promise<void> {
  if (paths.length === 0) return
  await patchUi($, value => {
    const current = value.selection.paths
    const every = paths.every(path => current.includes(path))
    const next = every ? current.filter(path => !paths.includes(path)) : [...current, ...paths.filter(path => !current.includes(path))]
    return { ...value, selection: { ...value.selection, paths: next } }
  })
}

/** Switch which side of the open file is on screen, staying in the file view. */
export async function showSide($: EngineInterface, path: string, side: 'staged' | 'unstaged'): Promise<void> {
  await patchUi($, value => ({ ...value, selection: { ...value.selection, detailPath: path, diffSide: side } }))
  await showPath($, path, side)
}

/** Leave the file view and go back to the list. */
export async function closeFile($: EngineInterface): Promise<void> {
  await patchUi($, value => ({ ...value, selection: { ...value.selection, detailPath: null } }))
  await patchDetail($, value => ({ ...value, diff: null, stage: null, stageText: null, error: null }))
}

/**
 * Open the change before or after the one on screen, in the order the list
 * draws them, so a review is one key per file.
 */
export async function stepFile($: EngineInterface, order: readonly { path: string; side: 'staged' | 'unstaged' }[], by: 1 | -1): Promise<void> {
  if (order.length === 0) return
  const state = await getUi($)
  const at = order.findIndex(item => item.path === state.selection.detailPath && item.side === state.selection.diffSide)
  const from = at === -1 ? order.findIndex(item => item.path === state.selection.detailPath) : at
  const next = order[(from + by + order.length) % order.length]
  if (!next) return
  await patchUi($, value => ({ ...value, selection: { ...value.selection, detailPath: next.path, diffSide: next.side } }))
  await showPath($, next.path, next.side)
}

export async function openDiff($: EngineInterface, source: DiffSource): Promise<void> {
  const current = await getSnapshot($)
  if (current.repo === null) return
  const git = new Git(execAdapter($), current.repo.worktreeRoot)
  await patchDetail($, value => ({ ...value, isLoading: true, error: null, stage: null, stageText: null }))
  try {
    const diff = await loadFileDiff(git, fsAdapter($), current.repo, source)
    const conflicts = source.kind === 'conflicted' ? await loadConflicts(git) : []
    const stages = conflicts.find(item => item.path === source.path)?.stages ?? []
    await patchDetail($, value => ({ ...value, diff, isLoading: false, stages }))
  } catch (error) {
    await patchDetail($, value => ({ ...value, isLoading: false, error: error instanceof Error ? error.message : String(error) }))
  }
}

export async function showStage($: EngineInterface, path: string, stage: number | null): Promise<void> {
  const current = await getSnapshot($)
  if (current.repo === null) return
  const git = new Git(execAdapter($), current.repo.worktreeRoot)
  if (stage === null) {
    await patchDetail($, value => ({ ...value, stage: null, stageText: null }))
    return
  }
  const text = await readStage(git, stage, path)
  await patchDetail($, value => ({ ...value, stage, stageText: text }))
}

export async function setCommitMessage($: EngineInterface, message: string): Promise<void> {
  await patchDraft($, value => ({ ...value, commitMessage: message }))
}

/* ------------------------------------------------- commit message drafting */

/**
 * The call in flight, so a second press cancels it.
 *
 * A module variable, not state: it holds no value a drawing reads, and the
 * engine's own documentation shows this shape for a Cancel that reaches a call
 * an earlier press started. A reload drops it, which cuts the call — the draft
 * simply does not arrive.
 */
let drafting: AbortController | null = null

/** How many patches one draft reads before the rest are named without one. */
const MAX_DRAFT_FILES = 40

export function cancelGenerate(): void {
  drafting?.abort()
}

function draftSources(entry: StatusEntry): DiffSource[] {
  const path = entry.path
  if (entry.conflict !== undefined) return [{ kind: 'conflicted', path }]
  if (entry.isUntracked) return [{ kind: 'untracked', path }]
  const sources: DiffSource[] = []
  if (entry.staged !== undefined) sources.push({ kind: 'staged', path })
  if (entry.unstaged !== undefined) sources.push({ kind: 'unstaged', path })
  return sources
}

/**
 * Write a commit-message draft with one model call.
 *
 * Scope is what the person ticked; with nothing ticked it is every change in
 * the working tree, staged and unstaged alike. All patches are read before the
 * call, so the draft describes one consistent moment of the repository.
 *
 * This is the only place the mod calls a model, and it writes nothing but text
 * into the message field: no staging, no commit, no working-tree change. The
 * person reads the draft and presses Commit themselves, under the same guard
 * as a message they typed.
 */
export async function generateCommitMessage($: EngineInterface): Promise<void> {
  const settings = await getPrefs($)
  const lang = settings.language === 'zh' ? 'zh' : 'en'
  const say = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) => translate(lang, key, params)
  const label = say('gen')
  const report = async (ok: boolean, detail: string): Promise<void> => {
    await patchActivity($, value => ({ ...value, generating: false, result: { ok, label, detail, at: Date.now() } }))
  }

  const activity = await getActivity($)
  if (activity.generating) return
  if (activity.running !== null) {
    await report(false, say('genBusy'))
    return
  }

  const current = await getSnapshot($)
  const state = await getUi($)
  if (current.repo === null) return
  const all = current.status?.entries ?? []
  const ticked = state.selection.paths
  const scoped = ticked.length === 0 ? all : all.filter(entry => ticked.includes(entry.path))
  if (scoped.length === 0) {
    await report(false, say('genNothing'))
    return
  }

  const model =
    settings.commitModel === 'session'
      ? await $.session.model()
      : settings.commitModel === 'custom'
        ? settings.commitModelId.trim()
        : settings.commitModel
  if (model === '') {
    await report(false, say('genNoModel'))
    return
  }

  await patchActivity($, value => ({ ...value, generating: true, result: null }))
  const stop = new AbortController()
  drafting = stop
  try {
    const git = new Git(execAdapter($), current.repo.worktreeRoot)
    const subjects = ((await git.tryRead(['log', '-n', String(MAX_SUBJECT_SAMPLES), '--format=%s'])) ?? '')
      .split('\n')
      .filter(line => line !== '')

    const files: ContextFile[] = []
    const alsoChanged: string[] = []
    let reads = 0
    for (const entry of scoped) {
      for (const source of draftSources(entry)) {
        if (reads >= MAX_DRAFT_FILES) {
          alsoChanged.push(entry.path)
          continue
        }
        reads += 1
        const diff = await loadFileDiff(git, fsAdapter($), current.repo, source)
        if (diff.patch === '') {
          alsoChanged.push(entry.path)
          continue
        }
        files.push({ path: entry.path, label: source.kind, patch: diff.patch })
      }
    }
    if (files.length === 0) {
      await report(false, say('genNothing'))
      return
    }

    const ask = buildCommitPrompt({
      files,
      subjects,
      language: lang,
      alsoChanged: [...new Set(alsoChanged)],
      branch: current.status?.head.kind === 'detached' ? null : (current.status?.head.branch ?? null),
      status: scoped
        .map(entry => {
          const letters = `${entry.staged?.code ?? ' '}${entry.unstaged?.code ?? (entry.isUntracked ? '?' : ' ')}`
          return `  ${letters} ${entry.origPath ? `${entry.origPath} -> ${entry.path}` : entry.path}`
        })
        .join('\n'),
    })
    const reply = await $.model.complete(
      { model, system: ask.system, prompt: ask.prompt, maxTokens: 2048, timeoutMs: 60_000 },
      { signal: stop.signal },
    )
    if (!reply.isAnswered) {
      const detail =
        reply.reason === 'aborted'
          ? say('genCancelled')
          : reply.reason === 'empty-reply'
            ? say('genEmpty')
            : say('genApiError', { status: reply.status ?? 'error' })
      await report(false, detail)
      return
    }
    const message = cleanCommitMessage(reply.text)
    if (message === '') {
      await report(false, say('genEmpty'))
      return
    }
    await patchDraft($, value => ({ ...value, commitMessage: message }))
    const notes = [
      ask.masked > 0 ? say('genMasked', { n: ask.masked }) : null,
      ask.isTruncated ? say('genCut') : null,
    ].filter((note): note is string => note !== null)
    const detail = say('genDone', { n: scoped.length, model: reply.model ?? model })
    await report(true, notes.length === 0 ? detail : `${detail} — ${notes.join('; ')}`)
  } catch (error) {
    await report(false, say('genFailed', { reason: error instanceof Error ? error.message : String(error) }))
  } finally {
    if (drafting === stop) drafting = null
    await patchActivity($, value => (value.generating ? { ...value, generating: false } : value))
  }
}

export async function stageSelected($: EngineInterface): Promise<void> {
  const current = await getSnapshot($)
  const state = await getUi($)
  const entries = (current.status?.entries ?? []).filter(
    entry => state.selection.paths.includes(entry.path) && (entry.unstaged !== undefined || entry.isUntracked),
  )
  if (entries.length === 0) return
  await runOperation($, `Stage ${entries.length} path(s)`, async () => {
    const context = await writeContext($)
    return ops.stagePaths(context, pathGuard(current, entries), entries.map(entry => entry.path))
  })
  await reconcileDetail($, 'staged', entries.map(entry => entry.path))
}

export async function unstageSelected($: EngineInterface): Promise<void> {
  const current = await getSnapshot($)
  const state = await getUi($)
  const entries = (current.status?.entries ?? []).filter(entry => state.selection.paths.includes(entry.path) && entry.staged !== undefined)
  if (entries.length === 0) return
  await runOperation($, `Unstage ${entries.length} path(s)`, async () => {
    const context = await writeContext($)
    return ops.unstagePaths(context, pathGuard(current, entries), entries.map(entry => entry.path))
  })
  await reconcileDetail($, 'unstaged', entries.map(entry => entry.path))
}

export async function stageAll($: EngineInterface, side: 'staged' | 'unstaged', only?: readonly string[]): Promise<void> {
  const current = await getSnapshot($)
  const entries =
    side === 'unstaged'
      ? (current.status?.entries ?? []).filter(entry => entry.unstaged !== undefined || entry.isUntracked)
      : (current.status?.entries ?? []).filter(entry => entry.staged !== undefined)
  const scoped = only === undefined ? entries : entries.filter(entry => only.includes(entry.path))
  if (scoped.length === 0) return
  const label = side === 'unstaged' ? `Stage ${scoped.length} path(s)` : `Unstage ${scoped.length} path(s)`
  await runOperation($, label, async () => {
    const context = await writeContext($)
    const guard = pathGuard(current, scoped)
    const paths = scoped.map(entry => entry.path)
    return side === 'unstaged' ? ops.stagePaths(context, guard, paths) : ops.unstagePaths(context, guard, paths)
  })
  await reconcileDetail($, side === 'unstaged' ? 'staged' : 'unstaged', scoped.map(entry => entry.path))
}

export async function commitStaged($: EngineInterface, isAmend: boolean): Promise<void> {
  const current = await getSnapshot($)
  const state = await getDraft($)
  const staged = (current.status?.entries ?? []).filter(entry => entry.staged !== undefined)
  const outcome = await runOperation(
    $,
    isAmend ? 'Amend last commit' : 'Commit',
    async () => {
      const context = await writeContext($)
      return ops.commit(context, baseGuard(current), {
        message: state.commitMessage,
        isAmend,
        expectedStaged: staged.map(expectationOf),
        allowEmpty: false,
      })
    },
    { requiresIdle: true },
  )
  if (outcome?.ok) {
    await reconcileDetail($, 'unstaged')
    await patchDraft($, value => ({ ...value, commitMessage: '' }))
    if (outcome.newOid) $.ui.toast(`Committed ${outcome.newOid.slice(0, 8)}`)
  }
  await closeDialog($)
}

/* ------------------------------------------------------------- branches */

export async function selectBranch($: EngineInterface, key: string | null): Promise<void> {
  await patchUi($, value => ({ ...value, selection: { ...value.selection, branchKey: value.selection.branchKey === key ? null : key } }))
}

export async function switchToBranch($: EngineInterface, branch: string): Promise<void> {
  const current = await getSnapshot($)
  await runOperation(
    $,
    `Switch to ${branch}`,
    async () => ops.switchBranch(await writeContext($), baseGuard(current), branch),
    { requiresIdle: true },
  )
}

export async function checkoutDetached($: EngineInterface, revision: string): Promise<void> {
  const current = await getSnapshot($)
  await runOperation(
    $,
    `Checkout ${revision.slice(0, 12)} (detached)`,
    async () => ops.switchDetached(await writeContext($), baseGuard(current), revision),
    { requiresIdle: true },
  )
}

export async function trackRemote($: EngineInterface, remoteShort: string): Promise<void> {
  const current = await getSnapshot($)
  const slash = remoteShort.indexOf('/')
  const localName = slash === -1 ? remoteShort : remoteShort.slice(slash + 1)
  await runOperation(
    $,
    `Create ${localName} from ${remoteShort}`,
    async () => ops.trackRemoteBranch(await writeContext($), baseGuard(current), remoteShort, localName),
    { requiresIdle: true },
  )
}

/* ----------------------------------------------------------------- sync */

export async function fetchRemote($: EngineInterface, remote: string): Promise<void> {
  await runOperation($, `Fetch ${remote}`, async () => ops.fetch(await writeContext($), remote, { prune: false, tags: false }))
}

/**
 * The opt-in background fetch (`autoFetch`, off by default).
 *
 * Rate-limited, skipped while anything else runs or Claude is working, and
 * never prunes: a background fetch may only add remote-tracking refs. A failure
 * is quiet — it leaves the last result alone rather than raising a bar the user
 * did not ask for.
 */
let lastAutoFetchAt = 0
const AUTO_FETCH_INTERVAL_MS = 5 * 60_000

export async function autoFetchTick($: EngineInterface): Promise<void> {
  const settings = await getPrefs($)
  if (!settings.autoFetch) return
  const now = Date.now()
  if (now - lastAutoFetchAt < AUTO_FETCH_INTERVAL_MS) return
  const current = await getSnapshot($)
  if (current.repo === null) return
  const activity = await getActivity($)
  if (activity.running !== null) return
  const info = await $.session.info()
  if ((info.state?.status ?? 'idle') !== 'idle') return

  const upstream = current.status?.upstream
  const remote = (upstream ? upstream.short.split('/')[0] : current.refs?.remoteConfigs[0]?.name) ?? null
  if (remote === null) return

  lastAutoFetchAt = now
  try {
    const outcome = await ops.fetch(await writeContext($), remote, { prune: false, tags: false })
    if (outcome.ok) await refresh($)
  } catch {
    // A background fetch that cannot reach the network is not an error the
    // user needs to see; the next tick tries again.
  }
}

export async function pushCurrent($: EngineInterface): Promise<void> {
  const current = await getSnapshot($)
  const head = current.status?.head
  if (!head || head.kind !== 'branch') return
  const upstream = current.status?.upstream
  const remotes = current.refs?.remoteConfigs ?? []
  const remote = (upstream ? upstream.short.split('/')[0] : remotes[0]?.name) ?? 'origin'
  const remoteBranch = upstream ? upstream.short.slice(remote.length + 1) : head.branch
  await openDialog($, { kind: 'push', branch: head.branch, remote, remoteBranch, setUpstream: upstream === null })
}

/* -------------------------------------------------------------- history */

export async function selectCommit($: EngineInterface, oid: string): Promise<void> {
  const state = await getUi($)
  if (state.selection.commitOid === oid) {
    await patchUi($, value => ({ ...value, selection: { ...value.selection, commitOid: null, detailPath: null } }))
    await patchDetail($, () => emptyDetail)
    return
  }
  await openCommit($, oid, null)
}

/** Leave a commit's detail and go back to the history list. */
export async function closeCommit($: EngineInterface): Promise<void> {
  await patchUi($, value => ({ ...value, selection: { ...value.selection, commitOid: null, detailPath: null } }))
  await patchDetail($, () => emptyDetail)
}

/** Open the commit before or after the one on screen, in the list's order. */
export async function stepCommit($: EngineInterface, oids: readonly string[], by: 1 | -1): Promise<void> {
  const state = await getUi($)
  const at = oids.indexOf(state.selection.commitOid ?? '')
  const next = oids[at + by]
  if (next === undefined) return
  await openCommit($, next, null)
}

export async function selectCommitParent($: EngineInterface, parentIndex: number | null): Promise<void> {
  const state = await getUi($)
  const oid = state.selection.commitOid
  if (oid === null) return
  await openCommit($, oid, parentIndex)
}

export async function selectDetailPath($: EngineInterface, path: string): Promise<void> {
  const state = await getUi($)
  const oid = state.selection.commitOid
  const stashOid = state.selection.stashOid
  await patchUi($, value => ({ ...value, selection: { ...value.selection, detailPath: path } }))
  if (oid !== null) {
    await openDiff($, { kind: 'commit', oid, path, parentIndex: state.selection.parentIndex })
  } else if (stashOid !== null) {
    await openDiff($, { kind: 'stash', oid: stashOid, path })
  }
}

export async function moreLog($: EngineInterface): Promise<void> {
  await loadMoreLog($)
}

export async function changeLogScope($: EngineInterface, kind: 'head' | 'all'): Promise<void> {
  await setLogScope($, kind === 'head' ? { kind: 'head' } : { kind: 'all' })
}

export async function copyText($: EngineInterface, text: string, surface: string): Promise<void> {
  const result = await $.ui.copy({ text, surface: surface === 'desktop' ? 'desktop' : undefined })
  $.ui.toast(result.isCopied ? 'Copied' : 'The app did not accept the copy')
}

/* ---------------------------------------------------------------- stash */

export async function selectStash($: EngineInterface, oid: string | null): Promise<void> {
  await patchUi($, value => ({ ...value, selection: { ...value.selection, stashOid: oid, commitOid: null, detailPath: null } }))
  await patchDetail($, () => emptyDetail)
  if (oid === null) return
  const current = await getSnapshot($)
  if (current.repo === null) return
  const git = new Git(execAdapter($), current.repo.worktreeRoot)
  await patchDetail($, value => ({ ...value, isLoading: true }))
  try {
    const files = await loadStashFiles(git, oid)
    await patchDetail($, value => ({
      ...value,
      isLoading: false,
      commit: {
        oid,
        parents: [],
        authorName: '',
        authorEmail: '',
        authorTime: 0,
        committerName: '',
        committerTime: 0,
        message: current.stash.find(item => item.oid === oid)?.message ?? '',
        files,
        isTruncated: false,
      },
    }))
  } catch (error) {
    await patchDetail($, value => ({ ...value, isLoading: false, error: error instanceof Error ? error.message : String(error) }))
  }
}

/* ----------------------------------------------------------- comparison */

export async function runCompare($: EngineInterface, from: string, to: string): Promise<void> {
  const current = await getSnapshot($)
  if (current.repo === null) return
  const git = new Git(execAdapter($), current.repo.worktreeRoot)
  await patchDetail($, value => ({ ...value, isLoading: true, error: null }))
  try {
    const result = await compareRefs(git, from, to)
    await patchDetail($, value => ({ ...value, isLoading: false, compare: { from, to, ...result } }))
    await patchUi($, value => ({ ...value, dialog: null }))
  } catch (error) {
    await patchDetail($, value => ({ ...value, isLoading: false, error: error instanceof Error ? error.message : String(error) }))
  }
}

export async function closeCompare($: EngineInterface): Promise<void> {
  await patchDetail($, value => ({ ...value, compare: null }))
}

/** Open History scoped to one ref, from that ref's menu. */
export async function showRefHistory($: EngineInterface, ref: string): Promise<void> {
  await patchUi($, value => ({ ...value, tab: 'log', selection: { ...value.selection, commitOid: null, detailPath: null } }))
  await setLogScope($, { kind: 'ref', ref })
}

/* ------------------------------------------------- dialog confirmations */

/** Run whatever the open dialog describes, using the draft's fields. */
export async function confirmDialog($: EngineInterface): Promise<void> {
  const state = await getUi($)
  const current = await getSnapshot($)
  const form = await getDraft($)
  const dialog = state.dialog
  if (dialog === null) return
  const field = (name: string): string => (form.fields[name] ?? '').trim()
  const flag = (name: string): boolean => form.flags[name] === true
  const guard = baseGuard(current)

  const run = async (label: string, body: (context: ops.WriteContext) => Promise<ops.WriteOutcome>, requiresIdle = true) => {
    const outcome = await runOperation($, label, async () => body(await writeContext($)), { requiresIdle })
    if (outcome?.ok) await closeDialog($)
    return outcome
  }

  switch (dialog.kind) {
    case 'newBranch':
      await run(`Create branch ${field('name')}`, context =>
        ops.createBranch(context, guard, {
          name: field('name'),
          startPoint: dialog.startPoint,
          switchTo: flag('switchTo'),
          track: flag('track'),
        }),
      )
      return
    case 'renameBranch':
      await run(`Rename ${dialog.branch}`, context => ops.renameBranch(context, guard, dialog.branch, field('name')))
      return
    case 'deleteBranch':
      await run(`Delete branch ${dialog.branch}`, context => ops.deleteBranch(context, guard, dialog.branch))
      return
    case 'deleteRemoteBranch':
      await run(`Delete ${dialog.remote}/${dialog.branch} on the remote`, context =>
        ops.deleteRemoteBranch(context, guard, dialog.remote, dialog.branch),
      )
      return
    case 'newTag':
      await run(`Create tag ${field('name')}`, context =>
        ops.createTag(context, guard, field('name'), dialog.target, flag('annotated') ? field('message') || field('name') : null),
      )
      return
    case 'deleteTag':
      await run(`Delete tag ${dialog.name}`, context => ops.deleteTag(context, guard, dialog.name))
      return
    case 'pushTag':
      await run(`Push tag ${dialog.name}`, context => ops.pushTag(context, field('remote') || 'origin', dialog.name), false)
      return
    case 'push':
      await run(`Push ${dialog.branch} to ${field('remote') || dialog.remote}`, context =>
        ops.push(context, guard, field('remote') || dialog.remote, dialog.branch, field('remoteBranch') || dialog.remoteBranch, flag('setUpstream')),
      )
      return
    case 'pull': {
      const strategy = (field('strategy') || 'ff-only') as ops.PullStrategy
      await run(`Pull ${dialog.remote}/${dialog.branch} (${strategy})`, context =>
        ops.pull(context, guard, dialog.remote, dialog.branch, strategy),
      )
      return
    }
    case 'merge': {
      const strategy = (field('strategy') || 'default') as 'default' | 'ff-only' | 'no-ff'
      await run(`Merge ${dialog.source}`, context => ops.merge(context, guard, { source: dialog.source, strategy, message: null }))
      return
    }
    case 'rebase':
      await run(`Rebase onto ${dialog.onto}`, context => ops.rebase(context, guard, dialog.onto))
      return
    case 'cherryPick': {
      const mainline = field('mainline') ? Number(field('mainline')) : null
      await run(`Cherry-pick ${dialog.oids.length} commit(s)`, context => ops.cherryPick(context, guard, dialog.oids, mainline))
      return
    }
    case 'revert': {
      const mainline = field('mainline') ? Number(field('mainline')) : null
      await run(`Revert ${dialog.oids.length} commit(s)`, context => ops.revert(context, guard, dialog.oids, mainline))
      return
    }
    case 'stashPush':
      await run('Stash changes', context => ops.stashPush(context, guard, field('message'), flag('includeUntracked'), null))
      return
    case 'stashApply':
      await run(dialog.pop ? 'Pop stash' : 'Apply stash', context => ops.stashApply(context, guard, dialog.oid, dialog.pop))
      return
    case 'stashDrop':
      await run(`Drop ${dialog.selector}`, context => ops.stashDrop(context, dialog.selector, dialog.oid), false)
      return
    case 'discard':
      await run(`Discard unstaged changes in ${dialog.paths.length} file(s)`, context => ops.discardUnstaged(context, guard, dialog.paths))
      await reconcileDetail($, 'unstaged', dialog.paths)
      return
    case 'newWorktree':
      await run('Add worktree', context =>
        ops.addWorktree(context, field('path'), { newBranch: field('branch') || null, startPoint: dialog.startPoint }),
      )
      return
    case 'removeWorktree':
      await run('Remove worktree', context => ops.removeWorktree(context, context.repo, dialog.path))
      return
    case 'setUpstream':
      await run(`Set upstream of ${dialog.branch}`, context =>
        ops.setUpstream(context, guard, dialog.branch, field('upstream') === '' ? null : field('upstream')),
      )
      return
    case 'compare':
      await runCompare($, dialog.from, dialog.to)
      return
    case 'amend':
      await commitStaged($, true)
      return
    case 'settings':
      await closeDialog($)
      return
  }
}

/** Continue / skip / abort whatever Git operation is in progress. */
export async function advance($: EngineInterface, action: 'continue' | 'skip' | 'abort'): Promise<void> {
  const current = await getSnapshot($)
  const operation = current.operation
  if (operation === null) return
  const kind = operation.kind === 'rebase-merge' || operation.kind === 'rebase-apply' ? 'rebase' : operation.kind
  if (kind === 'bisect') return
  await runOperation($, `${operation.label}: ${action}`, async () =>
    ops.advanceOperation(await writeContext($), kind, action),
  )
}

export async function setPref(
  $: EngineInterface,
  key: 'language' | 'repoHooks' | 'autoRefresh' | 'autoFetch' | 'openOnStart' | 'pageSize' | 'commitModel' | 'commitModelId',
  value: string | boolean | number,
): Promise<void> {
  await patchPrefs($, current => ({ ...current, [key]: value }))
  const settings = await getPrefs($)
  await $.store.set('desktop-git.prefs.v1', settings)
}