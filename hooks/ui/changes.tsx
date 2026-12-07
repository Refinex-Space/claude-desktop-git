import type { EngineInterface } from 'claude-code'
import type { Ctx, El } from './ctx.ts'
import { isWide, statusColor } from './ctx.ts'
import { Empty, Figure, Icon, Panel, RowSurface, Rule, Section } from './kit.tsx'
import { INK } from './icons.ts'
import {
  commitStaged,
  openDialog,
  openDiff,
  selectPath,
  setCommitMessage,
  setFilter,
  showStage,
  stageAll,
  stageSelected,
  unstageSelected,
} from '../actions.ts'
import type { StatusEntry } from '../../src/git/types.ts'

const MAX_ROWS = 200

function sideOf(entry: StatusEntry, side: 'staged' | 'unstaged'): string {
  if (entry.conflict) return entry.conflict
  const code = side === 'staged' ? entry.staged?.code : entry.unstaged?.code
  return code ?? (entry.isUntracked ? '?' : ' ')
}

/**
 * One change. The status letter is Git's own vocabulary, kept in a fixed
 * column so a column of rows scans as a column; the path keeps both its ends
 * when it has to be cut.
 */
function fileRow(ctx: Ctx, $: EngineInterface, entry: StatusEntry, side: 'staged' | 'unstaged'): El {
  const { Button, Text } = ctx.el
  const selected = ctx.ui.selection.paths.includes(entry.path)
  const code = sideOf(entry, side)
  const key = `${side}:${entry.path}`
  return (
    <RowSurface el={ctx.el} key={`row-${key}`} isSelected={selected}>
      <Text color={entry.conflict ? 'error' : statusColor(code)} mono size="caption" weight="semibold">{code.padEnd(2, ' ')}</Text>
      <Button key={key} plain onPress={() => selectPath($, entry.path, side)}>
        <Text size="caption" color={selected ? 'text' : undefined} wrap="truncate-middle">
          {entry.origPath ? `${entry.origPath} → ${entry.path}` : entry.path}
        </Text>
      </Button>
    </RowSurface>
  )
}

function section(
  ctx: Ctx,
  $: EngineInterface,
  props: { title: string; entries: StatusEntry[]; side: 'staged' | 'unstaged'; icon: 'alert' | 'check' | 'file' | 'plus'; tone?: string; bulk?: 'stage' | 'unstage' },
): El | null {
  const { Box, Text, Button } = ctx.el
  if (props.entries.length === 0) return null
  const shown = props.entries.slice(0, MAX_ROWS)
  const paths = shown.map(entry => entry.path)
  const action = props.bulk
    ? (
        <Button
          key={`bulk-${props.side}-${props.title}`}
          plain
          onPress={() => stageAll($, props.side, paths)}
        >
          <Text color="subtle" size="caption">{props.bulk === 'stage' ? `Stage ${shown.length}` : `Unstage ${shown.length}`}</Text>
        </Button>
      )
    : null
  return (
    <Box flexDirection="column" key={`sec-${props.side}-${props.title}`}>
      <Section el={ctx.el} key={`sech-${props.side}-${props.title}`} title={props.title} icon={props.icon} count={props.entries.length} tone={props.tone} action={action} />
      {shown.map(entry => fileRow(ctx, $, entry, props.side))}
      {props.entries.length > shown.length && (
        <Text color="subtle" size="caption">+{props.entries.length - shown.length} more — narrow the filter</Text>
      )}
    </Box>
  )
}

/** The actions that belong to the one file on screen, beside its name. */
function diffHeader(ctx: Ctx, $: EngineInterface, path: string, entry: StatusEntry | undefined): El {
  const { Box, Text, Button } = ctx.el
  const { ui, detail } = ctx
  const busy = ctx.activity.running !== null
  const canStage = entry !== undefined && (entry.unstaged !== undefined || entry.isUntracked)
  const canUnstage = entry?.staged !== undefined
  return (
    <Box flexDirection="column" rowGap="xs">
      <Box flexDirection="row" alignItems="center" columnGap="sm" flexWrap="wrap">
        {Icon(ctx.el, 'file', INK.muted, 13)}
        <Text size="caption" mono weight="medium" wrap="truncate-middle">{path}</Text>
        <Box flexGrow={1} />
        {canStage && <Button key="act-stage" label="Stage" variant="primary" dimColor={busy} onPress={() => stageSelected($)} />}
        {canUnstage && <Button key="act-unstage" label="Unstage" dimColor={busy} onPress={() => unstageSelected($)} />}
        {canStage && (
          <Button key="discard" label="Discard…" dimColor={busy} onPress={() => openDialog($, { kind: 'discard', paths: [path] })} />
        )}
      </Box>
      {(entry?.staged && entry.unstaged) || entry?.conflict ? (
        <Box flexDirection="row" columnGap="xs" alignItems="center">
          {entry?.staged && entry?.unstaged ? (
            <Box flexDirection="row" columnGap="xs">
              <Button key="side-staged" plain onPress={() => openDiff($, { kind: 'staged', path })}>
                <Text size="caption" color={ui.selection.diffSide === 'staged' ? 'text' : 'subtle'} weight={ui.selection.diffSide === 'staged' ? 'semibold' : 'regular'}>Staged</Text>
              </Button>
              <Button key="side-unstaged" plain onPress={() => openDiff($, { kind: 'unstaged', path })}>
                <Text size="caption" color={ui.selection.diffSide === 'unstaged' ? 'text' : 'subtle'} weight={ui.selection.diffSide === 'unstaged' ? 'semibold' : 'regular'}>Unstaged</Text>
              </Button>
            </Box>
          ) : null}
          {entry?.conflict ? (
            <Box flexDirection="row" columnGap="xs">
              <Button key="stage-work" plain onPress={() => showStage($, path, null)}>
                <Text size="caption" color={detail.stage === null ? 'text' : 'subtle'} weight={detail.stage === null ? 'semibold' : 'regular'}>Working</Text>
              </Button>
              {detail.stages.map(stage => (
                <Button key={`stage-${stage}`} plain onPress={() => showStage($, path, stage)}>
                  <Text size="caption" color={detail.stage === stage ? 'text' : 'subtle'} weight={detail.stage === stage ? 'semibold' : 'regular'}>
                    {stage === 1 ? 'Base' : stage === 2 ? 'Ours' : 'Theirs'}
                  </Text>
                </Button>
              ))}
            </Box>
          ) : null}
        </Box>
      ) : null}
    </Box>
  )
}

function diffPanel(ctx: Ctx, $: EngineInterface): El {
  const { Box, Text, Code } = ctx.el
  const { detail, ui } = ctx
  const path = ui.selection.detailPath ?? ui.selection.paths[0] ?? null

  if (path === null) {
    return <Empty el={ctx.el} key="no-file" icon="file" title="Select a change to see its diff." />
  }
  const entry = ctx.snapshot.status?.entries.find(item => item.path === path)
  return (
    <Box flexDirection="column" rowGap="sm">
      {diffHeader(ctx, $, path, entry)}
      {detail.isLoading ? (
        <Figure el={ctx.el} key="d-load" icon="refresh" text="loading diff" />
      ) : detail.error !== null ? (
        <Text color="error" size="caption" wrap="wrap">{detail.error}</Text>
      ) : detail.stage !== null ? (
        detail.stageText === null
          ? <Text color="subtle" size="caption">That stage does not exist for this path.</Text>
          : <Code source={detail.stageText.slice(0, 60_000)} path={path} wrap="truncate-end" />
      ) : detail.diff === null ? (
        <Text color="subtle" size="caption">No diff.</Text>
      ) : detail.diff.isBinary ? (
        <Figure el={ctx.el} key="d-bin" icon="file" text="Binary file — no text diff" tone={INK.changed} />
      ) : detail.diff.patch.length === 0 ? (
        <Text color="subtle" size="caption">Mode or rename only.</Text>
      ) : (
        <Box flexDirection="column" rowGap="xs">
          <Box flexDirection="row" columnGap="sm">
            <Text color="success" size="caption" tabular>+{detail.diff.additions}</Text>
            <Text color="error" size="caption" tabular>−{detail.diff.deletions}</Text>
            {detail.diff.isTruncated && <Text color="warning" size="caption">truncated</Text>}
          </Box>
          <Code source={detail.diff.patch} format="diff" path={path} wrap="truncate-end" />
        </Box>
      )}
    </Box>
  )
}

/** One Commit button. The message field submits to it rather than drawing its own. */
function commitBox(ctx: Ctx, $: EngineInterface): El {
  const { Box, Input, Button } = ctx.el
  const staged = ctx.snapshot.status?.counts.staged ?? 0
  const busy = ctx.activity.running !== null
  const message = ctx.draft.commitMessage
  const ready = staged > 0 && message.trim().length > 0 && !busy
  return (
    <Panel el={ctx.el} key="commit-box">
      <Input
        key="commit-message"
        rows={3}
        value={message}
        placeholder={staged > 0 ? `Commit message for ${staged} staged path${staged === 1 ? '' : 's'}` : 'Stage changes, then write a message'}
        onInput={value => void setCommitMessage($, value)}
        onSubmit={() => void commitStaged($, false)}
      />
      <Box flexDirection="row" columnGap="sm" alignItems="center" flexWrap="wrap">
        <Button key="commit" label={staged > 0 ? `Commit ${staged}` : 'Commit'} variant="primary" dimColor={!ready} onPress={() => commitStaged($, false)} />
        <Button key="amend" label="Amend…" dimColor={busy} onPress={() => openDialog($, { kind: 'amend' })} />
        <Button key="stash" label="Stash…" dimColor={busy} onPress={() => openDialog($, { kind: 'stashPush', includeUntracked: false })} />
        <Box flexGrow={1} />
        <Figure
          el={ctx.el}
          key="hooks-state"
          icon={ctx.prefs.repoHooks === 'repo' ? 'check' : 'alert'}
          text={ctx.prefs.repoHooks === 'repo' ? 'hooks on' : 'hooks off'}
          tone={ctx.prefs.repoHooks === 'repo' ? INK.muted : INK.changed}
        />
      </Box>
    </Panel>
  )
}

export function changesView(ctx: Ctx, $: EngineInterface): El {
  const { Box, Input } = ctx.el
  const entries = ctx.snapshot.status?.entries ?? []
  const filter = ctx.ui.filters.changes.toLowerCase()
  const matches = (entry: StatusEntry) => filter === '' || entry.path.toLowerCase().includes(filter)

  const conflicted = entries.filter(entry => entry.conflict !== undefined && matches(entry))
  const staged = entries.filter(entry => entry.staged !== undefined && entry.conflict === undefined && matches(entry))
  const unstaged = entries.filter(entry => entry.unstaged !== undefined && entry.conflict === undefined && matches(entry))
  const untracked = entries.filter(entry => entry.isUntracked && matches(entry))

  const filterField = entries.length > 8
    ? (
        <Box flexDirection="row" alignItems="center" columnGap="xs">
          {Icon(ctx.el, 'search', INK.muted, 13)}
          <Box flexGrow={1}>
            <Input
              key="changes-filter"
              value={ctx.ui.filters.changes}
              placeholder="Filter paths"
              onInput={value => void setFilter($, 'changes', value)}
              onSubmit={value => void setFilter($, 'changes', value)}
            />
          </Box>
        </Box>
      )
    : null

  if (entries.length === 0) {
    return (
      <Box flexDirection="column" rowGap="md">
        <Empty el={ctx.el} key="clean" icon="circle-check" title="Working tree clean" />
        {commitBox(ctx, $)}
      </Box>
    )
  }

  const list = (
    <Box flexDirection="column" rowGap="sm" width={isWide(ctx) ? 38 : undefined} flexShrink={isWide(ctx) ? 0 : undefined}>
      {filterField}
      {section(ctx, $, { title: 'Conflicted', entries: conflicted, side: 'unstaged', icon: 'alert', tone: INK.danger })}
      {section(ctx, $, { title: 'Staged', entries: staged, side: 'staged', icon: 'check', tone: INK.added, bulk: 'unstage' })}
      {section(ctx, $, { title: 'Changes', entries: unstaged, side: 'unstaged', icon: 'file', bulk: 'stage' })}
      {section(ctx, $, { title: 'Untracked', entries: untracked, side: 'unstaged', icon: 'plus', bulk: 'stage' })}
      {filter !== '' && conflicted.length + staged.length + unstaged.length + untracked.length === 0
        ? <Empty el={ctx.el} key="no-match" icon="search" title="No path matches this filter." />
        : null}
    </Box>
  )

  return (
    <Box flexDirection="column" rowGap="md">
      <Box flexDirection={isWide(ctx) ? 'row' : 'column'} columnGap="md" rowGap="md">
        {list}
        <Box flexDirection="column" flexGrow={1}>{diffPanel(ctx, $)}</Box>
      </Box>
      {Rule(ctx.el, 'rule-commit')}
      {commitBox(ctx, $)}
    </Box>
  )
}