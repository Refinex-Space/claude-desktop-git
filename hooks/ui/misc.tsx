import type { EngineInterface } from 'claude-code'
import type { Ctx, El } from './ctx.ts'
import { shortOid, t } from './ctx.ts'
import { Action, Empty, Figure, Icon, RowSurface, Rule, Section } from './kit.tsx'
import { INK } from './icons.ts'
import { copyText, openDialog, selectDetailPath, selectStash } from '../actions.ts'
import type { DiffFileStat, WorktreeInfo } from '../../src/git/types.ts'

/** What a stash entry can do, as one quiet toolbar under its row. */
function stashActions(ctx: Ctx, $: EngineInterface, oid: string, selector: string): El {
  const { Box } = ctx.el
  const busy = ctx.activity.running !== null
  return (
    <Box key={`sa-${oid}`} flexDirection="row" columnGap="xs" alignItems="center" flexWrap="wrap" paddingX="md">
      <Action el={ctx.el} key="st-apply" icon="check" label={t(ctx, 'stApply')} isDisabled={busy} onPress={() => void openDialog($, { kind: 'stashApply', oid, pop: false })} />
      <Action el={ctx.el} key="st-pop" icon="arrow-up" label={t(ctx, 'stPop')} isDisabled={busy} onPress={() => void openDialog($, { kind: 'stashApply', oid, pop: true })} />
      <Action el={ctx.el} key="st-branch" icon="branch" label={t(ctx, 'stNewBranch')} onPress={() => void openDialog($, { kind: 'newBranch', startPoint: oid, switchTo: true })} />
      <Action el={ctx.el} key="st-copy" icon="copy" label={shortOid(oid)} onPress={() => void copyText($, oid, 'desktop')} />
      <Box flexGrow={1} />
      <Action el={ctx.el} key="st-drop" icon="trash" label={t(ctx, 'stDrop')} isDisabled={busy} onPress={() => void openDialog($, { kind: 'stashDrop', selector, oid })} />
    </Box>
  )
}

/** A file a stash or commit holds: name, folder dimmed, size in lines. */
function fileStatRow(ctx: Ctx, $: EngineInterface, file: DiffFileStat): El {
  const { Box, Button, Text } = ctx.el
  const active = ctx.ui.selection.detailPath === file.path
  const slash = file.path.lastIndexOf('/')
  return (
    <RowSurface el={ctx.el} key={`sdr-${file.path}`} isSelected={active}>
      <Box flexGrow={1} flexShrink={1}>
        <Button key={`st-file-${file.path}`} label={file.path} plain onPress={() => selectDetailPath($, file.path)}>
          <Text size="caption" color={active ? 'text' : undefined} weight={active ? 'semibold' : 'regular'} wrap="truncate-middle">
            {slash === -1 ? file.path : file.path.slice(slash + 1)}
            {slash === -1 ? null : <Text color="subtle" weight="regular">{`  ${file.path.slice(0, slash)}`}</Text>}
          </Text>
        </Button>
      </Box>
      {file.isBinary
        ? <Text color="subtle" size="caption">binary</Text>
        : (
            <Box flexDirection="row" columnGap="xs" flexShrink={0}>
              <Text color="diffAdded" size="caption" tabular>+{file.additions}</Text>
              <Text color="diffRemoved" size="caption" tabular>−{file.deletions}</Text>
            </Box>
          )}
    </RowSurface>
  )
}

export function stashView(ctx: Ctx, $: EngineInterface): El {
  const { Box, Text, Button, Code } = ctx.el
  const stash = ctx.snapshot.stash
  const selected = ctx.ui.selection.stashOid
  const entry = stash.find(item => item.oid === selected) ?? null
  const detail = ctx.detail
  const dirty = (ctx.snapshot.status?.entries.length ?? 0) > 0
  const create = (
    <Button
      key="st-new"
      label={t(ctx, 'stashChanges')}
      variant={dirty ? 'primary' : 'secondary'}
      dimColor={!dirty}
      onPress={() => openDialog($, { kind: 'stashPush', includeUntracked: false })}
    />
  )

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
                {Icon(ctx.el, 'stash', active ? INK.accent : INK.muted, 13)}
                <Box flexShrink={0}><Text color="subtle" mono size="caption">{item.selector}</Text></Box>
                <Box flexGrow={1} flexShrink={1}>
                  <Button key={`st-${item.oid}`} label={item.message} plain onPress={() => selectStash($, active ? null : item.oid)}>
                    <Text size="caption" color={active ? 'text' : undefined} weight={active ? 'medium' : 'regular'} wrap="truncate-end">{item.message}</Text>
                  </Button>
                </Box>
                {item.branch && (
                  <Box flexDirection="row" alignItems="center" columnGap="xs" flexShrink={0}>
                    {Icon(ctx.el, 'branch', INK.muted, 11)}
                    <Text color="subtle" size="caption" mono>{item.branch}</Text>
                  </Box>
                )}
              </RowSurface>
              {active && stashActions(ctx, $, item.oid, item.selector)}
            </Box>
          )
        })}
      </Box>

      {entry && detail.commit && (
        <Box key="stash-detail" flexDirection="column" rowGap="xs">
          {Rule(ctx.el, 'sd-rule')}
          <Section el={ctx.el} key="sd-files-h" title={`${entry.selector} · ${t(ctx, 'files')}`} icon="file" count={detail.commit.files.length} />
          <Box flexDirection="column">
            {detail.commit.files.slice(0, 80).map(file => fileStatRow(ctx, $, file))}
            {detail.commit.files.length > 80 && <Text color="subtle" size="caption">{t(ctx, 'moreCount', { n: detail.commit.files.length - 80 })}</Text>}
          </Box>
          {detail.diff && (
            detail.diff.isBinary
              ? <Figure el={ctx.el} key="sd-bin" icon="file" text={t(ctx, 'binaryFile')} tone={INK.changed} />
              : detail.diff.patch.length > 0
                ? <Code source={detail.diff.patch} format="diff" path={detail.diff.path} wrap="wrap" />
                : null
          )}
        </Box>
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

/**
 * One worktree: its folder's name first, the full path dimmed beside it, the
 * branch it holds under it, and its two actions at the end of the row.
 */
function worktreeRow(ctx: Ctx, $: EngineInterface, worktree: WorktreeInfo): El {
  const { Box, Text } = ctx.el
  const removable = !worktree.isCurrent && !worktree.isBare
  const trimmed = worktree.path.replace(/[\\/]+$/, '')
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  const name = cut === -1 ? trimmed : trimmed.slice(cut + 1)
  return (
    <Box
      key={`wr-${worktree.path}`}
      flexDirection="column"
      rowGap="xs"
      paddingX="xs"
      paddingY="xs"
      backgroundColor={worktree.isCurrent ? INK.selected : undefined}
      hover={{ backgroundColor: worktree.isCurrent ? INK.selected : INK.hover }}
    >
      <Box flexDirection="row" alignItems="center" columnGap="xs">
        {Icon(ctx.el, worktree.isCurrent ? 'circle-check' : 'folder', worktree.isCurrent ? INK.accent : INK.muted, 13)}
        <Box flexGrow={1} flexShrink={1}>
          <Text size="caption" wrap="truncate-middle">
            <Text weight="semibold">{name}</Text>
            <Text color="subtle" mono>{`  ${worktree.path}`}</Text>
          </Text>
        </Box>
        <Box flexDirection="row" columnGap="sm" alignItems="center" flexShrink={0}>{worktreeBadges(ctx, worktree)}</Box>
        <Action el={ctx.el} key={`wt-copy-${worktree.path}`} icon="copy" label={t(ctx, 'copyPath')} onPress={() => void copyText($, worktree.path, 'desktop')} />
      </Box>
      <Box flexDirection="row" columnGap="xs" alignItems="center" paddingX="md">
        {Icon(ctx.el, worktree.isDetached ? 'commit' : 'branch', INK.muted, 12)}
        <Text color={worktree.isDetached ? 'warning' : 'subtle'} size="caption" mono wrap="truncate-end">
          {worktree.branch ?? (worktree.isDetached ? `detached ${shortOid(worktree.head ?? '')}` : '—')}
        </Text>
        <Box flexGrow={1} />
        {removable && (
          <Action el={ctx.el} key={`wt-rm-${worktree.path}`} icon="trash" label={t(ctx, 'wtRemove')} isDisabled={worktree.isLocked} onPress={() => void openDialog($, { kind: 'removeWorktree', path: worktree.path })} />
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