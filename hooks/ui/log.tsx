import type { EngineInterface } from 'claude-code'
import type { Ctx, El } from './ctx.ts'
import { fieldWidth, isWide, relativeTime, shortOid, t } from './ctx.ts'
import { Empty, Figure, Icon, Panel, RowSurface, Section } from './kit.tsx'
import { INK } from './icons.ts'
import { changeLogScope, checkoutDetached, copyText, moreLog, openDialog, selectCommit, selectCommitParent, selectDetailPath, setFilter } from '../actions.ts'
import { drawGraph, graphAlt, graphRowSvg, layoutGraph } from '../../src/graph/lanes.ts'
import type { CommitInfo } from '../../src/git/types.ts'

const MAX_RENDER_ROWS = 400

/** A ref marker as a chip, so a branch, a remote and a tag are told apart at a glance. */
function refChips(ctx: Ctx, oid: string): El[] {
  const refs = ctx.snapshot.log?.refsByOid[oid] ?? []
  if (refs.length === 0) return []
  const { Box, Text } = ctx.el
  const toneOf = (kind: string) => (kind === 'head' ? INK.accent : kind === 'local' ? INK.added : kind === 'remote' ? INK.renamed : INK.changed)
  return [
    ...refs.slice(0, 3).map((ref, index) => (
      <Box key={`chip-${index}`} paddingX="xs" backgroundColor={INK.field} flexShrink={0}>
        <Text color={toneOf(ref.kind)} size="caption" weight={ref.kind === 'head' ? 'semibold' : 'regular'}>{ref.name}</Text>
      </Box>
    )),
    ...(refs.length > 3 ? [<Text key="chip-more" color="subtle" size="caption">+{refs.length - 3}</Text>] : []),
  ]
}

/**
 * One commit. The graph slice sets the row's height — `Box` measures in
 * character cells, an `Svg` in pixels — so the lanes and the text stay on one
 * line at any width, with no height asked for twice.
 */
function commitRow(ctx: Ctx, $: EngineInterface, commit: CommitInfo, svg: { source: string; width: number; height: number }, alt: string): El {
  const { Box, Button, Text, Svg } = ctx.el
  const selected = ctx.ui.selection.commitOid === commit.oid
  const wide = ctx.columns >= 64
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
      <Svg source={svg.source} alt={alt} width={svg.width} height={svg.height} />
      <Text color="subtle" mono size="caption">{shortOid(commit.oid)}</Text>
      <Button key={`c-${commit.oid}`} plain onPress={() => selectCommit($, commit.oid)}>
        <Text size="caption" color={selected ? 'text' : undefined} weight={selected ? 'medium' : 'regular'} wrap="truncate-end">{commit.subject}</Text>
      </Button>
      <Box flexDirection="row" columnGap="xs" alignItems="center" flexShrink={0}>{refChips(ctx, commit.oid)}</Box>
      <Box flexGrow={1} />
      {wide && <Text color="subtle" size="caption" wrap="truncate-end">{commit.authorName}</Text>}
      {wide && <Text color="subtle" size="caption">{relativeTime(commit.authorTime, Date.now())}</Text>}
    </Box>
  )
}

/** A two-choice scope switch with a visible active state. */
function scopeSwitch(ctx: Ctx, $: EngineInterface, kind: string): El {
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

function commitDetail(ctx: Ctx, $: EngineInterface): El | null {
  const oid = ctx.ui.selection.commitOid
  if (oid === null) return null
  const { Box, Text, Button, Code } = ctx.el
  const detail = ctx.detail
  if (detail.isLoading && detail.commit === null) return <Figure el={ctx.el} key="cd-load" icon="refresh" text={t(ctx, 'loadingCommit')} />
  if (detail.error !== null) return <Text color="error" size="caption" wrap="wrap">{detail.error}</Text>
  const commit = detail.commit
  if (commit === null) return null

  const isMerge = commit.parents.length > 1
  const parentIndex = ctx.ui.selection.parentIndex ?? 0
  return (
    <Panel el={ctx.el} key="commit-detail">
      <Box flexDirection="row" alignItems="center" columnGap="sm" flexWrap="wrap">
        {Icon(ctx.el, isMerge ? 'merge' : 'commit', INK.accent, 14)}
        <Text mono weight="semibold" size="caption">{shortOid(commit.oid)}</Text>
        <Button key="cd-copy" plain onPress={() => copyText($, commit.oid, 'desktop')}>
          <Text color="subtle" size="caption">{t(ctx, 'copyHash')}</Text>
        </Button>
        <Box flexGrow={1} />
        <Text color="subtle" size="caption">{new Date(commit.authorTime * 1000).toISOString().replace('T', ' ').slice(0, 16)} UTC</Text>
      </Box>

      <Text size="caption" wrap="wrap" weight="medium">{commit.message.split('\n')[0]}</Text>
      {commit.message.includes('\n') && (
        <Text color="subtle" size="caption" mono wrap="wrap">{commit.message.split('\n').slice(1).join('\n').trim().slice(0, 3000)}</Text>
      )}
      <Text color="subtle" size="caption">{commit.authorName} &lt;{commit.authorEmail}&gt;</Text>

      <Box flexDirection="row" columnGap="sm" flexWrap="wrap">
        <Button key="cd-branch" label={t(ctx, 'cdNewBranch')} variant="primary" onPress={() => openDialog($, { kind: 'newBranch', startPoint: commit.oid, switchTo: true })} />
        <Button key="cd-tag" label={t(ctx, 'cdTag')} onPress={() => openDialog($, { kind: 'newTag', target: commit.oid })} />
        <Button key="cd-pick" label={t(ctx, 'cdCherryPick')} onPress={() => openDialog($, { kind: 'cherryPick', oids: [commit.oid], mainline: isMerge ? 1 : null })} />
        <Button key="cd-revert" label={t(ctx, 'cdRevert')} onPress={() => openDialog($, { kind: 'revert', oids: [commit.oid], mainline: isMerge ? 1 : null })} />
        <Button key="cd-detach" label={t(ctx, 'cdDetach')} onPress={() => checkoutDetached($, commit.oid)} />
      </Box>

      {commit.parents.length > 0 && (
        <Box flexDirection="row" columnGap="xs" alignItems="center" flexWrap="wrap">
          <Text color="subtle" size="caption">{isMerge ? t(ctx, 'diffAgainstParent') : t(ctx, 'parent')}</Text>
          {commit.parents.map((parent, index) => {
            const active = isMerge && parentIndex === index
            return (
              <Box key={`pw-${index}`} paddingX="xs" backgroundColor={active ? INK.selected : undefined} hover={{ backgroundColor: active ? INK.selected : INK.hover }}>
                <Button
                  key={`cd-parent-${index}`}
                  plain
                  onPress={() => (isMerge ? selectCommitParent($, index) : selectCommit($, parent))}
                >
                  <Text size="caption" mono color={active ? 'text' : 'subtle'} weight={active ? 'semibold' : 'regular'}>{index + 1}: {shortOid(parent)}</Text>
                </Button>
              </Box>
            )
          })}
        </Box>
      )}
      {commit.parents.length === 0 && <Text color="subtle" size="caption">{t(ctx, 'rootCommit')}</Text>}

      <Section el={ctx.el} key="cd-files-h" title={t(ctx, 'files')} icon="file" count={commit.files.length} />
      <Box flexDirection="column">
        {commit.files.slice(0, 120).map(file => {
          const active = ctx.ui.selection.detailPath === file.path
          return (
            <RowSurface el={ctx.el} key={`cdf-${file.path}`} isSelected={active}>
              <Button key={`cd-file-${file.path}`} plain onPress={() => selectDetailPath($, file.path)}>
                <Text size="caption" color={active ? 'text' : undefined} wrap="truncate-middle">{file.path}</Text>
              </Button>
              <Box flexGrow={1} />
              <Text color="subtle" size="caption" tabular>{file.isBinary ? 'binary' : `+${file.additions} −${file.deletions}`}</Text>
            </RowSurface>
          )
        })}
        {commit.files.length > 120 && <Text color="subtle" size="caption">{t(ctx, 'moreCount', { n: commit.files.length - 120 })}</Text>}
        {commit.isTruncated && <Text color="warning" size="caption">{t(ctx, 'fileListTruncated')}</Text>}
      </Box>

      {detail.diff && (
        <Box flexDirection="column" rowGap="xs">
          <Text mono size="caption" weight="medium" wrap="truncate-middle">{detail.diff.path}</Text>
          {detail.diff.isBinary
            ? <Figure el={ctx.el} key="cd-bin" icon="file" text={t(ctx, 'binaryFile')} tone={INK.changed} />
            : detail.diff.patch.length === 0
              ? <Text color="subtle" size="caption">{t(ctx, 'noTextualChange')}</Text>
              : <Code source={detail.diff.patch} format="diff" path={detail.diff.path} wrap="wrap" />}
        </Box>
      )}
    </Panel>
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

  return (
    <Box flexDirection="column" rowGap="sm">
      <Box flexDirection="row" columnGap="sm" alignItems="center" flexWrap="wrap">
        {scopeSwitch(ctx, $, page.scope.kind)}
        {page.isShallow && <Figure el={ctx.el} key="lg-shallow" icon="alert" text={t(ctx, 'shallowCut')} tone={INK.changed} />}
      </Box>

      <Box flexDirection={isWide(ctx) ? 'row' : 'column'} columnGap="sm" rowGap="xs">
        {searchField(ctx, $, 'log', t(ctx, 'searchMessage'), isWide(ctx) ? Math.ceil(ctx.columns / 2) + 4 : 6)}
        {isWide(ctx) ? searchField(ctx, $, 'author', t(ctx, 'author'), Math.ceil(ctx.columns / 2) + 4) : null}
      </Box>

      {commits.length === 0
        ? <Empty el={ctx.el} key="lg-none" icon="search" title={t(ctx, 'noCommitMatch')} />
        : (
            <Box flexDirection="column">
              {shown.map((commit, index) => commitRow(ctx, $, commit, graphRowSvg(drawing, index), graphAlt(layout, index, commit.subject)))}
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

      {commitDetail(ctx, $)}
    </Box>
  )
}