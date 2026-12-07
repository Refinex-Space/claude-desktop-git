import type { EngineInterface } from 'claude-code'
import type { Ctx, El } from './ctx.ts'
import { isWide, relativeTime, shortOid } from './ctx.ts'
import { changeLogScope, checkoutDetached, copyText, moreLog, openDialog, selectCommit, selectCommitParent, selectDetailPath, setFilter } from '../actions.ts'
import { drawGraph, graphAlt, graphRowSvg, layoutGraph } from '../../src/graph/lanes.ts'
import type { CommitInfo } from '../../src/git/types.ts'

const MAX_RENDER_ROWS = 400

function refChips(ctx: Ctx, oid: string): El[] {
  const refs = ctx.snapshot.log?.refsByOid[oid] ?? []
  if (refs.length === 0) return []
  const { Text } = ctx.el
  return [
    ...refs.slice(0, 4).map(ref => (
        <Text
          color={ref.kind === 'head' ? 'claude' : ref.kind === 'local' ? 'success' : ref.kind === 'remote' ? 'ide' : 'remember'}
          size="caption"
          weight={ref.kind === 'head' ? 'semibold' : undefined}
        >
          {' '}{ref.kind === 'tag' ? `⌑${ref.name}` : ref.name}
        </Text>
    )),
    ...(refs.length > 4 ? [<Text dimColor size="caption"> +{refs.length - 4}</Text>] : []),
  ]
}

function commitRow(ctx: Ctx, $: EngineInterface, commit: CommitInfo, svg: { source: string; width: number; height: number }, alt: string): El {
  const { Box, Button, Text, Svg } = ctx.el
  const selected = ctx.ui.selection.commitOid === commit.oid
  const textRoom = Math.max(20, ctx.columns - svg.width / 8 - 22)
  return (
    <Box flexDirection="row" alignItems="center" key={commit.oid} columnGap={1}>
      <Svg source={svg.source} alt={alt} width={svg.width} height={svg.height} />
      <Button key={`c-${commit.oid}`} plain onPress={() => selectCommit($, commit.oid)}>
        <Text color={selected ? 'claude' : 'subtle'} mono size="caption">{shortOid(commit.oid)} </Text>
        <Text color={selected ? 'claude' : undefined} weight={selected ? 'medium' : undefined} wrap="truncate-end">
          {commit.subject.slice(0, textRoom)}
        </Text>
        {refChips(ctx, commit.oid)}
        {ctx.columns >= 78 && <Text dimColor size="caption"> {commit.authorName} · {relativeTime(commit.authorTime, Date.now())}</Text>}
      </Button>
    </Box>
  )
}

function commitDetail(ctx: Ctx, $: EngineInterface): El | null {
  const oid = ctx.ui.selection.commitOid
  if (oid === null) return null
  const { Box, Text, Button, Code } = ctx.el
  const detail = ctx.detail
  if (detail.isLoading && detail.commit === null) return <Text dimColor size="caption">Loading commit…</Text>
  if (detail.error !== null) return <Text color="error" size="caption" wrap="wrap">{detail.error}</Text>
  const commit = detail.commit
  if (commit === null) return null

  const isMerge = commit.parents.length > 1
  return (
    <Box flexDirection="column" gap={1} borderStyle="round" borderColor="subtle" paddingX={1}>
      <Box flexDirection="row" columnGap={1} alignItems="center" flexWrap="wrap">
        <Text mono weight="semibold">{shortOid(commit.oid)}</Text>
        <Button key="cd-copy" plain label="Copy hash" onPress={() => copyText($, commit.oid, 'desktop')} />
        <Button key="cd-branch" label="New branch here…" onPress={() => openDialog($, { kind: 'newBranch', startPoint: commit.oid, switchTo: true })} />
        <Button key="cd-tag" label="Tag here…" onPress={() => openDialog($, { kind: 'newTag', target: commit.oid })} />
        <Button key="cd-pick" label="Cherry-pick…" onPress={() => openDialog($, { kind: 'cherryPick', oids: [commit.oid], mainline: isMerge ? 1 : null })} />
        <Button key="cd-revert" label="Revert…" onPress={() => openDialog($, { kind: 'revert', oids: [commit.oid], mainline: isMerge ? 1 : null })} />
        <Button key="cd-detach" label="Checkout (detached)" onPress={() => checkoutDetached($, commit.oid)} />
      </Box>
      <Text size="caption" dimColor>
        {commit.authorName} &lt;{commit.authorEmail}&gt; · {new Date(commit.authorTime * 1000).toISOString().replace('T', ' ').slice(0, 19)} UTC
      </Text>
      <Text mono size="caption" wrap="wrap">{commit.message.slice(0, 4000)}</Text>
      <Box flexDirection="row" columnGap={1} flexWrap="wrap" alignItems="center">
        <Text size="caption" dimColor>parents:</Text>
        {commit.parents.length === 0 && <Text size="caption" dimColor>none (root commit)</Text>}
        {commit.parents.map((parent, index) => (
          <Button
            key={`cd-parent-${index}`}
            plain
            label={`${index + 1}: ${shortOid(parent)}`}
            variant={isMerge && (ctx.ui.selection.parentIndex ?? 0) === index ? 'primary' : 'secondary'}
            onPress={() => (isMerge ? selectCommitParent($, index) : selectCommit($, parent))}
          />
        ))}
      </Box>
      <Text size="caption" weight="semibold" color="subtle">Files {commit.files.length}{commit.isTruncated ? ' (list truncated)' : ''}</Text>
      <Box flexDirection="column">
        {commit.files.slice(0, 120).map(file => (
          <Button key={`cd-file-${file.path}`} plain onPress={() => selectDetailPath($, file.path)}>
            <Text color={ctx.ui.selection.detailPath === file.path ? 'claude' : 'subtle'}>
              {ctx.ui.selection.detailPath === file.path ? '▸ ' : '  '}
            </Text>
            <Text wrap="truncate-end">{file.path}</Text>
            <Text dimColor size="caption"> {file.isBinary ? 'binary' : `+${file.additions} −${file.deletions}`}</Text>
          </Button>
        ))}
        {commit.files.length > 120 && <Text dimColor size="caption">+{commit.files.length - 120} more file(s)</Text>}
      </Box>
      {detail.diff && (
        <Box flexDirection="column" gap={1}>
          <Text mono size="caption" weight="medium" wrap="truncate-middle">{detail.diff.path}</Text>
          {detail.diff.isBinary ? (
            <Text color="warning" size="caption">Binary file — no text diff.</Text>
          ) : detail.diff.patch.length === 0 ? (
            <Text dimColor size="caption">No textual change.</Text>
          ) : (
            <Code source={detail.diff.patch} format="diff" path={detail.diff.path} wrap="truncate-end" />
          )}
        </Box>
      )}
    </Box>
  )
}

export function logView(ctx: Ctx, $: EngineInterface): El {
  const { Box, Text, Button, Input } = ctx.el
  const page = ctx.snapshot.log
  if (page === null) {
    return (
      <Box flexDirection="column" gap={1}>
        <Text dimColor size="caption">Loading history…</Text>
        <Button key="log-load" label="Load history" onPress={() => moreLog($)} />
      </Box>
    )
  }

  const commits = page.commits
  const head = ctx.snapshot.status?.head
  const headOid = head === undefined || head.kind === 'unborn' ? null : head.oid
  const shown = commits.slice(0, MAX_RENDER_ROWS)
  const drawing = drawGraph(shown, headOid)
  const layout = layoutGraph(shown)

  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="row" columnGap={1} alignItems="center" flexWrap="wrap">
        <Button key="log-head" plain label="Current branch" variant={page.scope.kind === 'head' ? 'primary' : 'secondary'} onPress={() => changeLogScope($, 'head')} />
        <Button key="log-all" plain label="All refs" variant={page.scope.kind === 'all' ? 'primary' : 'secondary'} onPress={() => changeLogScope($, 'all')} />
        {page.isShallow && <Text color="warning" size="caption">shallow clone — history is cut</Text>}
      </Box>
      <Input
        key="log-search"
        value={ctx.ui.filters.log}
        placeholder="Search message or paste a hash"
        onInput={value => void setFilter($, 'log', value)}
        onSubmit={value => void setFilter($, 'log', value)}
      />
      {isWide(ctx) ? (
        <Input
          key="log-author"
          value={ctx.ui.filters.author}
          placeholder="Filter by author"
          onInput={value => void setFilter($, 'author', value)}
          onSubmit={value => void setFilter($, 'author', value)}
        />
      ) : null}
      {commits.length === 0 ? (
        <Text dimColor size="caption">No commit matches this range.</Text>
      ) : (
        <Box flexDirection="column">
          {shown.map((commit, index) =>
            commitRow(ctx, $, commit, graphRowSvg(drawing, index), graphAlt(layout, index, commit.subject)),
          )}
        </Box>
      )}
      <Box flexDirection="row" columnGap={1} alignItems="center">
        <Text dimColor size="caption">
          {commits.length} loaded{page.isEnd ? ' · end of this range' : ''}
          {commits.length > shown.length ? ` · showing first ${shown.length}` : ''}
        </Text>
        {!page.isEnd && <Button key="log-more" label="Load more" onPress={() => moreLog($)} />}
      </Box>
      {commitDetail(ctx, $)}
      {isWide(ctx) ? null : <Text dimColor size="caption">Widen the panel to see authors and dates.</Text>}
    </Box>
  )
}