import type { EngineInterface } from 'claude-code'
import type { Ctx, El } from './ctx.ts'
import { relativeTime } from './ctx.ts'
import { advance, dismissResult, fetchRemote, openDialog, pushCurrent, setTab } from '../actions.ts'
import { refresh } from '../controller.ts'
import { changesView } from './changes.tsx'
import { branchesView } from './branches.tsx'
import { logView } from './log.tsx'
import { stashView, worktreesView } from './misc.tsx'
import { dialogView } from './dialogs.tsx'
import type { GitTab } from '../../types/index.js'

const TABS: { key: GitTab; label: string }[] = [
  { key: 'changes', label: 'Changes' },
  { key: 'branches', label: 'Branches' },
  { key: 'log', label: 'Log' },
  { key: 'stash', label: 'Stash' },
  { key: 'worktrees', label: 'Worktrees' },
]

function headLabel(ctx: Ctx): string {
  const head = ctx.snapshot.status?.head
  if (!head) return '…'
  if (head.kind === 'unborn') return `${head.branch} (no commits)`
  if (head.kind === 'detached') return `detached ${head.oid.slice(0, 8)}`
  return head.branch
}

function header(ctx: Ctx, _$: EngineInterface): El {
  const { Box, Text } = ctx.el
  const { snapshot } = ctx
  const repo = snapshot.repo
  const upstream = snapshot.status?.upstream
  const counts = snapshot.status?.counts
  const now = Date.now()

  return (
    <Box flexDirection="column" gap={0}>
      <Box flexDirection="row" alignItems="center" columnGap={1}>
        <Text weight="semibold" wrap="truncate-end">{repo?.name ?? 'No repository'}</Text>
        {repo?.isLinkedWorktree && <Text color="ide" size="caption">worktree</Text>}
        {repo?.superproject && <Text color="ide" size="caption">submodule</Text>}
        {repo?.isShallow && <Text color="warning" size="caption">shallow</Text>}
        {snapshot.isLoading && <Text dimColor size="caption">refreshing…</Text>}
        {!snapshot.isLoading && snapshot.loadedAt > 0 && (
          <Text dimColor size="caption">{relativeTime(Math.floor(snapshot.loadedAt / 1000), now)}</Text>
        )}
      </Box>
      <Box flexDirection="row" alignItems="center" columnGap={1}>
        <Text color="claude" mono wrap="truncate-end">{headLabel(ctx)}</Text>
        {upstream && (
          <Text dimColor size="caption" wrap="truncate-end">
            → {upstream.short}
            {upstream.isGone ? ' (gone)' : ` ↑${upstream.ahead} ↓${upstream.behind}`}
          </Text>
        )}
        {counts && (counts.staged > 0 || counts.unstaged > 0 || counts.untracked > 0) && (
          <Text size="caption" color="warning">
            {counts.staged > 0 ? `●${counts.staged} ` : ''}
            {counts.unstaged > 0 ? `○${counts.unstaged} ` : ''}
            {counts.untracked > 0 ? `?${counts.untracked}` : ''}
          </Text>
        )}
        {counts?.conflicted ? <Text size="caption" color="error">conflicts {counts.conflicted}</Text> : null}
      </Box>
      {repo && ctx.columns >= 60 && (
        <Text dimColor size="caption" wrap="truncate-middle">{repo.worktreeRoot}</Text>
      )}
    </Box>
  )
}

function operationBar(ctx: Ctx, $: EngineInterface): El | null {
  const operation = ctx.snapshot.operation
  if (!operation) return null
  const { Box, Text, Button } = ctx.el
  return (
    <Box flexDirection="column" borderStyle="round" borderColor="warning" paddingX={1}>
      <Text color="warning" weight="medium">{operation.label}{operation.hasConflicts ? ' — conflicts to resolve' : ''}</Text>
      {operation.headName && <Text dimColor size="caption">on {operation.headName}{operation.onto ? ` onto ${operation.onto.slice(0, 8)}` : ''}</Text>}
      <Box flexDirection="row" columnGap={1}>
        {operation.canContinue && (
          <Button key="op-continue" label="Continue" variant="primary" onPress={() => advance($, 'continue')} />
        )}
        {operation.canSkip && <Button key="op-skip" label="Skip" onPress={() => advance($, 'skip')} />}
        {operation.canAbort && <Button key="op-abort" label="Abort" onPress={() => advance($, 'abort')} />}
      </Box>
    </Box>
  )
}

function toolbar(ctx: Ctx, $: EngineInterface): El {
  const { Box, Button, Text } = ctx.el
  const { snapshot, activity } = ctx
  const remote = snapshot.status?.upstream?.short.split('/')[0] ?? snapshot.refs?.remoteConfigs[0]?.name ?? null
  const busy = activity.running !== null
  const head = snapshot.status?.head
  const canSync = head !== undefined && head.kind === 'branch'

  return (
    <Box flexDirection="row" columnGap={1} alignItems="center" flexWrap="wrap">
      <Button key="tb-refresh" label="Refresh" hotkey="r" onPress={() => refresh($, { isFull: true })} />
      <Button key="tb-fetch" label="Fetch" dimColor={remote === null || busy} onPress={() => remote && fetchRemote($, remote)} />
      <Button
        key="tb-pull"
        label="Pull"
        dimColor={!canSync || busy}
        onPress={() => {
          if (!canSync || head.kind !== 'branch') return
          const upstream = snapshot.status?.upstream
          const target = upstream ? upstream.short : `${remote ?? 'origin'}/${head.branch}`
          const slash = target.indexOf('/')
          void openDialog($, {
            kind: 'pull',
            remote: slash === -1 ? (remote ?? 'origin') : target.slice(0, slash),
            branch: slash === -1 ? head.branch : target.slice(slash + 1),
          })
        }}
      />
      <Button key="tb-push" label="Push" dimColor={!canSync || busy} onPress={() => canSync && pushCurrent($)} />
      <Button key="tb-settings" plain label="⚙" onPress={() => openDialog($, { kind: 'settings' })} />
      {busy && <Text color="warning" size="caption">{activity.running}…</Text>}
      {activity.isSessionBusy && !busy && <Text color="warning" size="caption">Claude is working</Text>}
    </Box>
  )
}

function tabs(ctx: Ctx, $: EngineInterface): El {
  const { Box, Button } = ctx.el
  const counts = ctx.snapshot.status?.counts
  const label = (key: GitTab, base: string): string => {
    if (key === 'changes') {
      const total = (counts?.staged ?? 0) + (counts?.unstaged ?? 0) + (counts?.untracked ?? 0)
      return total > 0 ? `${base} ${total}` : base
    }
    if (key === 'stash') return ctx.snapshot.stash.length > 0 ? `${base} ${ctx.snapshot.stash.length}` : base
    if (key === 'worktrees') return ctx.snapshot.worktrees.length > 1 ? `${base} ${ctx.snapshot.worktrees.length}` : base
    return base
  }
  return (
    <Box flexDirection="row" columnGap={1} flexWrap="wrap">
      {TABS.map(tab => (
        <Button
          key={`tab-${tab.key}`}
          plain
          label={label(tab.key, tab.label)}
          variant={ctx.ui.tab === tab.key ? 'primary' : 'secondary'}
          onPress={() => setTab($, tab.key)}
        />
      ))}
    </Box>
  )
}

function resultBar(ctx: Ctx, $: EngineInterface): El | null {
  const result = ctx.activity.result
  if (!result) return null
  const { Box, Text, Button } = ctx.el
  const lines = result.detail.split('\n').filter(line => line.trim().length > 0)
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={result.ok ? 'success' : 'error'} paddingX={1}>
      <Box flexDirection="row" alignItems="center" columnGap={1}>
        <Text color={result.ok ? 'success' : 'error'} weight="medium" wrap="truncate-end">
          {result.ok ? '✓' : '✕'} {result.label}
        </Text>
        <Button key="result-dismiss" plain label="Dismiss" onPress={() => dismissResult($)} />
      </Box>
      {lines.slice(0, 6).map(line => (
        <Text dimColor size="caption" mono wrap="truncate-end">{line}</Text>
      ))}
      {lines.length > 6 && <Text dimColor size="caption">+{lines.length - 6} more line(s)</Text>}
    </Box>
  )
}

function body(ctx: Ctx, $: EngineInterface): El {
  const { Box, Text } = ctx.el
  if (ctx.snapshot.isOutsideRepo || ctx.snapshot.repo === null) {
    return (
      <Box flexDirection="column" paddingY={1} gap={1}>
        <Text weight="medium">This folder is not a Git repository.</Text>
        <Text dimColor size="caption">Open a session in a repository, or run git init in your terminal, then press Refresh.</Text>
      </Box>
    )
  }
  if (ctx.snapshot.error !== null) {
    return (
      <Box flexDirection="column" paddingY={1} gap={1}>
        <Text color="error">Could not read the repository.</Text>
        <Text mono size="caption" wrap="wrap">{ctx.snapshot.error}</Text>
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

export function paneView(ctx: Ctx, $: EngineInterface): El {
  const { Box } = ctx.el
  const dialog = ctx.ui.dialog === null ? null : dialogView(ctx, $)
  return (
    <Box flexDirection="column" width={ctx.columns} gap={1} paddingX={1}>
      {header(ctx, $)}
      {toolbar(ctx, $)}
      {tabs(ctx, $)}
      {operationBar(ctx, $)}
      {dialog}
      {dialog === null ? body(ctx, $) : null}
      {resultBar(ctx, $)}
    </Box>
  )
}