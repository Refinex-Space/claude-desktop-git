import type { EngineInterface } from 'claude-code'
import type { Ctx, El } from './ctx.ts'
import { fieldWidth, isWide, statusColor, t } from './ctx.ts'
import { Action, Chevron, Empty, Figure, Glyph, Icon, Panel, RowSurface, Rule, Tick } from './kit.tsx'
import { INK } from './icons.ts'
import type { IconName } from './icons.ts'
import type { MessageKey } from './strings.ts'
import {
  cancelGenerate,
  clearSelection,
  closeFile,
  commitStaged,
  generateCommitMessage,
  openDialog,
  selectPath,
  setCommitMessage,
  setFilter,
  showSide,
  showStage,
  stageAll,
  stageSelected,
  stepFile,
  toggleGroup,
  toggleMany,
  togglePath,
  unstageSelected,
} from '../actions.ts'
import type { StatusEntry } from '../../src/git/types.ts'

const MAX_ROWS = 200

type Side = 'staged' | 'unstaged'
type SectionId = 'Conflicted' | 'Staged' | 'Changes' | 'Untracked'
type SectionSpec = { id: SectionId; title: MessageKey; entries: StatusEntry[]; side: Side; icon: IconName; tone?: string; bulk?: 'stage' | 'unstage' }

/** The letter a row shows, and its ink: Git's own letters, as an IDE draws them. */
function badgeOf(entry: StatusEntry, side: Side): { letter: string; color: string } {
  if (entry.conflict) return { letter: '!', color: 'error' }
  if (entry.isUntracked) return { letter: 'U', color: 'diffAdded' }
  const code = (side === 'staged' ? entry.staged?.code : entry.unstaged?.code) ?? ' '
  return { letter: code, color: statusColor(code) }
}

/** What the change is, in words, for the file view's heading. */
function kindLabel(ctx: Ctx, entry: StatusEntry | undefined, side: Side): string {
  if (!entry) return ''
  if (entry.conflict) return t(ctx, 'kConflicted')
  if (entry.isUntracked) return t(ctx, 'kUntracked')
  const kind = side === 'staged' ? entry.staged?.kind : entry.unstaged?.kind
  switch (kind) {
    case 'added':
      return t(ctx, 'kAdded')
    case 'deleted':
      return t(ctx, 'kDeleted')
    case 'renamed':
      return t(ctx, 'kRenamed')
    case 'copied':
      return t(ctx, 'kCopied')
    case 'type-changed':
      return t(ctx, 'kTypeChanged')
    default:
      return t(ctx, 'kModified')
  }
}

function splitPath(path: string): { name: string; dir: string } {
  const slash = path.lastIndexOf('/')
  return slash === -1 ? { name: path, dir: '' } : { name: path.slice(slash + 1), dir: path.slice(0, slash) }
}

/** The sections, in the order they are drawn — and the order `[` / `]` walk. */
function sectionsOf(ctx: Ctx): SectionSpec[] {
  const entries = ctx.snapshot.status?.entries ?? []
  const filter = ctx.ui.filters.changes.toLowerCase()
  const matches = (entry: StatusEntry) => filter === '' || entry.path.toLowerCase().includes(filter)
  return [
    { id: 'Conflicted', title: 'secConflicted', side: 'unstaged', icon: 'alert', tone: INK.danger, entries: entries.filter(e => e.conflict !== undefined && matches(e)) },
    { id: 'Staged', title: 'secStaged', side: 'staged', icon: 'check', tone: INK.added, bulk: 'unstage', entries: entries.filter(e => e.staged !== undefined && e.conflict === undefined && matches(e)) },
    { id: 'Changes', title: 'secChanges', side: 'unstaged', icon: 'file', bulk: 'stage', entries: entries.filter(e => e.unstaged !== undefined && e.conflict === undefined && matches(e)) },
    { id: 'Untracked', title: 'secUntracked', side: 'unstaged', icon: 'plus', bulk: 'stage', entries: entries.filter(e => e.isUntracked && matches(e)) },
  ]
}

function orderOf(sections: SectionSpec[]): { path: string; side: Side }[] {
  return sections.flatMap(section => section.entries.slice(0, MAX_ROWS).map(entry => ({ path: entry.path, side: section.side })))
}

/**
 * One change: tick, name, status letter, and the one-press stage or unstage.
 *
 * Three targets, as in an IDE. The checkbox ticks the path into the set the
 * toolbar acts on; the name opens the file; `+` / `−` moves just this file.
 * None disturbs the others.
 */
function fileRow(ctx: Ctx, $: EngineInterface, entry: StatusEntry, side: Side): El {
  const { Box, Button, Text } = ctx.el
  const ticked = ctx.ui.selection.paths.includes(entry.path)
  const viewing = ctx.ui.selection.detailPath === entry.path && ctx.ui.selection.diffSide === side
  const badge = badgeOf(entry, side)
  const key = `${side}:${entry.path}`
  const { name, dir } = splitPath(entry.path)
  const canStage = side === 'unstaged' && entry.conflict === undefined
  const busy = ctx.activity.running !== null
  return (
    <RowSurface el={ctx.el} key={`row-${key}`} isSelected={viewing}>
      <Tick el={ctx.el} key={`pick:${key}`} state={ticked} onPress={() => void togglePath($, entry.path)} />
      <Box flexGrow={1} flexShrink={1}>
        <Button key={key} label={entry.path} plain onPress={() => void selectPath($, entry.path, side)}>
          <Text size="caption" color={viewing ? 'text' : undefined} weight={viewing ? 'semibold' : 'regular'} wrap="truncate-middle">
            {name}
            {entry.origPath ? <Text color="subtle">{` ← ${splitPath(entry.origPath).name}`}</Text> : null}
            {dir ? <Text color="subtle">{`  ${dir}`}</Text> : null}
          </Text>
        </Button>
      </Box>
      <Box flexShrink={0} width={2} alignItems="center">
        <Text color={badge.color} mono size="caption" weight="semibold">{badge.letter}</Text>
      </Box>
      {entry.conflict !== undefined
        ? <Box key={`gl-none-${key}`} width={3} />
        : (
            <Glyph
              el={ctx.el}
              key={`quick:${key}`}
              glyph={canStage ? '+' : '−'}
              label={canStage ? t(ctx, 'actStage') : t(ctx, 'actUnstage')}
              isDisabled={busy}
              onPress={() => void stageAll($, side, [entry.path])}
            />
          )}
    </RowSurface>
  )
}

/**
 * The list's toolbar: one checkbox for everything shown, what is ticked, and
 * what the ticked set can do.
 *
 * Always drawn, so ticking the first file never pushes the list down a row;
 * the actions join it only once there is something for them to act on.
 */
function toolbar(ctx: Ctx, $: EngineInterface, shownPaths: string[], total: number): El {
  const { Box, Text, Button } = ctx.el
  const ticked = ctx.ui.selection.paths
  const count = ticked.length
  const busy = ctx.activity.running !== null
  const shownTicked = shownPaths.filter(path => ticked.includes(path)).length
  const state = shownTicked === 0 ? false : shownTicked === shownPaths.length ? true : 'mixed'
  const entries = ctx.snapshot.status?.entries ?? []
  const canStage = entries.some(entry => ticked.includes(entry.path) && (entry.unstaged !== undefined || entry.isUntracked))
  const canUnstage = entries.some(entry => ticked.includes(entry.path) && entry.staged !== undefined)
  return (
    <Box flexDirection="row" alignItems="center" columnGap="xs" paddingX="xs">
      <Tick el={ctx.el} key="pick-all" state={state} onPress={() => void toggleMany($, shownPaths)} />
      <Text size="caption" color={count > 0 ? 'text' : 'subtle'} weight={count > 0 ? 'medium' : 'regular'} tabular>
        {count > 0 ? t(ctx, 'selectedCount', { n: count }) : t(ctx, 'changesCount', { n: total })}
      </Text>
      <Box flexGrow={1} />
      {count > 0 && (
        <Box flexDirection="row" alignItems="center" columnGap="xs">
          {canStage && <Button key="sel-stage" label={t(ctx, 'stageN', { n: count })} variant={busy ? 'secondary' : 'primary'} dimColor={busy} onPress={() => stageSelected($)} />}
          {canUnstage && <Button key="sel-unstage" label={t(ctx, 'unstageN', { n: count })} dimColor={busy} onPress={() => unstageSelected($)} />}
          <Button key="sel-clear" plain onPress={() => clearSelection($)}>
            <Text color="subtle" size="caption">{t(ctx, 'clearSelection')}</Text>
          </Button>
        </Box>
      )}
    </Box>
  )
}

/** A foldable group: chevron, checkbox for the group, name, count, bulk action. */
function section(ctx: Ctx, $: EngineInterface, spec: SectionSpec): El | null {
  const { Box, Text, Button } = ctx.el
  if (spec.entries.length === 0) return null
  const foldKey = `chg:${spec.id}`
  const open = !ctx.ui.collapsed.includes(foldKey)
  const shown = spec.entries.slice(0, MAX_ROWS)
  const paths = shown.map(entry => entry.path)
  const tickedHere = paths.filter(path => ctx.ui.selection.paths.includes(path)).length
  const state = tickedHere === 0 ? false : tickedHere === paths.length ? true : 'mixed'
  return (
    <Box flexDirection="column" key={`sec-${spec.side}-${spec.id}`}>
      <Box key={`sech-${spec.side}-${spec.id}`} flexDirection="row" alignItems="center" columnGap="xs" paddingX="xs" paddingY="xs">
        <Tick el={ctx.el} key={`pick-sec:${spec.id}`} state={state} onPress={() => void toggleMany($, paths)} />
        {Chevron(ctx.el, foldKey, open)}
        <Button key={`fold:${spec.id}`} plain onPress={() => void toggleGroup($, foldKey)}>
          <Text size="caption" weight="semibold" color="subtle">{t(ctx, spec.title)}</Text>
          <Text size="caption" color="subtle" tabular>{`  ${spec.entries.length}`}</Text>
        </Button>
        <Box flexGrow={1} />
        {spec.bulk && (
          <Box key={`bulkslot-${spec.id}`} paddingX="xs" hover={{ backgroundColor: INK.hover }}>
            <Button key={`bulk-${spec.side}-${spec.id}`} plain onPress={() => stageAll($, spec.side, paths)}>
              <Text color="subtle" size="caption">
                {spec.bulk === 'stage' ? t(ctx, 'stageAllN', { n: shown.length }) : t(ctx, 'unstageAllN', { n: shown.length })}
              </Text>
            </Button>
          </Box>
        )}
      </Box>
      {open && shown.map(entry => fileRow(ctx, $, entry, spec.side))}
      {open && spec.entries.length > shown.length && (
        <Box paddingX="md"><Text color="subtle" size="caption">{t(ctx, 'moreNarrow', { n: spec.entries.length - shown.length })}</Text></Box>
      )}
    </Box>
  )
}

/** A segmented choice inside the file view: staged / unstaged, or a conflict stage. */
function segment(ctx: Ctx, key: string, label: string, active: boolean, onPress: () => void): El {
  const { Box, Button, Text } = ctx.el
  return (
    <Box key={`tg-${key}`} paddingX="sm" paddingY="xs" backgroundColor={active ? INK.selected : undefined} hover={{ backgroundColor: active ? INK.selected : INK.hover }}>
      <Button key={key} plain onPress={onPress}>
        <Text size="caption" color={active ? 'text' : 'subtle'} weight={active ? 'semibold' : 'regular'}>{label}</Text>
      </Button>
    </Box>
  )
}

/**
 * The file view's heading: where you are, how to move, and what this file can do.
 *
 * Row one is navigation — back to the list (narrow panes), the file's name and
 * folder, its place in the list and the previous / next keys. Row two is the
 * change itself — what kind, which side, its size — and the file's actions.
 */
function fileHeader(ctx: Ctx, $: EngineInterface, path: string, entry: StatusEntry | undefined, order: { path: string; side: Side }[]): El {
  const { Box, Text, Button } = ctx.el
  const { ui, detail } = ctx
  const side = ui.selection.diffSide
  const busy = ctx.activity.running !== null
  const canStage = entry !== undefined && entry.conflict === undefined && (entry.unstaged !== undefined || entry.isUntracked)
  const canUnstage = entry?.staged !== undefined
  const canDiscard = entry !== undefined && entry.unstaged !== undefined && entry.conflict === undefined
  const at = order.findIndex(item => item.path === path && item.side === side)
  const { name, dir } = splitPath(path)
  const badge = entry ? badgeOf(entry, side) : null
  const diff = detail.diff
  return (
    <Box flexDirection="column" rowGap="xs">
      <Box flexDirection="row" alignItems="center" columnGap="xs">
        {!isWide(ctx) && (
          <Box key="backslot" flexDirection="row" alignItems="center" paddingX="xs" hover={{ backgroundColor: INK.hover }}>
            {Icon(ctx.el, 'chevron-left', INK.muted, 13)}
            <Button key="file-back" plain onPress={() => void closeFile($)}>
              <Text size="caption" color="subtle">{t(ctx, 'tabChanges')}</Text>
            </Button>
          </Box>
        )}
        {!isWide(ctx) && <Text color="subtle" size="caption">/</Text>}
        <Box flexGrow={1} flexShrink={1} flexDirection="row" alignItems="center" columnGap="xs">
          {badge && <Text color={badge.color} mono size="caption" weight="semibold">{badge.letter}</Text>}
          <Text size="caption" weight="semibold" wrap="truncate-middle">
            {name}
            {dir ? <Text color="subtle" weight="regular">{`  ${dir}`}</Text> : null}
          </Text>
        </Box>
        {order.length > 1 && at !== -1 && <Text color="subtle" size="caption" tabular>{`${at + 1} / ${order.length}`}</Text>}
        {order.length > 1 && (
          <Box flexDirection="row" alignItems="center">
            <Glyph el={ctx.el} key="file-prev" glyph="‹" label={t(ctx, 'prevFile')} hotkey="[" onPress={() => void stepFile($, order, -1)} />
            <Glyph el={ctx.el} key="file-next" glyph="›" label={t(ctx, 'nextFile')} hotkey="]" onPress={() => void stepFile($, order, 1)} />
          </Box>
        )}
        {isWide(ctx) && <Glyph el={ctx.el} key="file-close" glyph="×" label={t(ctx, 'closeCompare')} onPress={() => void closeFile($)} />}
      </Box>

      <Box flexDirection="row" alignItems="center" columnGap="sm" flexWrap="wrap">
        <Text color="subtle" size="caption">{kindLabel(ctx, entry, side)}</Text>
        {entry?.staged && entry.unstaged ? (
          <Box flexDirection="row" backgroundColor={INK.field}>
            {segment(ctx, 'side-unstaged', t(ctx, 'sideUnstaged'), side === 'unstaged', () => void showSide($, path, 'unstaged'))}
            {segment(ctx, 'side-staged', t(ctx, 'sideStaged'), side === 'staged', () => void showSide($, path, 'staged'))}
          </Box>
        ) : !entry?.conflict && entry ? (
          <Text color="subtle" size="caption">{`· ${side === 'staged' ? t(ctx, 'sideStaged') : t(ctx, 'sideUnstaged')}`}</Text>
        ) : null}
        {entry?.conflict ? (
          <Box flexDirection="row" backgroundColor={INK.field}>
            {segment(ctx, 'stage-work', t(ctx, 'stageWorking'), detail.stage === null, () => void showStage($, path, null))}
            {detail.stages.map(stage =>
              segment(
                ctx,
                `stage-${stage}`,
                stage === 1 ? t(ctx, 'stageBase') : stage === 2 ? t(ctx, 'stageOurs') : t(ctx, 'stageTheirs'),
                detail.stage === stage,
                () => void showStage($, path, stage),
              ),
            )}
          </Box>
        ) : null}
        {diff && !diff.isBinary && diff.patch.length > 0 && (
          <Box flexDirection="row" columnGap="xs" alignItems="center">
            <Text color="diffAdded" size="caption" tabular weight="medium">+{diff.additions}</Text>
            <Text color="diffRemoved" size="caption" tabular weight="medium">−{diff.deletions}</Text>
          </Box>
        )}
        <Box flexGrow={1} />
        <Box flexDirection="row" alignItems="center" columnGap="xs">
          {canStage && <Button key="act-stage" label={t(ctx, 'actStage')} variant={busy ? 'secondary' : 'primary'} dimColor={busy} onPress={() => stageAll($, 'unstaged', [path])} />}
          {canUnstage && <Button key="act-unstage" label={t(ctx, 'actUnstage')} dimColor={busy} onPress={() => stageAll($, 'staged', [path])} />}
          {canDiscard && <Button key="discard" label={t(ctx, 'actDiscard')} dimColor={busy} onPress={() => openDialog($, { kind: 'discard', paths: [path] })} />}
        </Box>
      </Box>
    </Box>
  )
}

/**
 * The diff, in the host's own renderer, whole.
 *
 * The file view owns the pane while it is open — the list steps aside in a
 * narrow pane, sits beside it in a wide one — so the patch is drawn at its full
 * length and the pane scrolls it, rather than being clipped to make room for
 * the commit box. `Code format="diff"` draws the gutters and colouring and wraps
 * long lines under the gutter.
 */
function diffBody(ctx: Ctx, path: string): El {
  const { Text, Code } = ctx.el
  const { detail } = ctx
  if (detail.isLoading) return <Figure el={ctx.el} key="d-load" icon="refresh" text={t(ctx, 'loadingDiff')} />
  if (detail.error !== null) return <Text color="error" size="caption" wrap="wrap">{detail.error}</Text>
  if (detail.stage !== null) {
    return detail.stageText === null
      ? <Text color="subtle" size="caption">{t(ctx, 'stageMissing')}</Text>
      : <Code key="diff-code" source={detail.stageText.slice(0, 60_000)} path={path} wrap="wrap" />
  }
  if (detail.diff === null) return <Text color="subtle" size="caption">{t(ctx, 'noDiff')}</Text>
  if (detail.diff.isBinary) return <Figure el={ctx.el} key="d-bin" icon="file" text={t(ctx, 'binaryFile')} tone={INK.changed} />
  if (detail.diff.patch.length === 0) return <Text color="subtle" size="caption">{t(ctx, 'modeOrRename')}</Text>
  return (
    <ctx.el.Box key="diff-frame" flexDirection="column" rowGap="xs">
      <Code key="diff-code" source={detail.diff.patch} format="diff" path={path} wrap="wrap" />
      {detail.diff.isTruncated && <Text color="warning" size="caption">{t(ctx, 'truncated')}</Text>}
    </ctx.el.Box>
  )
}

function fileView(ctx: Ctx, $: EngineInterface, path: string, order: { path: string; side: Side }[]): El {
  const { Box } = ctx.el
  const entry = ctx.snapshot.status?.entries.find(item => item.path === path)
  return (
    <Box key="file-view" flexDirection="column" rowGap="sm" flexGrow={1}>
      {fileHeader(ctx, $, path, entry, order)}
      {Rule(ctx.el, 'rule-file')}
      {diffBody(ctx, path)}
    </Box>
  )
}

/**
 * The commit box, at the bottom of the list.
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
  const head = ctx.snapshot.status?.head
  const target = head?.kind === 'branch' || head?.kind === 'unborn' ? head.branch : null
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
          label={staged > 0 ? (target ? t(ctx, 'commitNTo', { n: staged, branch: target }) : t(ctx, 'commitN', { n: staged })) : t(ctx, 'commit')}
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
        <Box flexGrow={1} />
        <Action el={ctx.el} key="amend" icon="edit" label={t(ctx, 'amendShort')} isDisabled={busy} onPress={() => void openDialog($, { kind: 'amend' })} />
        <Action el={ctx.el} key="stash" icon="stash" label={t(ctx, 'stashShort')} isDisabled={busy} onPress={() => void openDialog($, { kind: 'stashPush', includeUntracked: false })} />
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
  const filter = ctx.ui.filters.changes
  const sections = sectionsOf(ctx)
  const order = orderOf(sections)
  const shownPaths = [...new Set(order.map(item => item.path))]
  const visible = order.length
  const wide = isWide(ctx)
  const path = ctx.ui.selection.detailPath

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

  // A narrow pane gives the open file the whole body, as a phone-width IDE
  // does: the list and the commit box come back with the Back press.
  if (path !== null && !wide) return fileView(ctx, $, path, order)

  const filterField = entries.length > 8
    ? (
        <Box flexDirection="row" alignItems="center" columnGap="xs" paddingX="xs">
          {Icon(ctx.el, 'search', INK.muted, 13)}
          <Box flexGrow={1} flexShrink={1} width={wide ? 34 : fieldWidth(ctx, 6)}>
            <Input
              key="changes-filter"
              value={filter}
              placeholder={t(ctx, 'filterPaths')}
              onInput={value => void setFilter($, 'changes', value)}
              onSubmit={value => void setFilter($, 'changes', value)}
            />
          </Box>
        </Box>
      )
    : null

  const list = (
    <Box flexDirection="column" rowGap="xs">
      {filterField}
      {toolbar(ctx, $, shownPaths, entries.length)}
      {sections.map(spec => section(ctx, $, spec))}
      {filter !== '' && visible === 0 ? <Empty el={ctx.el} key="no-match" icon="search" title={t(ctx, 'noPathMatch')} /> : null}
    </Box>
  )

  if (wide && path !== null) {
    // Side by side: the list and its commit box on the left, the file on the
    // right. The commit box follows the list rather than the window's bottom,
    // so a long patch beside it can never push it out of reach.
    return (
      <Box flexDirection="row" columnGap="md" flexGrow={1} alignItems="flex-start">
        <Box flexDirection="column" rowGap="md" width={Math.min(52, Math.max(38, Math.floor(ctx.columns * 0.4)))} flexShrink={0}>
          {list}
          {commitBox(ctx, $)}
        </Box>
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>{fileView(ctx, $, path, order)}</Box>
      </Box>
    )
  }

  return (
    <Box flexDirection="column" flexGrow={1} rowGap="md">
      <Box flexDirection="column" flexGrow={1}>{list}</Box>
      {Rule(ctx.el, 'rule-commit')}
      {commitBox(ctx, $)}
    </Box>
  )
}
