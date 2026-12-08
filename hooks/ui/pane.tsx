import type { EngineInterface } from 'claude-code'
import type { Ctx, El } from './ctx.ts'
import { relativeTime, t } from './ctx.ts'
import { Action, Empty, Figure, Icon, Rule } from './kit.tsx'
import { INK, RULE_WIDTH, hairline } from './icons.ts'
import type { IconName } from './icons.ts'
import type { MessageKey } from './strings.ts'
import { advance, dismissResult, fetchRemote, openDialog, pushCurrent, refreshAll, setTab } from '../actions.ts'
import { changesView } from './changes.tsx'
import { branchesView } from './branches.tsx'
import { logView } from './log.tsx'
import { stashView, worktreesView } from './misc.tsx'
import { dialogView } from './dialogs.tsx'
import type { GitTab } from '../../types/index.js'

const TABS: { key: GitTab; label: MessageKey; icon: IconName }[] = [
  { key: 'changes', label: 'tabChanges', icon: 'file' },
  { key: 'branches', label: 'tabBranches', icon: 'branch' },
  { key: 'log', label: 'tabHistory', icon: 'commit' },
  { key: 'stash', label: 'tabStash', icon: 'stash' },
  { key: 'worktrees', label: 'tabWorktrees', icon: 'worktree' },
]

function headLabel(ctx: Ctx): string {
  const head = ctx.snapshot.status?.head
  if (!head) return '…'
  if (head.kind === 'unborn') return head.branch
  if (head.kind === 'detached') return head.oid.slice(0, 8)
  return head.branch
}

/** Badges that change what an operation means, shown only when they apply. */
function repoBadges(ctx: Ctx): El[] {
  const { Text } = ctx.el
  const repo = ctx.snapshot.repo
  if (!repo) return []
  const out: El[] = []
  if (repo.isLinkedWorktree) out.push(<Text key="b-wt" color="subtle" size="caption">{t(ctx, 'badgeWorktree')}</Text>)
  if (repo.superproject) out.push(<Text key="b-sub" color="subtle" size="caption">{t(ctx, 'badgeSubmodule')}</Text>)
  if (repo.isShallow) out.push(<Text key="b-sh" color="warning" size="caption">{t(ctx, 'badgeShallow')}</Text>)
  if (repo.isBare) out.push(<Text key="b-bare" color="subtle" size="caption">{t(ctx, 'badgeBare')}</Text>)
  return out
}

/**
 * Identity on the left, the actions that belong to it on the right.
 *
 * Two rows instead of five: the repository and its session actions, then the
 * branch with its sync state and the sync actions that state describes.
 */
function header(ctx: Ctx, $: EngineInterface): El {
  const { Box, Text, Button } = ctx.el
  const { snapshot, activity } = ctx
  const repo = snapshot.repo
  const head = snapshot.status?.head
  const upstream = snapshot.status?.upstream
  const counts = snapshot.status?.counts
  const remote = upstream?.short.split('/')[0] ?? snapshot.refs?.remoteConfigs[0]?.name ?? null
  const busy = activity.running !== null
  const canSync = head !== undefined && head.kind === 'branch'
  const detached = head?.kind === 'detached'

  return (
    <Box flexDirection="column" rowGap="xs">
      <Box flexDirection="row" alignItems="center" columnGap="sm" flexWrap="wrap">
        <Text weight="semibold" wrap="truncate-end">{repo?.name ?? t(ctx, 'noRepository')}</Text>
        {repoBadges(ctx)}
        <Box flexGrow={1} />
        {snapshot.isLoading
          ? <Figure el={ctx.el} key="h-load" icon="refresh" text={t(ctx, 'refreshing')} />
          : snapshot.loadedAt > 0
            ? <Figure el={ctx.el} key="h-time" icon="clock" text={relativeTime(Math.floor(snapshot.loadedAt / 1000), Date.now())} />
            : null}
        <Action el={ctx.el} key="tb-refresh" icon="refresh" label={t(ctx, 'refresh')} hotkey="r" onPress={() => void refreshAll($)} />
        <Action el={ctx.el} key="tb-settings" icon="settings" label={t(ctx, 'settings')} onPress={() => void openDialog($, { kind: 'settings' })} />
      </Box>

      {repo && (
        <Box flexDirection="row" alignItems="center" columnGap="sm" flexWrap="wrap">
          <Box key="head-slot" flexDirection="row" alignItems="center" columnGap="xs" paddingX="xs" hover={{ backgroundColor: INK.hover }}>
            {Icon(ctx.el, detached ? 'commit' : 'branch', detached ? INK.changed : INK.accent, 14)}
            <Button key="head-branch" plain onPress={() => void setTab($, 'branches')}>
              <Text color={detached ? 'warning' : 'text'} mono weight="semibold" wrap="truncate-end">{headLabel(ctx)}</Text>
            </Button>
            {head?.kind === 'unborn' && <Text color="subtle" size="caption">{t(ctx, 'noCommits')}</Text>}
            {detached && <Text color="subtle" size="caption">{t(ctx, 'detached')}</Text>}
          </Box>
          {upstream && (
            <Box flexDirection="row" alignItems="center" columnGap="xs">
              <Text color="subtle" size="caption" wrap="truncate-end">{upstream.short}</Text>
              {upstream.isGone
                ? <Text color="warning" size="caption">{t(ctx, 'gone')}</Text>
                : (
                    <Box flexDirection="row" alignItems="center" columnGap="xs">
                      {upstream.ahead > 0 && <Figure el={ctx.el} key="h-ahead" icon="arrow-up" text={String(upstream.ahead)} tone={INK.added} />}
                      {upstream.behind > 0 && <Figure el={ctx.el} key="h-behind" icon="arrow-down" text={String(upstream.behind)} tone={INK.renamed} />}
                    </Box>
                  )}
            </Box>
          )}
          {counts?.conflicted ? <Figure el={ctx.el} key="h-conf" icon="alert" text={t(ctx, 'conflictedCount', { n: counts.conflicted })} tone={INK.danger} /> : null}
          <Box flexGrow={1} />
          <Box flexDirection="row" alignItems="center" columnGap="xs">
            <Action el={ctx.el} key="tb-fetch" icon="cloud" label={t(ctx, 'fetch')} isDisabled={remote === null || busy} onPress={() => { if (remote) void fetchRemote($, remote) }} />
            <Action
              el={ctx.el}
              key="tb-pull"
              icon="arrow-down"
              label={t(ctx, 'pull')}
              isDisabled={!canSync || busy}
              onPress={() => {
                if (!canSync || head.kind !== 'branch') return
                const target = upstream ? upstream.short : `${remote ?? 'origin'}/${head.branch}`
                const slash = target.indexOf('/')
                void openDialog($, {
                  kind: 'pull',
                  remote: slash === -1 ? (remote ?? 'origin') : target.slice(0, slash),
                  branch: slash === -1 ? head.branch : target.slice(slash + 1),
                })
              }}
            />
            <Action el={ctx.el} key="tb-push" icon="arrow-up" label={t(ctx, 'push')} isDisabled={!canSync || busy} onPress={() => { if (canSync) void pushCurrent($) }} />
          </Box>
        </Box>
      )}
    </Box>
  )
}

/** The tab strip: an icon, a label, and a wash plus an accent bar for the one in front. */
function tabs(ctx: Ctx, $: EngineInterface): El {
  const { Box, Text, Button, Svg } = ctx.el
  const counts = ctx.snapshot.status?.counts
  const countOf = (key: GitTab): number => {
    if (key === 'changes') return (counts?.staged ?? 0) + (counts?.unstaged ?? 0) + (counts?.untracked ?? 0)
    if (key === 'stash') return ctx.snapshot.stash.length
    // One worktree is the normal case; a count only says something from two.
    if (key === 'worktrees') return ctx.snapshot.worktrees.length > 1 ? ctx.snapshot.worktrees.length : 0
    return 0
  }
  return (
    <Box flexDirection="row" columnGap="xs" flexWrap="wrap">
      {TABS.map(tab => {
        const active = ctx.ui.tab === tab.key
        const count = countOf(tab.key)
        return (
          <Box
            key={`tabslot-${tab.key}`}
            position="relative"
            flexDirection="row"
            alignItems="center"
            columnGap="xs"
            paddingX="sm"
            paddingY="xs"
            backgroundColor={active ? INK.selected : undefined}
            hover={{ backgroundColor: active ? INK.selected : INK.hover }}
          >
            {Icon(ctx.el, tab.icon, active ? INK.accent : INK.muted, 13)}
            <Button key={`tab-${tab.key}`} plain onPress={() => setTab($, tab.key)}>
              <Text size="caption" weight={active ? 'semibold' : 'regular'} color={active ? 'text' : 'subtle'}>{t(ctx, tab.label)}</Text>
              {count > 0 && <Text size="caption" color={active ? 'text' : 'subtle'} tabular> {count}</Text>}
            </Button>
            {active && (
              <Box position="absolute" left={0} right={0} bottom={0} overflow="hidden">
                <Svg source={hairline(INK.accent, 2)} alt="selected tab" width={RULE_WIDTH} height={2} />
              </Box>
            )}
          </Box>
        )
      })}
    </Box>
  )
}

function operationBar(ctx: Ctx, $: EngineInterface): El | null {
  const operation = ctx.snapshot.operation
  if (!operation) return null
  const { Box, Text, Button } = ctx.el
  const byKind: Record<string, MessageKey> = {
    'rebase-merge': 'opRebase',
    'rebase-apply': 'opRebaseApply',
    merge: 'opMerge',
    'cherry-pick': 'opCherryPick',
    revert: 'opRevert',
    bisect: 'opBisect',
  }
  const key = byKind[operation.kind]
  const label = operation.label === 'git am in progress' ? t(ctx, 'opAm') : key ? t(ctx, key) : operation.label
  return (
    <Box flexDirection="column" rowGap="sm" paddingX="sm" paddingY="sm" backgroundColor={INK.field}>
      <Box flexDirection="row" alignItems="center" columnGap="xs">
        {Icon(ctx.el, 'alert', INK.changed, 14)}
        <Text color="warning" weight="semibold" size="caption">{label}</Text>
        {operation.hasConflicts && <Text color="error" size="caption">{t(ctx, 'conflictsToResolve')}</Text>}
      </Box>
      {operation.headName && (
        <Text color="subtle" size="caption" mono wrap="truncate-end">
          {operation.headName}{operation.onto ? ` onto ${operation.onto.slice(0, 8)}` : ''}
        </Text>
      )}
      <Box flexDirection="row" columnGap="sm">
        {operation.canContinue && <Button key="op-continue" label={t(ctx, 'opContinue')} variant="primary" onPress={() => advance($, 'continue')} />}
        {operation.canSkip && <Button key="op-skip" label={t(ctx, 'opSkip')} onPress={() => advance($, 'skip')} />}
        {operation.canAbort && <Button key="op-abort" label={t(ctx, 'opAbort')} onPress={() => advance($, 'abort')} />}
      </Box>
    </Box>
  )
}

function resultBar(ctx: Ctx, $: EngineInterface): El | null {
  const result = ctx.activity.result
  if (!result) return null
  const { Box, Text, Button } = ctx.el
  const lines = result.detail.split('\n').filter(line => line.trim().length > 0)
  const tone = result.ok ? INK.added : INK.danger
  return (
    <Box flexDirection="column" rowGap="xs" paddingX="sm" paddingY="sm" backgroundColor={INK.field}>
      <Box flexDirection="row" alignItems="center" columnGap="xs">
        {Icon(ctx.el, result.ok ? 'circle-check' : 'alert', tone, 14)}
        <Text color={result.ok ? 'success' : 'error'} weight="medium" size="caption" wrap="truncate-end">{result.label}</Text>
        <Box flexGrow={1} />
        <Button key="result-dismiss" plain onPress={() => dismissResult($)}>
          <Text color="subtle" size="caption">{t(ctx, 'dismiss')}</Text>
        </Button>
      </Box>
      {lines.slice(0, 6).map((line, index) => (
        <Text key={`res-${index}`} color="subtle" size="caption" mono wrap="truncate-end">{line}</Text>
      ))}
      {lines.length > 6 && <Text color="subtle" size="caption">{t(ctx, 'moreLines', { n: lines.length - 6 })}</Text>}
    </Box>
  )
}

function busyLine(ctx: Ctx): El | null {
  const { Box, Text } = ctx.el
  const running = ctx.activity.running
  if (running !== null) {
    return (
      <Box flexDirection="row" alignItems="center" columnGap="xs">
        {Icon(ctx.el, 'refresh', INK.changed, 13)}
        <Text color="warning" size="caption">{running}…</Text>
      </Box>
    )
  }
  if (ctx.activity.isSessionBusy) {
    return (
      <Box flexDirection="row" alignItems="center" columnGap="xs">
        {Icon(ctx.el, 'clock', INK.muted, 13)}
        <Text color="subtle" size="caption">{t(ctx, 'claudeWorking')}</Text>
      </Box>
    )
  }
  return null
}

function body(ctx: Ctx, $: EngineInterface): El {
  const { Box, Text } = ctx.el
  if (ctx.snapshot.isOutsideRepo || ctx.snapshot.repo === null) {
    return <Empty el={ctx.el} key="no-repo" icon="branch" title={t(ctx, 'notARepo')} />
  }
  if (ctx.snapshot.error !== null) {
    return (
      <Box flexDirection="column" rowGap="xs" paddingY="sm">
        <Box flexDirection="row" alignItems="center" columnGap="xs">
          {Icon(ctx.el, 'alert', INK.danger, 14)}
          <Text color="error">{t(ctx, 'readFailed')}</Text>
        </Box>
        <Text color="subtle" size="caption" mono wrap="wrap">{ctx.snapshot.error}</Text>
      </Box>
    )
  }
  switch (ctx.ui.tab) {
    case 'changes':
      return changesView(ctx, $)
    case 'branches':
      return branchesView(ctx, $)
    case 'log':
      return logView(ctx, $)
    case 'stash':
      return stashView(ctx, $)
    case 'worktrees':
      return worktreesView(ctx, $)
  }
}

/**
 * The pane.
 *
 * The root is at least as tall as the body's window, and the view grows to fill
 * it, so a view with a footer — the commit box — puts that footer at the bottom
 * of the pane instead of leaving it floating under a short list. Transient
 * notices sit above the view so they never push the footer around.
 */
export function paneView(ctx: Ctx, $: EngineInterface): El {
  const { Box } = ctx.el
  const dialog = ctx.ui.dialog === null ? null : dialogView(ctx, $)
  return (
    <Box
      flexDirection="column"
      width={ctx.columns}
      minHeight={ctx.rows > 0 ? ctx.rows : undefined}
      rowGap="sm"
      paddingX="sm"
      paddingY="sm"
    >
      {header(ctx, $)}
      {Rule(ctx.el, 'rule-head')}
      {ctx.ui.dialog?.kind === 'settings' ? null : tabs(ctx, $)}
      {operationBar(ctx, $)}
      {resultBar(ctx, $)}
      {busyLine(ctx)}
      {dialog}
      {dialog === null && (
        <Box flexDirection="column" flexGrow={1}>
          {body(ctx, $)}
        </Box>
      )}
    </Box>
  )
}