import type { EngineInterface } from 'claude-code'
import type { Ctx, El } from './ctx.ts'
import { fieldWidth, isWide, statusColor, t } from './ctx.ts'
import { CheckBox, Action, Empty, Figure, Icon, Panel, RowSurface, Rule, Section } from './kit.tsx'
import { INK } from './icons.ts'
import {
  cancelGenerate,
  clearSelection,
  commitStaged,
  generateCommitMessage,
  openDialog,
  openDiff,
  selectPath,
  setCommitMessage,
  setFilter,
  showStage,
  stageAll,
  stageSelected,
  toggleDiffExpanded,
  togglePath,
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
 * One change, with two separate targets, as in an IDE.
 *
 * The checkbox ticks the path into the set a Stage / Unstage will act on; the
 * name opens that file's diff. Neither disturbs the other, so ticking a few
 * files while reading a fourth is one gesture each.
 */
function fileRow(ctx: Ctx, $: EngineInterface, entry: StatusEntry, side: 'staged' | 'unstaged'): El {
  const { Button, Text } = ctx.el
  const ticked = ctx.ui.selection.paths.includes(entry.path)
  const viewing = ctx.ui.selection.detailPath === entry.path
  const code = sideOf(entry, side)
  const key = `${side}:${entry.path}`
  return (
    <RowSurface el={ctx.el} key={`row-${key}`} isSelected={viewing}>
      <Button key={`pick:${key}`} plain onPress={() => togglePath($, entry.path)}>
        {CheckBox(ctx.el, ticked)}
      </Button>
      <Text color={entry.conflict ? 'error' : statusColor(code)} mono size="caption" weight="semibold">{code.padEnd(2, ' ')}</Text>
      <Button key={key} plain onPress={() => selectPath($, entry.path, side)}>
        <Text size="caption" color={viewing ? 'text' : undefined} weight={viewing ? 'medium' : 'regular'} wrap="truncate-middle">
          {entry.origPath ? `${entry.origPath} → ${entry.path}` : entry.path}
        </Text>
      </Button>
    </RowSurface>
  )
}

/** What the ticked set will do, stated before it is pressed. */
function selectionBar(ctx: Ctx, $: EngineInterface): El | null {
  const count = ctx.ui.selection.paths.length
  if (count === 0) return null
  const { Box, Text, Button } = ctx.el
  const busy = ctx.activity.running !== null
  return (
    <Box flexDirection="row" alignItems="center" columnGap="sm" paddingX="xs" paddingY="xs" backgroundColor={INK.field} flexWrap="wrap">
      {Icon(ctx.el, 'check', INK.accent, 13)}
      <Text size="caption" weight="medium" tabular>{t(ctx, 'selectedCount', { n: count })}</Text>
      <Box flexGrow={1} />
      <Button key="sel-stage" label={t(ctx, 'stageN', { n: count })} variant={busy ? 'secondary' : 'primary'} dimColor={busy} onPress={() => stageSelected($)} />
      <Button key="sel-unstage" label={t(ctx, 'unstageN', { n: count })} dimColor={busy} onPress={() => unstageSelected($)} />
      <Button key="sel-clear" plain onPress={() => clearSelection($)}>
        <Text color="subtle" size="caption">{t(ctx, 'clearSelection')}</Text>
      </Button>
    </Box>
  )
}

function section(
  ctx: Ctx,
  $: EngineInterface,
  props: { id: string; title: string; entries: StatusEntry[]; side: 'staged' | 'unstaged'; icon: 'alert' | 'check' | 'file' | 'plus'; tone?: string; bulk?: 'stage' | 'unstage' },
): El | null {
  const { Box, Text, Button } = ctx.el
  if (props.entries.length === 0) return null
  const shown = props.entries.slice(0, MAX_ROWS)
  const paths = shown.map(entry => entry.path)
  const action = props.bulk
    ? (
        <Button key={`bulk-${props.side}-${props.id}`} plain onPress={() => stageAll($, props.side, paths)}>
          <Text color="subtle" size="caption">
            {props.bulk === 'stage' ? t(ctx, 'stageN', { n: shown.length }) : t(ctx, 'unstageN', { n: shown.length })}
          </Text>
        </Button>
      )
    : null
  return (
    <Box flexDirection="column" key={`sec-${props.side}-${props.id}`}>
      <Section el={ctx.el} key={`sech-${props.side}-${props.id}`} title={props.title} icon={props.icon} count={props.entries.length} tone={props.tone} action={action} />
      {shown.map(entry => fileRow(ctx, $, entry, props.side))}
      {props.entries.length > shown.length && (
        <Box paddingX="xs"><Text color="subtle" size="caption">{t(ctx, 'moreNarrow', { n: props.entries.length - shown.length })}</Text></Box>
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
  const toggle = (key: string, label: string, active: boolean, onPress: () => void) => (
    <Box key={`tg-${key}`} paddingX="xs" backgroundColor={active ? INK.selected : undefined} hover={{ backgroundColor: active ? INK.selected : INK.hover }}>
      <Button key={key} plain onPress={onPress}>
        <Text size="caption" color={active ? 'text' : 'subtle'} weight={active ? 'semibold' : 'regular'}>{label}</Text>
      </Button>
    </Box>
  )
  return (
    <Box flexDirection="column" rowGap="xs">
      <Box flexDirection="row" alignItems="center" columnGap="sm" flexWrap="wrap">
        {Icon(ctx.el, 'file', INK.muted, 13)}
        <Text size="caption" mono weight="medium" wrap="truncate-middle">{path}</Text>
        <Box flexGrow={1} />
        {canStage && <Button key="act-stage" label={t(ctx, 'actStage')} variant={busy ? 'secondary' : 'primary'} dimColor={busy} onPress={() => stageAll($, 'unstaged', [path])} />}
        {canUnstage && <Button key="act-unstage" label={t(ctx, 'actUnstage')} dimColor={busy} onPress={() => stageAll($, 'staged', [path])} />}
        {canStage && (
          <Button key="discard" label={t(ctx, 'actDiscard')} dimColor={busy} onPress={() => openDialog($, { kind: 'discard', paths: [path] })} />
        )}
      </Box>
      {(entry?.staged && entry.unstaged) || entry?.conflict ? (
        <Box flexDirection="row" columnGap="xs" alignItems="center" flexWrap="wrap">
          {entry?.staged && entry?.unstaged
            ? toggle('side-staged', t(ctx, 'sideStaged'), ui.selection.diffSide === 'staged', () => void openDiff($, { kind: 'staged', path }))
            : null}
          {entry?.staged && entry?.unstaged
            ? toggle('side-unstaged', t(ctx, 'sideUnstaged'), ui.selection.diffSide === 'unstaged', () => void openDiff($, { kind: 'unstaged', path }))
            : null}
          {entry?.conflict ? toggle('stage-work', t(ctx, 'stageWorking'), detail.stage === null, () => void showStage($, path, null)) : null}
          {entry?.conflict
            ? detail.stages.map(stage =>
                toggle(
                  `stage-${stage}`,
                  stage === 1 ? t(ctx, 'stageBase') : stage === 2 ? t(ctx, 'stageOurs') : t(ctx, 'stageTheirs'),
                  detail.stage === stage,
                  () => void showStage($, path, stage),
                ),
              )
            : null}
        </Box>
      ) : null}
    </Box>
  )
}

/**
 * The diff, in the host's own renderer.
 *
 * `Code format="diff"` draws the gutters, markers and add/remove colouring
 * itself, and wraps long lines under the gutter — the same drawing the app
 * uses elsewhere. Its Box is height-capped and clips, so a long patch cannot
 * push the commit box out of the window; the whole source still reaches the
 * renderer, so nothing about the colouring is lost to the clip.
 */
function diffPanel(ctx: Ctx, $: EngineInterface, budget: number): El {
  const { Box, Text, Code, Button } = ctx.el
  const { detail, ui } = ctx
  const path = ui.selection.detailPath

  if (path === null) {
    return <Empty el={ctx.el} key="no-file" icon="file" title={t(ctx, 'selectChange')} />
  }
  const entry = ctx.snapshot.status?.entries.find(item => item.path === path)
  const expanded = ui.diffExpanded
  const cap = expanded ? undefined : budget
  const frame = (child: El): El => (
    <Box key="diff-frame" flexDirection="column" height={cap} overflow="hidden">
      {child}
    </Box>
  )

  const body = detail.isLoading ? (
    <Figure el={ctx.el} key="d-load" icon="refresh" text={t(ctx, 'loadingDiff')} />
  ) : detail.error !== null ? (
    <Text color="error" size="caption" wrap="wrap">{detail.error}</Text>
  ) : detail.stage !== null ? (
    detail.stageText === null
      ? <Text color="subtle" size="caption">{t(ctx, 'stageMissing')}</Text>
      : frame(<Code source={detail.stageText.slice(0, 60_000)} path={path} wrap="wrap" />)
  ) : detail.diff === null ? (
    <Text color="subtle" size="caption">{t(ctx, 'noDiff')}</Text>
  ) : detail.diff.isBinary ? (
    <Figure el={ctx.el} key="d-bin" icon="file" text={t(ctx, 'binaryFile')} tone={INK.changed} />
  ) : detail.diff.patch.length === 0 ? (
    <Text color="subtle" size="caption">{t(ctx, 'modeOrRename')}</Text>
  ) : (
    <Box flexDirection="column" rowGap="xs">
      <Box flexDirection="row" columnGap="sm" alignItems="center">
        <Text color="success" size="caption" tabular>+{detail.diff.additions}</Text>
        <Text color="error" size="caption" tabular>−{detail.diff.deletions}</Text>
        {detail.diff.isTruncated && <Text color="warning" size="caption">{t(ctx, 'truncated')}</Text>}
        <Box flexGrow={1} />
        <Button key="diff-expand" plain onPress={() => toggleDiffExpanded($) }>
          <Text color="subtle" size="caption">{expanded ? t(ctx, 'collapseDiff') : t(ctx, 'showFullDiff')}</Text>
        </Button>
      </Box>
      {frame(<Code source={detail.diff.patch} format="diff" path={path} wrap="wrap" />)}
      {!expanded && <Text color="subtle" size="caption">{t(ctx, 'diffClipped')}</Text>}
    </Box>
  )

  return (
    <Box flexDirection="column" rowGap="sm">
      {diffHeader(ctx, $, path, entry)}
      {body}
    </Box>
  )
}

/**
 * The commit box, at the bottom of the pane.
 *
 * One Commit button. It reads as unavailable until there is something staged
 * and a message: `dimColor` alone barely shows on a filled primary button, so
 * the variant changes too.
 *
 * Generate sits beside it and writes only into the message field. Its label
 * carries its scope — the ticked set, or every change when nothing is ticked —
 * so a press is never a surprise about what it read.
 */
function commitBox(ctx: Ctx, $: EngineInterface): El {
  const { Box, Input, Button, Text } = ctx.el
  const staged = ctx.snapshot.status?.counts.staged ?? 0
  const busy = ctx.activity.running !== null
  const message = ctx.draft.commitMessage
  const ready = staged > 0 && message.trim().length > 0 && !busy
  const ticked = ctx.ui.selection.paths.length
  const generating = ctx.activity.generating
  return (
    <Panel el={ctx.el} key="commit-box">
      <Input
        key="commit-message"
        rows={3}
        value={message}
        placeholder={staged > 0 ? t(ctx, 'commitPlaceholder', { n: staged }) : t(ctx, 'commitPlaceholderEmpty')}
        onInput={value => void setCommitMessage($, value)}
        onSubmit={() => void commitStaged($, false)}
      />
      <Box flexDirection="row" columnGap="sm" alignItems="center" flexWrap="wrap">
        <Button
          key="commit"
          label={staged > 0 ? t(ctx, 'commitN', { n: staged }) : t(ctx, 'commit')}
          variant={ready ? 'primary' : 'secondary'}
          dimColor={!ready}
          onPress={() => commitStaged($, false)}
        />
        {generating ? (
          <Box flexDirection="row" alignItems="center" columnGap="xs">
            <Figure el={ctx.el} key="gen-state" icon="refresh" text={t(ctx, 'genWriting')} tone={INK.accent} />
            <Button key="gen-cancel" plain onPress={() => cancelGenerate()}>
              <Text size="caption" color="subtle">{t(ctx, 'cancel')}</Text>
            </Button>
          </Box>
        ) : (
          <Action
            el={ctx.el}
            key="generate"
            icon="sparkle"
            label={ticked > 0 ? t(ctx, 'genN', { n: ticked }) : t(ctx, 'gen')}
            onPress={() => void generateCommitMessage($)}
          />
        )}
        <Button key="amend" label={t(ctx, 'amend')} dimColor={busy} onPress={() => openDialog($, { kind: 'amend' })} />
        <Button key="stash" label={t(ctx, 'stashEllipsis')} dimColor={busy} onPress={() => openDialog($, { kind: 'stashPush', includeUntracked: false })} />
        <Box flexGrow={1} />
        <Figure
          el={ctx.el}
          key="hooks-state"
          icon={ctx.prefs.repoHooks === 'repo' ? 'check' : 'alert'}
          text={ctx.prefs.repoHooks === 'repo' ? t(ctx, 'hooksOn') : t(ctx, 'hooksOff')}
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
  const groups = [conflicted, staged, unstaged, untracked].filter(list => list.length > 0)
  const visible = groups.reduce((sum, list) => sum + Math.min(list.length, MAX_ROWS), 0)

  // What the diff may take: the window, less the pane's own chrome, the commit
  // box, and — stacked — the list above it.
  const listRows = isWide(ctx) ? 0 : visible + groups.length * 2 + 2
  const budget = Math.max(6, ctx.rows - 16 - listRows)

  const filterField = entries.length > 8
    ? (
        <Box flexDirection="row" alignItems="center" columnGap="xs">
          {Icon(ctx.el, 'search', INK.muted, 13)}
          <Box flexGrow={1} flexShrink={1} width={isWide(ctx) ? 34 : fieldWidth(ctx, 6)}>
            <Input
              key="changes-filter"
              value={ctx.ui.filters.changes}
              placeholder={t(ctx, 'filterPaths')}
              onInput={value => void setFilter($, 'changes', value)}
              onSubmit={value => void setFilter($, 'changes', value)}
            />
          </Box>
        </Box>
      )
    : null

  if (entries.length === 0) {
    return (
      <Box flexDirection="column" flexGrow={1} rowGap="md">
        <Box flexDirection="column" flexGrow={1}>
          <Empty el={ctx.el} key="clean" icon="circle-check" title={t(ctx, 'workingTreeClean')} />
        </Box>
        {commitBox(ctx, $)}
      </Box>
    )
  }

  const list = (
    <Box flexDirection="column" rowGap="sm" width={isWide(ctx) ? 38 : undefined} flexShrink={isWide(ctx) ? 0 : undefined}>
      {filterField}
      {selectionBar(ctx, $)}
      {section(ctx, $, { id: 'Conflicted', title: t(ctx, 'secConflicted'), entries: conflicted, side: 'unstaged', icon: 'alert', tone: INK.danger })}
      {section(ctx, $, { id: 'Staged', title: t(ctx, 'secStaged'), entries: staged, side: 'staged', icon: 'check', tone: INK.added, bulk: 'unstage' })}
      {section(ctx, $, { id: 'Changes', title: t(ctx, 'secChanges'), entries: unstaged, side: 'unstaged', icon: 'file', bulk: 'stage' })}
      {section(ctx, $, { id: 'Untracked', title: t(ctx, 'secUntracked'), entries: untracked, side: 'unstaged', icon: 'plus', bulk: 'stage' })}
      {filter !== '' && visible === 0
        ? <Empty el={ctx.el} key="no-match" icon="search" title={t(ctx, 'noPathMatch')} />
        : null}
    </Box>
  )

  return (
    <Box flexDirection="column" flexGrow={1} rowGap="md">
      <Box flexDirection={isWide(ctx) ? 'row' : 'column'} columnGap="md" rowGap="md" flexGrow={1}>
        {list}
        <Box flexDirection="column" flexGrow={1}>{diffPanel(ctx, $, budget)}</Box>
      </Box>
      {Rule(ctx.el, 'rule-commit')}
      {commitBox(ctx, $)}
    </Box>
  )
}