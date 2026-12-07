import { atom, read } from 'claude-code'
import type { Register } from 'claude-code'

import {
  SHAPE,
  defaultPrefs,
  emptyActivity,
  emptyDetail,
  emptyDraft,
  emptySnapshot,
  emptyUi,
  getPrefs,
  getSnapshot,
  patchActivity,
  patchPrefs,
  patchUi,
} from './state.ts'
import { PANE_ID, PANE_TITLE, cancelRefreshTimer, refresh, scheduleRefresh } from './controller.ts'
import { translate } from './ui/strings.ts'
import { autoFetchTick } from './actions.ts'
import { paneView } from './ui/pane.tsx'
import type { Ctx } from './ui/ctx.ts'
import type { GitPrefs, GitTab } from '../types/index.js'

/**
 * Claude Desktop Git — a native source-control panel for Claude Desktop's
 * local Code sessions, built on the official Claude Code Mods API.
 *
 * Everything outside this module is reached through `$`; the Git domain under
 * `src/` holds no host imports and is tested against real repositories under
 * Node.
 */

const COMMAND = 'git'
const FILE_TOOLS = ['Edit', 'Write', 'NotebookEdit', 'Bash']

// The drawing's own references. The engine reads a state source only where it
// is written, so the pane declares the atoms it subscribes with here. The shape
// tag comes from state.ts: one definition, so the reading and writing sides can
// never disagree about which stored value they accept.
const viewSnapshot = atom({ plugin: 'desktop-git', key: 'snapshot' } as const, emptySnapshot, { shape: SHAPE })
const viewUi = atom({ plugin: 'desktop-git', key: 'ui' } as const, emptyUi, { shape: SHAPE })
const viewDetail = atom({ plugin: 'desktop-git', key: 'detail' } as const, emptyDetail, { shape: SHAPE })
const viewActivity = atom({ plugin: 'desktop-git', key: 'activity' } as const, emptyActivity, { shape: SHAPE })
const viewPrefs = atom({ plugin: 'desktop-git', key: 'prefs' } as const, defaultPrefs, { shape: SHAPE })
const viewDraft = atom({ plugin: 'desktop-git', key: 'draft' } as const, emptyDraft, { shape: SHAPE })

function coercePrefs(stored: unknown, options: Record<string, unknown>): GitPrefs {
  const value = (stored ?? {}) as Partial<GitPrefs>
  const fromOptions = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
    const raw = options[key]
    return allowed.includes(raw as T) ? (raw as T) : fallback
  }
  return {
    language: value.language === 'zh' || value.language === 'en' ? value.language : fromOptions('language', ['en', 'zh'] as const, defaultPrefs.language),
    repoHooks: value.repoHooks === 'host' || value.repoHooks === 'repo' ? value.repoHooks : fromOptions('repoHooks', ['repo', 'host'] as const, defaultPrefs.repoHooks),
    autoRefresh:
      value.autoRefresh === 'off' || value.autoRefresh === 'tool' || value.autoRefresh === 'turn'
        ? value.autoRefresh
        : fromOptions('autoRefresh', ['turn', 'tool', 'off'] as const, defaultPrefs.autoRefresh),
    autoFetch: typeof value.autoFetch === 'boolean' ? value.autoFetch : options.autoFetch === true,
    pageSize: typeof value.pageSize === 'number' && value.pageSize >= 20 && value.pageSize <= 1000 ? value.pageSize : Number(options.pageSize) || defaultPrefs.pageSize,
    openOnStart: typeof value.openOnStart === 'boolean' ? value.openOnStart : options.openOnStart === true,
    commitModel:
      value.commitModel === 'session' ||
      value.commitModel === 'haiku' ||
      value.commitModel === 'sonnet' ||
      value.commitModel === 'opus' ||
      value.commitModel === 'custom'
        ? value.commitModel
        : fromOptions('commitModel', ['session', 'haiku', 'sonnet', 'opus', 'custom'] as const, defaultPrefs.commitModel),
    commitModelId: typeof value.commitModelId === 'string' ? value.commitModelId : typeof options.commitModelId === 'string' ? options.commitModelId : '',
  }
}

export const register: Register = (on, options) => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)

    await $.command.register({
      name: COMMAND,
      description: 'Open the Git panel: branches, changes, history and sync.',
      argumentHint: '[changes|branches|log|stash|worktrees]',
    })

    let stored: unknown
    try {
      stored = await $.store.get('desktop-git.prefs.v1')
    } catch {
      stored = undefined
    }
    const settings = coercePrefs(stored, options as Record<string, unknown>)
    await patchPrefs($, () => settings)

    const surfaces = await $.session.surfaces()
    if (!surfaces.includes('desktop')) {
      // Not the target host. Stay quiet and leave the session alone.
      return started
    }

    await refresh($, { isFull: true })
    if (settings.openOnStart) {
      void $.ui.open({ id: PANE_ID, title: PANE_TITLE })
    }
    if (settings.autoFetch) void autoFetchTick($)
    return started
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const surfaces = await $.session.surfaces()
    if (!surfaces.includes('desktop')) {
      return { text: translate((await getPrefs($)).language === 'zh' ? 'zh' : 'en', 'noDesktopSurface') }
    }
    const arg = (e.args ?? '').trim().toLowerCase()
    const tabs: GitTab[] = ['changes', 'branches', 'log', 'stash', 'worktrees']
    const tab = tabs.find(item => item === arg)
    if (tab) await patchUi($, value => ({ ...value, tab }))
    const opened = await $.ui.open({ id: PANE_ID, title: PANE_TITLE, focus: true })
    await refresh($, { withLog: tab === 'log' })
    const lang = (await getPrefs($)).language === 'zh' ? 'zh' : 'en'
    return { text: opened.isPlaced ? translate(lang, 'panelOpened') : translate(lang, 'panelNotPlaced', { reason: opened.reason ?? '' }) }
  })

  on('session.state', async ($, e, next) => {
    await patchActivity($, value => ({ ...value, isSessionBusy: e.status !== 'idle' }))
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    const settings = await getPrefs($)
    const current = await getSnapshot($)
    if (settings.autoRefresh !== 'off' && current.repo !== null) {
      scheduleRefresh($)
    }
    if (settings.autoFetch) void autoFetchTick($)
    return result
  })

  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    if (!FILE_TOOLS.includes(String(e.tool))) return result
    const settings = await getPrefs($)
    const current = await getSnapshot($)
    if (settings.autoRefresh === 'tool' && current.repo !== null) scheduleRefresh($)
    return result
  })

  on('ui.close', { id: PANE_ID }, async (_$, e, next) => {
    cancelRefreshTimer()
    return next(e)
  })

  on('session.end', async (_$, e, next) => {
    cancelRefreshTimer()
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE_ID }, async ($, e) => {
    if (e.surface !== 'desktop') {
      const { Box, Text } = $.ui.resolve(e)
      const lang = (await getPrefs($)).language === 'zh' ? 'zh' : 'en'
      return (
        <Box flexDirection="column" paddingX={1}>
          <Text>{translate(lang, 'desktopOnly')}</Text>
          <Text dimColor size="caption">{translate(lang, 'desktopOnlyHint')}</Text>
        </Box>
      )
    }

    const elements = $.ui.resolve(e)

    // Read through atoms declared in this module: a read while drawing is what
    // subscribes this instance, so a later write redraws exactly this pane.
    const [current, state, detailState, activityState, settings, form] = await Promise.all([
      read($, viewSnapshot),
      read($, viewUi),
      read($, viewDetail),
      read($, viewActivity),
      read($, viewPrefs),
      read($, viewDraft),
    ])

    const ctx: Ctx = {
      el: elements,
      columns: Math.max(24, e.props.bodyColumns),
      rows: Math.max(0, e.props.scroll?.bodyRows ?? 0),
      lang: settings.language === 'zh' ? 'zh' : 'en',
      snapshot: current,
      ui: state,
      detail: detailState,
      activity: activityState,
      prefs: settings,
      draft: form,
    }

    if (e.props.placement === 'widget') {
      const { Box, Text, Button } = elements
      const counts = current.status?.counts
      const head = current.status?.head
      const label = head === undefined ? 'Git' : head.kind === 'detached' ? `${translate(ctx.lang, 'detached')} ${head.oid.slice(0, 7)}` : head.branch
      const total = (counts?.staged ?? 0) + (counts?.unstaged ?? 0) + (counts?.untracked ?? 0)
      return (
        <Box flexDirection="column">
          <Button key="widget-open" plain onPress={() => $.ui.open({ id: PANE_ID, title: PANE_TITLE, focus: true })}>
            <Text color="claude" weight="medium" wrap="truncate-end">{label}</Text>
            {total > 0 && <Text color="warning"> {total}</Text>}
            {counts?.conflicted ? <Text color="error"> !</Text> : null}
          </Button>
          {current.repo && <Text dimColor size="caption" wrap="truncate-end">{current.repo.name}</Text>}
        </Box>
      )
    }

    return paneView(ctx, $)
  })
}

