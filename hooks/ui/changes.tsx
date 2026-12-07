import type { EngineInterface } from 'claude-code'
import type { Ctx, El } from './ctx.ts'
import { isWide, statusColor, tailPath } from './ctx.ts'
import { clearSelection, commitStaged, openDialog, openDiff, selectPath, setCommitMessage, setFilter, showStage, stageAll, stageSelected, togglePath, unstageSelected } from '../actions.ts'
import type { StatusEntry } from '../../src/git/types.ts'

const MAX_ROWS = 200

function fileRow(ctx: Ctx, $: EngineInterface, entry: StatusEntry, side: 'staged' | 'unstaged'): El {
  const { Box, Button, Text } = ctx.el
  const selected = ctx.ui.selection.paths.includes(entry.path)
  const code = entry.conflict ?? (side === 'staged' ? entry.staged?.code : entry.unstaged?.code) ?? (entry.isUntracked ? '?' : ' ')
  const room = Math.max(12, (isWide(ctx) ? 34 : ctx.columns) - 11)
  const label = entry.origPath ? `${tailPath(entry.origPath, Math.floor(room / 2))} → ${tailPath(entry.path, Math.floor(room / 2))}` : tailPath(entry.path, room)
  const key = `${side}:${entry.path}`
  return (
    <Box flexDirection="row" alignItems="center" key={`row-${key}`}>
      <Button
        key={`pick:${key}`}
        plain
        label={selected ? '☑' : '☐'}
        onPress={() => togglePath($, entry.path, side)}
      />
      <Button
        key={key}
        plain
        onPress={() => selectPath($, entry.path, side, false)}
      >
        <Text color={entry.conflict ? 'error' : statusColor(code)} mono>{code.padEnd(2, ' ')}</Text>
        <Text color={selected ? 'text' : undefined} wrap="truncate-end">{label}</Text>
      </Button>
    </Box>
  )
}

/** Stage / unstage for exactly the ticked paths — never the whole tree. */
function selectionBar(ctx: Ctx, $: EngineInterface): El | null {
  const { Box, Button, Text } = ctx.el
  const picked = ctx.ui.selection.paths
  if (picked.length === 0) return null
  const entries = (ctx.snapshot.status?.entries ?? []).filter(entry => picked.includes(entry.path))
  const canStage = entries.some(entry => entry.unstaged !== undefined || entry.isUntracked)
  const canUnstage = entries.some(entry => entry.staged !== undefined)
  const busy = ctx.activity.running !== null
  return (
    <Box flexDirection="row" columnGap={1} alignItems="center" flexWrap="wrap" key="sel-bar">
      <Text size="caption" color="subtle">{picked.length} selected</Text>
      <Button key="sel-stage" label="Stage" variant="primary" dimColor={busy || !canStage} onPress={() => canStage && stageSelected($)} />
      <Button key="sel-unstage" label="Unstage" dimColor={busy || !canUnstage} onPress={() => canUnstage && unstageSelected($)} />
      <Button key="sel-clear" plain label="Clear" onPress={() => clearSelection($)} />
    </Box>
  )
}

function section(ctx: Ctx, $: EngineInterface, title: string, entries: StatusEntry[], side: 'staged' | 'unstaged', actionLabel: string | null): El | null {
  if (entries.length === 0) return null
  const { Box, Text, Button } = ctx.el
  const shown = entries.slice(0, MAX_ROWS)
  return (
    <Box flexDirection="column" key={`sec-${side}-${title}`}>
      <Box flexDirection="row" alignItems="center" columnGap={1}>
        <Text size="caption" weight="semibold" color="subtle">{title} {entries.length}</Text>
        {actionLabel && (
          <Button
            key={`sec-act-${side}-${title}`}
            plain
            label={actionLabel}
            onPress={() => stageAll($, side)}
          />
        )}
      </Box>
      {shown.map(entry => fileRow(ctx, $, entry, side))}
      {entries.length > shown.length && <Text dimColor size="caption">+{entries.length - shown.length} more — narrow the filter to see them</Text>}
    </Box>
  )
}

function diffPanel(ctx: Ctx, $: EngineInterface): El {
  const { Box, Text, Button, Code } = ctx.el
  const { detail, ui } = ctx
  const path = ui.selection.detailPath ?? ui.selection.paths[0] ?? null

  if (path === null || ui.selection.paths.length > 1) {
    return (
      <Box flexDirection="column" paddingY={1}>
        <Text dimColor size="caption">
          {ui.selection.paths.length > 1 ? `${ui.selection.paths.length} paths selected.` : 'Select a file to see its diff.'}
        </Text>
      </Box>
    )
  }
  if (detail.isLoading) return <Text dimColor size="caption">Loading diff…</Text>
  if (detail.error !== null) return <Text color="error" size="caption" wrap="wrap">{detail.error}</Text>

  const entry = ctx.snapshot.status?.entries.find(item => item.path === path)
  const isConflict = entry?.conflict !== undefined

  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="row" alignItems="center" columnGap={1} flexWrap="wrap">
        <Text mono size="caption" weight="medium" wrap="truncate-middle">{path}</Text>
        {entry?.staged && entry?.unstaged ? (
          <Box flexDirection="row" columnGap={1}>
            <Button key="side-staged" plain label="Staged" variant={ui.selection.diffSide === 'staged' ? 'primary' : 'secondary'} onPress={() => openDiff($, { kind: 'staged', path })} />
            <Button key="side-unstaged" plain label="Unstaged" variant={ui.selection.diffSide === 'unstaged' ? 'primary' : 'secondary'} onPress={() => openDiff($, { kind: 'unstaged', path })} />
          </Box>
        ) : null}
        {isConflict ? (
          <Box flexDirection="row" columnGap={1}>
            <Button key="stage-work" plain label="Working" variant={detail.stage === null ? 'primary' : 'secondary'} onPress={() => showStage($, path, null)} />
            {detail.stages.map(stage => (
              <Button
                key={`stage-${stage}`}
                plain
                label={stage === 1 ? 'Base' : stage === 2 ? 'Ours' : 'Theirs'}
                variant={detail.stage === stage ? 'primary' : 'secondary'}
                onPress={() => showStage($, path, stage)}
              />
            ))}
          </Box>
        ) : null}
      </Box>
      {detail.stage !== null ? (
        detail.stageText === null ? (
          <Text dimColor size="caption">That stage does not exist for this path.</Text>
        ) : (
          <Code source={detail.stageText.slice(0, 60_000)} path={path} wrap="truncate-end" />
        )
      ) : detail.diff === null ? (
        <Text dimColor size="caption">No diff.</Text>
      ) : detail.diff.isBinary ? (
        <Text color="warning" size="caption">Binary file — no text diff.</Text>
      ) : detail.diff.patch.length === 0 ? (
        <Text dimColor size="caption">No textual change (mode or rename only).</Text>
      ) : (
        <Box flexDirection="column" gap={1}>
          <Text dimColor size="caption">+{detail.diff.additions} −{detail.diff.deletions}{detail.diff.isTruncated ? ' · truncated' : ''}</Text>
          <Code source={detail.diff.patch} format="diff" path={path} wrap="truncate-end" />
          {detail.diff.isTruncated ? <Text color="warning" size="caption">Diff cut to keep the panel responsive. Open the file in your editor for the rest.</Text> : null}
        </Box>
      )}
    </Box>
  )
}

function commitBox(ctx: Ctx, $: EngineInterface): El {
  const { Box, Input, Button, Text } = ctx.el
  const staged = ctx.snapshot.status?.counts.staged ?? 0
  const busy = ctx.activity.running !== null
  return (
    <Box flexDirection="column" gap={1} borderStyle="round" borderColor="promptBorder" paddingX={1}>
      <Input
        key="commit-message"
        rows={3}
        value={ctx.draft.commitMessage}
        placeholder={staged > 0 ? `Commit message for ${staged} staged path(s)` : 'Stage changes, then write a message'}
        submitLabel="Commit"
        onInput={value => void setCommitMessage($, value)}
        onSubmit={() => void commitStaged($, false)}
      />
      <Box flexDirection="row" columnGap={1} alignItems="center" flexWrap="wrap">
        <Button
          key="commit"
          label="Commit"
          variant="primary"
          dimColor={staged === 0 || busy}
          onPress={() => commitStaged($, false)}
        />
        <Button key="amend" label="Amend…" dimColor={busy} onPress={() => openDialog($, { kind: 'amend' })} />
        <Button key="stash" label="Stash…" dimColor={busy} onPress={() => openDialog($, { kind: 'stashPush', includeUntracked: false })} />
        {ctx.snapshot.status?.counts.unstaged ? (
          <Button
            key="discard"
            label="Discard…"
            dimColor={busy || ctx.ui.selection.paths.length === 0}
            onPress={() => openDialog($, { kind: 'discard', paths: ctx.ui.selection.paths })}
          />
        ) : null}
      </Box>
      <Text dimColor size="caption">
        Commits the index as shown. Repository hooks: {ctx.prefs.repoHooks === 'repo' ? 'on' : 'off (host policy)'}.
      </Text>
    </Box>
  )
}

export function changesView(ctx: Ctx, $: EngineInterface): El {
  const { Box, Text, Input } = ctx.el
  const entries = ctx.snapshot.status?.entries ?? []
  const filter = ctx.ui.filters.changes.toLowerCase()
  const matches = (entry: StatusEntry) => filter === '' || entry.path.toLowerCase().includes(filter)

  const staged = entries.filter(entry => entry.staged !== undefined && matches(entry))
  const conflicted = entries.filter(entry => entry.conflict !== undefined && matches(entry))
  const unstaged = entries.filter(entry => entry.unstaged !== undefined && entry.conflict === undefined && matches(entry))
  const untracked = entries.filter(entry => entry.isUntracked && matches(entry))

  if (entries.length === 0) {
    return (
      <Box flexDirection="column" gap={1} paddingY={1}>
        <Text weight="medium">Working tree clean.</Text>
        <Text dimColor size="caption">Nothing staged, nothing modified.</Text>
        {commitBox(ctx, $)}
      </Box>
    )
  }

  const list = (
    <Box flexDirection="column" gap={1} width={isWide(ctx) ? 36 : undefined} flexShrink={isWide(ctx) ? 0 : undefined}>
      {entries.length > 8 && (
        <Input
          key="changes-filter"
          value={ctx.ui.filters.changes}
          placeholder="Filter paths"
          onInput={value => void setFilter($, 'changes', value)}
          onSubmit={value => void setFilter($, 'changes', value)}
        />
      )}
      {selectionBar(ctx, $)}
      {section(ctx, $, 'Conflicted', conflicted, 'unstaged', null)}
      {section(ctx, $, 'Staged', staged, 'staged', 'Unstage all')}
      {section(ctx, $, 'Changes', unstaged, 'unstaged', 'Stage all')}
      {section(ctx, $, 'Untracked', untracked, 'unstaged', null)}
    </Box>
  )

  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection={isWide(ctx) ? 'row' : 'column'} columnGap={2} rowGap={1}>
        {list}
        <Box flexDirection="column" flexGrow={1}>{diffPanel(ctx, $)}</Box>
      </Box>
      {commitBox(ctx, $)}
    </Box>
  )
}