import type { EngineInterface } from 'claude-code'
import type { Ctx, El } from './ctx.ts'
import { shortOid, t } from './ctx.ts'
import { Empty, Figure, Icon, Panel, RowSurface, Section } from './kit.tsx'
import { INK } from './icons.ts'
import { copyText, openDialog, selectDetailPath, selectStash } from '../actions.ts'
import type { WorktreeInfo } from '../../src/git/types.ts'

function stashActions(ctx: Ctx, $: EngineInterface, oid: string, selector: string): El {
  const { Box, Button, Text } = ctx.el
  return (
    <Panel el={ctx.el} key={`sa-${oid}`}>
      <Box flexDirection="row" columnGap="sm" alignItems="center" flexWrap="wrap">
        <Button key="st-apply" label={t(ctx, 'stApply')} variant="primary" onPress={() => openDialog($, { kind: 'stashApply', oid, pop: false })} />
        <Button key="st-pop" label={t(ctx, 'stPop')} onPress={() => openDialog($, { kind: 'stashApply', oid, pop: true })} />
        <Button key="st-branch" label={t(ctx, 'stNewBranch')} onPress={() => openDialog($, { kind: 'newBranch', startPoint: oid, switchTo: true })} />
        <Box flexGrow={1} />
        <Button key="st-drop" label={t(ctx, 'stDrop')} onPress={() => openDialog($, { kind: 'stashDrop', selector, oid })} />
      </Box>
      <Box flexDirection="row" columnGap="xs" alignItems="center">
        {Icon(ctx.el, 'commit', INK.muted, 12)}
        <Text color="subtle" size="caption" mono>{shortOid(oid)}</Text>
      </Box>
    </Panel>
  )
}

export function stashView(ctx: Ctx, $: EngineInterface): El {
  const { Box, Text, Button, Code } = ctx.el
  const stash = ctx.snapshot.stash
  const selected = ctx.ui.selection.stashOid
  const entry = stash.find(item => item.oid === selected) ?? null
  const detail = ctx.detail
  const create = <Button key="st-new" label={t(ctx, 'stashChanges')} variant="primary" onPress={() => openDialog($, { kind: 'stashPush', includeUntracked: false })} />

  if (stash.length === 0) {
    return <Empty el={ctx.el} key="st-empty" icon="stash" title={t(ctx, 'noStashedWork')} action={create} />
  }

  return (
    <Box flexDirection="column" rowGap="sm">
      <Box flexDirection="row" columnGap="sm" alignItems="center" flexWrap="wrap">
        {create}
        <Box flexGrow={1} />
        <Figure el={ctx.el} key="st-count" icon="stash" text={t(ctx, stash.length === 1 ? 'entryCount' : 'entriesCount', { n: stash.length })} />
      </Box>

      <Box flexDirection="column">
        {stash.map(item => {
          const active = selected === item.oid
          return (
            <Box flexDirection="column" key={item.oid} rowGap="xs">
              <RowSurface el={ctx.el} key={`sr-${item.oid}`} isSelected={active}>
                <Text color={active ? 'text' : 'subtle'} mono size="caption" weight="medium">{item.selector}</Text>
                <Button key={`st-${item.oid}`} plain onPress={() => selectStash($, item.oid)}>
                  <Text size="caption" color={active ? 'text' : undefined} wrap="truncate-end">{item.message}</Text>
                </Button>
              </RowSurface>
              {active && stashActions(ctx, $, item.oid, item.selector)}
            </Box>
          )
        })}
      </Box>

      {entry && detail.commit && (
        <Panel el={ctx.el} key="stash-detail">
          <Section el={ctx.el} key="sd-files-h" title={`${entry.selector} · ${t(ctx, 'files')}`} icon="file" count={detail.commit.files.length} />
          <Box flexDirection="column">
            {detail.commit.files.slice(0, 80).map(file => {
              const active = ctx.ui.selection.detailPath === file.path
              return (
                <RowSurface el={ctx.el} key={`sdr-${file.path}`} isSelected={active}>
                  <Button key={`st-file-${file.path}`} plain onPress={() => selectDetailPath($, file.path)}>
                    <Text size="caption" color={active ? 'text' : undefined} wrap="truncate-middle">{file.path}</Text>
                  </Button>
                  <Box flexGrow={1} />
                  <Text color="subtle" size="caption" tabular>{file.isBinary ? 'binary' : `+${file.additions} −${file.deletions}`}</Text>
                </RowSurface>
              )
            })}
            {detail.commit.files.length > 80 && <Text color="subtle" size="caption">{t(ctx, 'moreCount', { n: detail.commit.files.length - 80 })}</Text>}
          </Box>
          {detail.diff && (
            detail.diff.isBinary
              ? <Figure el={ctx.el} key="sd-bin" icon="file" text={t(ctx, 'binaryFile')} tone={INK.changed} />
              : detail.diff.patch.length > 0
                ? <Code source={detail.diff.patch} format="diff" path={detail.diff.path} wrap="wrap" />
                : null
          )}
        </Panel>
      )}
    </Box>
  )
}

/** Badges that change what removing this worktree would mean. */
function worktreeBadges(ctx: Ctx, worktree: WorktreeInfo): El[] {
  const { Text } = ctx.el
  const out: El[] = []
  if (worktree.isCurrent) out.push(<Text key="w-here" color="subtle" size="caption" weight="medium">{t(ctx, 'thisSession')}</Text>)
  if (worktree.isLocked) out.push(<Text key="w-lock" color="warning" size="caption">{t(ctx, 'locked')}{worktree.lockReason ? `: ${worktree.lockReason}` : ''}</Text>)
  if (worktree.isPrunable) out.push(<Text key="w-prune" color="warning" size="caption">{t(ctx, 'prunable')}</Text>)
  if (worktree.isBare) out.push(<Text key="w-bare" color="subtle" size="caption">{t(ctx, 'badgeBare')}</Text>)
  return out
}

function worktreeRow(ctx: Ctx, $: EngineInterface, worktree: WorktreeInfo): El {
  const { Box, Text, Button } = ctx.el
  const removable = !worktree.isCurrent && !worktree.isBare
  return (
    <Box flexDirection="column" key={worktree.path} rowGap="xs">
      <RowSurface el={ctx.el} key={`wr-${worktree.path}`} isSelected={worktree.isCurrent}>
        {Icon(ctx.el, worktree.isCurrent ? 'circle-check' : 'worktree', worktree.isCurrent ? INK.accent : INK.muted, 13)}
        <Text size="caption" mono weight={worktree.isCurrent ? 'semibold' : 'regular'} wrap="truncate-middle">{worktree.path}</Text>
        <Box flexGrow={1} />
        <Box flexDirection="row" columnGap="sm" alignItems="center">{worktreeBadges(ctx, worktree)}</Box>
      </RowSurface>
      <Box flexDirection="row" columnGap="sm" alignItems="center" flexWrap="wrap" paddingX="sm">
        {Icon(ctx.el, worktree.isDetached ? 'commit' : 'branch', INK.muted, 12)}
        <Text color={worktree.isDetached ? 'warning' : 'subtle'} size="caption" mono wrap="truncate-end">
          {worktree.branch ?? (worktree.isDetached ? `detached ${shortOid(worktree.head ?? '')}` : '—')}
        </Text>
        {removable && <Box flexGrow={1} />}
        {removable && (
          <Box flexDirection="row" columnGap="sm" alignItems="center">
            <Button key={`wt-copy-${worktree.path}`} plain onPress={() => copyText($, worktree.path, 'desktop')}>
              <Text color="subtle" size="caption">{t(ctx, 'copyPath')}</Text>
            </Button>
            <Button key={`wt-rm-${worktree.path}`} plain dimColor={worktree.isLocked} onPress={() => openDialog($, { kind: 'removeWorktree', path: worktree.path })}>
              <Text color="subtle" size="caption">{t(ctx, 'wtRemove')}</Text>
            </Button>
          </Box>
        )}
      </Box>
    </Box>
  )
}

export function worktreesView(ctx: Ctx, $: EngineInterface): El {
  const { Box, Text } = ctx.el
  const worktrees = ctx.snapshot.worktrees
  const repo = ctx.snapshot.repo
  const head = ctx.snapshot.status?.head
  const startPoint = head?.kind === 'branch' ? head.branch : head?.kind === 'detached' ? head.oid : 'HEAD'
  const { Button } = ctx.el

  return (
    <Box flexDirection="column" rowGap="sm">
      <Box flexDirection="row" columnGap="sm" alignItems="center" flexWrap="wrap">
        <Button key="wt-new" label={t(ctx, 'addWorktree')} variant="primary" onPress={() => openDialog($, { kind: 'newWorktree', startPoint })} />
        <Box flexGrow={1} />
        <Figure el={ctx.el} key="wt-count" icon="worktree" text={t(ctx, worktrees.length === 1 ? 'worktreeCount' : 'worktreesCount', { n: worktrees.length })} />
      </Box>

      {worktrees.length === 0
        ? <Empty el={ctx.el} key="wt-empty" icon="worktree" title={t(ctx, 'noWorktrees')} />
        : <Box flexDirection="column" rowGap="xs">{worktrees.map(worktree => worktreeRow(ctx, $, worktree))}</Box>}

      {repo?.isLinkedWorktree && (
        <Box flexDirection="row" columnGap="xs" alignItems="center">
          {Icon(ctx.el, 'worktree', INK.muted, 12)}
          <Text color="subtle" size="caption" mono wrap="truncate-middle">{t(ctx, 'gitDir', { path: repo.gitDir })}</Text>
        </Box>
      )}
    </Box>
  )
}