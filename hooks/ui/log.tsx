import type { EngineInterface } from 'claude-code'
import type { Ctx, El } from './ctx.ts'
import { fieldWidth, relativeTime, shortOid, t } from './ctx.ts'
import { Action, Empty, Figure, Glyph, Icon, RowSurface, Rule, Section } from './kit.tsx'
import { INK } from './icons.ts'
import {
  changeLogScope,
  checkoutDetached,
  closeCommit,
  copyText,
  moreLog,
  openDialog,
  selectCommit,
  selectCommitParent,
  selectDetailPath,
  setFilter,
  stepCommit,
} from '../actions.ts'
import { drawGraph, graphAlt, graphRowSvg, layoutGraph } from '../../src/graph/lanes.ts'
import type { CommitInfo, DiffFileStat, LogScope } from '../../src/git/types.ts'

const MAX_RENDER_ROWS = 400
/** From here the list and a commit's detail sit side by side. */
const SPLIT_COLUMNS = 110

/** A file a commit touched: name, folder dimmed, and its size in lines. */
function fileStatRow(ctx: Ctx, key: string, file: DiffFileStat, isActive: boolean, onPress: () => void): El {
  const { Box, Button, Text } = ctx.el
  const slash = file.path.lastIndexOf('/')
  return (
    <RowSurface el={ctx.el} key={`r-${key}`} isSelected={isActive}>
      <Box flexGrow={1} flexShrink={1}>
        <Button key={key} label={file.path} plain onPress={onPress}>
          <Text size="caption" color={isActive ? 'text' : undefined} weight={isActive ? 'semibold' : 'regular'} wrap="truncate-middle">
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

/** A ref marker as a chip, so a branch, a remote and a tag are told apart at a glance. */
function refChips(ctx: Ctx, oid: string, most = 3): El[] {
  const refs = ctx.snapshot.log?.refsByOid[oid] ?? []
  if (refs.length === 0) return []
  const { Box, Text } = ctx.el
  const toneOf = (kind: string) => (kind === 'head' ? INK.accent : kind === 'local' ? INK.added : kind === 'remote' ? INK.renamed : INK.changed)
  return [
    ...refs.slice(0, most).map((ref, index) => (
      <Box key={`chip-${index}`} paddingX="xs" backgroundColor={INK.field} flexShrink={0}>
        <Text color={toneOf(ref.kind)} size="caption" weight={ref.kind === 'head' ? 'semibold' : 'regular'}>{ref.name}</Text>
      </Box>
    )),
    ...(refs.length > most ? [<Text key="chip-more" color="subtle" size="caption">+{refs.length - most}</Text>] : []),
  ]
}

/**
 * One commit. The graph slice sets the row's height — `Box` measures in
 * character cells, an `Svg` in pixels — so the lanes and the text stay on one
 * line at any width, with no height asked for twice.
 *
 * The subject takes what room is left and is the part that gives way; the
 * age never wraps and the author leaves first when the pane narrows.
 */
function commitRow(ctx: Ctx, $: EngineInterface, commit: CommitInfo, svg: { source: string; width: number; height: number }, alt: string, columns: number): El {
  const { Box, Button, Text, Svg } = ctx.el
  const selected = ctx.ui.selection.commitOid === commit.oid
  const showAuthor = columns >= 72
  const showOid = columns >= 52
  return (
    <Box
      key={commit.oid}
      flexDirection="row"
      alignItems="center"
      columnGap="xs"
      paddingX="xs"
      backgroundColor={selected ? INK.selected : undefined}
      hover={{ backgroundColor: selected ? INK.selected : INK.hover }}
    >
      <Box flexShrink={0}><Svg source={svg.source} alt={alt} width={svg.width} height={svg.height} /></Box>
      {showOid && <Box flexShrink={0}><Text color="subtle" mono size="caption">{commit.oid.slice(0, 7)}</Text></Box>}
      <Box flexGrow={1} flexShrink={1} flexDirection="row" alignItems="center" columnGap="xs">
        <Box flexShrink={1}>
          <Button key={`c-${commit.oid}`} label={commit.subject} plain onPress={() => selectCommit($, commit.oid)}>
            <Text size="caption" color={selected ? 'text' : undefined} weight={selected ? 'medium' : 'regular'} wrap="truncate-end">{commit.subject}</Text>
          </Button>
        </Box>
        <Box flexDirection="row" columnGap="xs" alignItems="center" flexShrink={0}>{refChips(ctx, commit.oid, columns >= 64 ? 3 : 1)}</Box>
      </Box>
      {showAuthor && (
        <Box flexShrink={1} width={14} alignItems="flex-end">
          <Text color="subtle" size="caption" wrap="truncate-end">{commit.authorName}</Text>
        </Box>
      )}
      <Box flexShrink={0} alignItems="flex-end">
        <Text color="subtle" size="caption" wrap="clip">{relativeTime(commit.authorTime, Date.now())}</Text>
      </Box>
    </Box>
  )
}

/** A two-choice scope switch with a visible active state. */
function scopeSwitch(ctx: Ctx, $: EngineInterface, scope: LogScope): El {
  const kind = scope.kind
  const { Box, Text, Button } = ctx.el
  const choice = (key: 'head' | 'all', label: string) => {
    const active = kind === key
    return (
      <Box
        key={`scope-${key}`}
        paddingX="sm"
        paddingY="xs"
        alignItems="center"
        justifyContent="center"
        backgroundColor={active ? INK.selected : undefined}
        hover={{ backgroundColor: active ? INK.selected : INK.hover }}
      >
        <Button key={key === 'head' ? 'log-head' : 'log-all'} plain onPress={() => changeLogScope($, key)}>
          <Text size="caption" color={active ? 'text' : 'subtle'} weight={active ? 'semibold' : 'regular'}>{label}</Text>
        </Button>
      </Box>
    )
  }
  return (
    <Box flexDirection="row" backgroundColor={INK.field} flexShrink={0}>
      {choice('head', t(ctx, 'scopeHead'))}
      {choice('all', t(ctx, 'scopeAll'))}
      {scope.kind === 'ref' && (
        <Box key="scope-ref" flexDirection="row" alignItems="center" columnGap="xs" paddingX="sm" paddingY="xs" backgroundColor={INK.selected}>
          {Icon(ctx.el, 'branch', INK.accent, 12)}
          <Text size="caption" mono weight="semibold">{scope.ref}</Text>
        </Box>
      )}
    </Box>
  )
}

function searchField(ctx: Ctx, $: EngineInterface, key: 'log' | 'author', placeholder: string, reserved: number): El {
  const { Box, Input } = ctx.el
  return (
    <Box flexDirection="row" alignItems="center" columnGap="xs" flexGrow={1}>
      {Icon(ctx.el, key === 'log' ? 'search' : 'user', INK.muted, 13)}
      <Box flexGrow={1} flexShrink={1} width={fieldWidth(ctx, reserved)}>
        <Input
          key={key === 'log' ? 'log-search' : 'log-author'}
          value={key === 'log' ? ctx.ui.filters.log : ctx.ui.filters.author}
          placeholder={placeholder}
          onInput={value => void setFilter($, key, value)}
          onSubmit={value => void setFilter($, key, value)}
        />
      </Box>
    </Box>
  )
}

function commitDetail(ctx: Ctx, $: EngineInterface, oids: string[], isSplit: boolean): El | null {
  const oid = ctx.ui.selection.commitOid
  if (oid === null) return null
  const { Box, Text, Button, Code } = ctx.el
  const detail = ctx.detail
  const at = oids.indexOf(oid)

  const nav = (
    <Box flexDirection="row" alignItems="center" columnGap="xs">
      {!isSplit && (
        <Box key="cd-backslot" flexDirection="row" alignItems="center" paddingX="xs" hover={{ backgroundColor: INK.hover }}>
          {Icon(ctx.el, 'chevron-left', INK.muted, 13)}
          <Button key="cd-back" plain onPress={() => void closeCommit($)}>
            <Text size="caption" color="subtle">{t(ctx, 'tabHistory')}</Text>
          </Button>
        </Box>
      )}
      <Box flexGrow={1} />
      {at !== -1 && <Text color="subtle" size="caption" tabular>{`${at + 1} / ${oids.length}`}</Text>}
      <Glyph el={ctx.el} key="cd-newer" glyph="‹" label={t(ctx, 'newerCommit')} hotkey="[" isDisabled={at <= 0} onPress={() => void stepCommit($, oids, -1)} />
      <Glyph el={ctx.el} key="cd-older" glyph="›" label={t(ctx, 'olderCommit')} hotkey="]" isDisabled={at === -1 || at >= oids.length - 1} onPress={() => void stepCommit($, oids, 1)} />
      {isSplit && <Glyph el={ctx.el} key="cd-close" glyph="×" label={t(ctx, 'closeCompare')} onPress={() => void closeCommit($)} />}
    </Box>
  )

  if (detail.isLoading && detail.commit === null) {
    return <Box flexDirection="column" rowGap="sm">{nav}<Figure el={ctx.el} key="cd-load" icon="refresh" text={t(ctx, 'loadingCommit')} /></Box>
  }
  if (detail.error !== null) {
    return <Box flexDirection="column" rowGap="sm">{nav}<Text color="error" size="caption" wrap="wrap">{detail.error}</Text></Box>
  }
  const commit = detail.commit
  if (commit === null) return null

  const isMerge = commit.parents.length > 1
  const parentIndex = ctx.ui.selection.parentIndex ?? 0
  const lines = commit.message.split('\n')
  const body = lines.slice(1).join('\n').trim()
  const when = new Date(commit.authorTime * 1000)
  const stamp = `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')} ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`

  return (
    <Box key="commit-detail" flexDirection="column" rowGap="sm">
      {nav}
      <Box flexDirection="column" rowGap="xs">
        <Text weight="semibold" wrap="wrap">{lines[0]}</Text>
        {body.length > 0 && <Text color="subtle" size="caption" wrap="wrap">{body.slice(0, 3000)}</Text>}
      </Box>

      <Box flexDirection="row" alignItems="center" columnGap="sm" flexWrap="wrap">
        <Box flexDirection="row" alignItems="center" columnGap="xs">
          {Icon(ctx.el, 'user', INK.muted, 12)}
          <Text size="caption">{commit.authorName}</Text>
          <Text size="caption" color="subtle">{`<${commit.authorEmail}>`}</Text>
        </Box>
        <Figure el={ctx.el} key="cd-when" icon="clock" text={`${relativeTime(commit.authorTime, Date.now())} · ${stamp}`} />
      </Box>

      <Box flexDirection="row" alignItems="center" columnGap="xs" flexWrap="wrap">
        {Icon(ctx.el, isMerge ? 'merge' : 'commit', INK.accent, 13)}
        <Text mono size="caption" weight="semibold">{shortOid(commit.oid)}</Text>
        <Action el={ctx.el} key="cd-copy" icon="copy" label={t(ctx, 'copyHash')} onPress={() => void copyText($, commit.oid, 'desktop')} />
        {refChips(ctx, commit.oid, 6)}
        {commit.parents.length > 0 && <Text color="subtle" size="caption">{isMerge ? t(ctx, 'diffAgainstParent') : t(ctx, 'parent')}</Text>}
        {commit.parents.map((parent, index) => {
          const active = isMerge && parentIndex === index
          return (
            <Box key={`pw-${index}`} paddingX="xs" backgroundColor={active ? INK.selected : undefined} hover={{ backgroundColor: active ? INK.selected : INK.hover }}>
              <Button key={`cd-parent-${index}`} plain onPress={() => (isMerge ? selectCommitParent($, index) : selectCommit($, parent))}>
                <Text size="caption" mono color={active ? 'text' : 'subtle'} weight={active ? 'semibold' : 'regular'}>{isMerge ? `${index + 1}: ` : ''}{shortOid(parent)}</Text>
              </Button>
            </Box>
          )
        })}
        {commit.parents.length === 0 && <Text color="subtle" size="caption">{t(ctx, 'rootCommit')}</Text>}
      </Box>

      <Box flexDirection="row" alignItems="center" columnGap="xs" flexWrap="wrap">
        <Action el={ctx.el} key="cd-branch" icon="branch" label={t(ctx, 'cdBranch')} onPress={() => void openDialog($, { kind: 'newBranch', startPoint: commit.oid, switchTo: true })} />
        <Action el={ctx.el} key="cd-tag" icon="tag" label={t(ctx, 'cdTagShort')} onPress={() => void openDialog($, { kind: 'newTag', target: commit.oid })} />
        <Action el={ctx.el} key="cd-pick" icon="cherry" label={t(ctx, 'cdPick')} onPress={() => void openDialog($, { kind: 'cherryPick', oids: [commit.oid], mainline: isMerge ? 1 : null })} />
        <Action el={ctx.el} key="cd-revert" icon="undo" label={t(ctx, 'cdRevertShort')} onPress={() => void openDialog($, { kind: 'revert', oids: [commit.oid], mainline: isMerge ? 1 : null })} />
        <Action el={ctx.el} key="cd-detach" icon="switch" label={t(ctx, 'cdCheckout')} onPress={() => void checkoutDetached($, commit.oid)} />
      </Box>

      {Rule(ctx.el, 'cd-rule')}
      <Section el={ctx.el} key="cd-files-h" title={t(ctx, 'files')} icon="file" count={commit.files.length} />
      <Box flexDirection="column">
        {commit.files.slice(0, 120).map(file => fileStatRow(ctx, `cd-file-${file.path}`, file, ctx.ui.selection.detailPath === file.path, () => void selectDetailPath($, file.path)))}
        {commit.files.length > 120 && <Text color="subtle" size="caption">{t(ctx, 'moreCount', { n: commit.files.length - 120 })}</Text>}
        {commit.isTruncated && <Text color="warning" size="caption">{t(ctx, 'fileListTruncated')}</Text>}
      </Box>

      {detail.diff && (
        <Box flexDirection="column" rowGap="xs">
          <Box flexDirection="row" alignItems="center" columnGap="xs">
            {Icon(ctx.el, 'file', INK.muted, 12)}
            <Text mono size="caption" weight="medium" wrap="truncate-middle">{detail.diff.path}</Text>
          </Box>
          {detail.diff.isBinary
            ? <Figure el={ctx.el} key="cd-bin" icon="file" text={t(ctx, 'binaryFile')} tone={INK.changed} />
            : detail.diff.patch.length === 0
              ? <Text color="subtle" size="caption">{t(ctx, 'noTextualChange')}</Text>
              : <Code source={detail.diff.patch} format="diff" path={detail.diff.path} wrap="wrap" />}
        </Box>
      )}
    </Box>
  )
}

export function logView(ctx: Ctx, $: EngineInterface): El {
  const { Box, Text, Button } = ctx.el
  const page = ctx.snapshot.log
  if (page === null) {
    return (
      <Empty
        el={ctx.el}
        key="log-empty"
        icon="commit"
        title={t(ctx, 'historyNotLoaded')}
        action={<Button key="log-load" label={t(ctx, 'loadHistory')} variant="primary" onPress={() => moreLog($)} />}
      />
    )
  }

  const commits = page.commits
  const head = ctx.snapshot.status?.head
  const headOid = head === undefined || head.kind === 'unborn' ? null : head.oid
  const shown = commits.slice(0, MAX_RENDER_ROWS)
  const drawing = drawGraph(shown, headOid)
  const layout = layoutGraph(shown)

  const oids = shown.map(commit => commit.oid)
  const selected = ctx.ui.selection.commitOid
  const isSplit = ctx.columns >= SPLIT_COLUMNS
  // A narrow pane gives a commit the whole body; Back returns to the list.
  if (selected !== null && !isSplit) return commitDetail(ctx, $, oids, false) ?? <Box />
  const listColumns = isSplit && selected !== null ? Math.floor(ctx.columns * 0.55) : ctx.columns

  const list = (
    <Box flexDirection="column" rowGap="sm" width={isSplit && selected !== null ? listColumns : undefined} flexShrink={0}>
      <Box flexDirection="row" columnGap="sm" alignItems="center" flexWrap="wrap">
        {scopeSwitch(ctx, $, page.scope)}
        {page.isShallow && <Figure el={ctx.el} key="lg-shallow" icon="alert" text={t(ctx, 'shallowCut')} tone={INK.changed} />}
      </Box>

      <Box flexDirection={listColumns >= 84 ? 'row' : 'column'} columnGap="sm" rowGap="xs">
        {searchField(ctx, $, 'log', t(ctx, 'searchMessage'), listColumns >= 84 ? ctx.columns - Math.ceil(listColumns / 2) + 4 : ctx.columns - listColumns + 6)}
        {listColumns >= 84 ? searchField(ctx, $, 'author', t(ctx, 'author'), ctx.columns - Math.ceil(listColumns / 2) + 4) : null}
      </Box>

      {commits.length === 0
        ? <Empty el={ctx.el} key="lg-none" icon="search" title={t(ctx, 'noCommitMatch')} />
        : (
            <Box flexDirection="column">
              {shown.map((commit, index) => commitRow(ctx, $, commit, graphRowSvg(drawing, index), graphAlt(layout, index, commit.subject), listColumns))}
            </Box>
          )}

      <Box flexDirection="row" columnGap="sm" alignItems="center">
        <Text color="subtle" size="caption" tabular>
          {t(ctx, 'loadedCount', { n: commits.length })}
          {page.isEnd ? ` · ${t(ctx, 'endOfRange')}` : ''}
          {commits.length > shown.length ? ` · ${t(ctx, 'firstDrawn', { n: shown.length })}` : ''}
        </Text>
        <Box flexGrow={1} />
        {!page.isEnd && <Button key="log-more" label={t(ctx, 'loadMore')} onPress={() => moreLog($)} />}
      </Box>
    </Box>
  )

  if (selected === null) return list
  return (
    <Box flexDirection="row" columnGap="md" alignItems="flex-start">
      {list}
      <Box flexDirection="column" flexGrow={1} flexShrink={1}>{commitDetail(ctx, $, oids, true)}</Box>
    </Box>
  )
}