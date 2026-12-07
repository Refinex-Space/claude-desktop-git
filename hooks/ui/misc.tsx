import type { EngineInterface } from 'claude-code'
import type { Ctx, El } from './ctx.ts'
import { shortOid } from './ctx.ts'
import { copyText, openDialog, selectDetailPath, selectStash } from '../actions.ts'

export function stashView(ctx: Ctx, $: EngineInterface): El {
  const { Box, Text, Button, Code } = ctx.el
  const stash = ctx.snapshot.stash
  const selected = ctx.ui.selection.stashOid
  const entry = stash.find(item => item.oid === selected) ?? null
  const detail = ctx.detail

  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="row" columnGap={1} alignItems="center" flexWrap="wrap">
        <Button key="st-new" label="Stash changes…" variant="primary" onPress={() => openDialog($, { kind: 'stashPush', includeUntracked: false })} />
        <Text dimColor size="caption">{stash.length} entr{stash.length === 1 ? 'y' : 'ies'}</Text>
      </Box>
      {stash.length === 0 ? (
        <Text dimColor size="caption">No stash. Stashing keeps uncommitted work aside without committing it.</Text>
      ) : (
        <Box flexDirection="column">
          {stash.map(item => (
            <Box flexDirection="column" key={item.oid}>
              <Button key={`st-${item.oid}`} plain onPress={() => selectStash($, item.oid)}>
                <Text color={selected === item.oid ? 'claude' : 'subtle'}>{selected === item.oid ? '▸ ' : '  '}</Text>
                <Text mono size="caption">{item.selector} </Text>
                <Text wrap="truncate-end">{item.message}</Text>
              </Button>
              {selected === item.oid && (
                <Box flexDirection="row" columnGap={1} flexWrap="wrap" paddingX={2}>
                  <Button key="st-apply" label="Apply" onPress={() => openDialog($, { kind: 'stashApply', oid: item.oid, pop: false })} />
                  <Button key="st-pop" label="Pop…" onPress={() => openDialog($, { kind: 'stashApply', oid: item.oid, pop: true })} />
                  <Button key="st-drop" label="Drop…" onPress={() => openDialog($, { kind: 'stashDrop', selector: item.selector, oid: item.oid })} />
                  <Button key="st-branch" label="New branch here…" onPress={() => openDialog($, { kind: 'newBranch', startPoint: item.oid, switchTo: true })} />
                  <Text dimColor size="caption">{shortOid(item.oid)}</Text>
                </Box>
              )}
            </Box>
          ))}
        </Box>
      )}
      {entry && detail.commit && (
        <Box flexDirection="column" gap={1} borderStyle="round" borderColor="subtle" paddingX={1}>
          <Text size="caption" weight="semibold">{entry.selector} · {detail.commit.files.length} file(s)</Text>
          {detail.commit.files.slice(0, 80).map(file => (
            <Button key={`st-file-${file.path}`} plain onPress={() => selectDetailPath($, file.path)}>
              <Text color={ctx.ui.selection.detailPath === file.path ? 'claude' : 'subtle'}>
                {ctx.ui.selection.detailPath === file.path ? '▸ ' : '  '}
              </Text>
              <Text wrap="truncate-end">{file.path}</Text>
              <Text dimColor size="caption"> {file.isBinary ? 'binary' : `+${file.additions} −${file.deletions}`}</Text>
            </Button>
          ))}
          {detail.diff && !detail.diff.isBinary && detail.diff.patch.length > 0 && (
            <Code source={detail.diff.patch} format="diff" path={detail.diff.path} wrap="truncate-end" />
          )}
        </Box>
      )}
    </Box>
  )
}

export function worktreesView(ctx: Ctx, $: EngineInterface): El {
  const { Box, Text, Button } = ctx.el
  const worktrees = ctx.snapshot.worktrees
  const repo = ctx.snapshot.repo
  const head = ctx.snapshot.status?.head
  const startPoint = head?.kind === 'branch' ? head.branch : head?.kind === 'detached' ? head.oid : 'HEAD'

  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="row" columnGap={1} alignItems="center" flexWrap="wrap">
        <Button key="wt-new" label="Add worktree…" variant="primary" onPress={() => openDialog($, { kind: 'newWorktree', startPoint })} />
        <Text dimColor size="caption">{worktrees.length} working tree(s)</Text>
      </Box>
      <Text dimColor size="caption">
        A worktree is another checkout of this repository. This session stays in its own working tree; the panel never switches it.
      </Text>
      <Box flexDirection="column" gap={1}>
        {worktrees.map(worktree => (
          <Box flexDirection="column" key={worktree.path} borderStyle={worktree.isCurrent ? 'round' : undefined} borderColor="claude" paddingX={worktree.isCurrent ? 1 : 0}>
            <Box flexDirection="row" columnGap={1} alignItems="center" flexWrap="wrap">
              <Text weight={worktree.isCurrent ? 'semibold' : undefined} wrap="truncate-middle">{worktree.path}</Text>
              {worktree.isCurrent && <Text color="claude" size="caption">this session</Text>}
              {worktree.isLocked && <Text color="warning" size="caption">locked{worktree.lockReason ? `: ${worktree.lockReason}` : ''}</Text>}
              {worktree.isPrunable && <Text color="warning" size="caption">prunable</Text>}
              {worktree.isBare && <Text dimColor size="caption">bare</Text>}
            </Box>
            <Text dimColor size="caption" mono>
              {worktree.branch ?? (worktree.isDetached ? `detached ${shortOid(worktree.head ?? '')}` : '—')}
            </Text>
            {!worktree.isCurrent && !worktree.isBare && (
              <Box flexDirection="row" columnGap={1}>
                <Button
                  key={`wt-rm-${worktree.path}`}
                  label="Remove…"
                  dimColor={worktree.isLocked}
                  onPress={() => openDialog($, { kind: 'removeWorktree', path: worktree.path })}
                />
                <Button key={`wt-copy-${worktree.path}`} plain label="Copy path" onPress={() => copyText($, worktree.path, 'desktop')} />
              </Box>
            )}
          </Box>
        ))}
      </Box>
      {repo?.isLinkedWorktree && (
        <Text dimColor size="caption">This session is in a linked worktree; its git dir is {repo.gitDir}.</Text>
      )}
    </Box>
  )
}