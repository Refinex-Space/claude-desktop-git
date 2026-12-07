import type { EngineInterface } from 'claude-code'
import type { Ctx, El } from './ctx.ts'
import { relativeTime } from './ctx.ts'
import { Empty, Figure, Icon, Panel, RowSurface, Section } from './kit.tsx'
import { INK, icon } from './icons.ts'
import { checkoutDetached, fetchRemote, openDialog, selectBranch, setFilter, setTab, switchToBranch, toggleGroup, trackRemote } from '../actions.ts'
import type { LocalBranch, RemoteBranch, TagInfo } from '../../src/git/types.ts'

const MAX_ROWS = 120

/** A collapsible group. The chevron is drawn, and turns with the group. */
function groupHeader(ctx: Ctx, $: EngineInterface, key: string, title: string, count: number, glyph: 'branch' | 'cloud' | 'tag'): El {
  const { Box, Text, Button, Svg } = ctx.el
  const collapsed = ctx.ui.collapsed.includes(key)
  return (
    <Box flexDirection="row" alignItems="center" columnGap="xs" paddingY="xs">
      <Svg key={`chev-${key}`} source={icon(collapsed ? 'chevron-right' : 'chevron-down', INK.muted, 12)} alt={collapsed ? 'collapsed' : 'expanded'} width={12} height={12} />
      {Icon(ctx.el, glyph, INK.muted, 13)}
      <Button key={`grp-${key}`} plain onPress={() => toggleGroup($, key)}>
        <Text size="caption" weight="semibold" color="subtle">{title}</Text>
        <Text size="caption" color="subtle" tabular> {count}</Text>
      </Button>
    </Box>
  )
}

function actionsPanel(ctx: Ctx, $: EngineInterface, key: string): El {
  const { Box, Button, Text } = ctx.el
  const refs = ctx.snapshot.refs
  const currentBranch = ctx.snapshot.status?.head.kind === 'branch' ? ctx.snapshot.status.head.branch : null
  const busy = ctx.activity.running !== null
  const row = (children: El[]) => <Box flexDirection="row" columnGap="sm" flexWrap="wrap">{children}</Box>

  if (key.startsWith('local:')) {
    const name = key.slice(6)
    const branch = refs?.local.find(item => item.name === name)
    if (!branch) return <Box />
    const isCurrent = branch.isCurrent
    return (
      <Panel el={ctx.el} key={`ap-${key}`}>
        {row([
          !isCurrent
            ? <Button key="ba-switch" label="Switch" variant="primary" dimColor={busy || branch.worktreePath !== null} onPress={() => switchToBranch($, name)} />
            : <Text key="ba-here" color="subtle" size="caption">This is the current branch.</Text>,
          <Button key="ba-new" label="New from here…" onPress={() => openDialog($, { kind: 'newBranch', startPoint: name, switchTo: true })} />,
          currentBranch !== null && !isCurrent
            ? <Button key="ba-compare" label="Compare" onPress={() => openDialog($, { kind: 'compare', from: currentBranch, to: name })} />
            : <Box key="ba-compare-none" />,
        ])}
        {!isCurrent && row([
          <Button key="ba-merge" label="Merge into current…" dimColor={currentBranch === null} onPress={() => openDialog($, { kind: 'merge', source: name })} />,
          <Button key="ba-rebase" label="Rebase onto…" dimColor={busy} onPress={() => openDialog($, { kind: 'rebase', onto: name })} />,
        ])}
        {row([
          <Button key="ba-upstream" label="Upstream…" onPress={() => openDialog($, { kind: 'setUpstream', branch: name })} />,
          <Button key="ba-rename" label="Rename…" onPress={() => openDialog($, { kind: 'renameBranch', branch: name })} />,
          !isCurrent ? <Button key="ba-delete" label="Delete…" onPress={() => openDialog($, { kind: 'deleteBranch', branch: name })} /> : <Box key="ba-del-none" />,
        ])}
        {branch.worktreePath !== null && (
          <Button key="ba-wt" plain onPress={() => setTab($, 'worktrees')}>
            <Text color="subtle" size="caption">Checked out in another worktree — open Worktrees</Text>
          </Button>
        )}
      </Panel>
    )
  }

  if (key.startsWith('remote:')) {
    const short = key.slice(7)
    const slash = short.indexOf('/')
    const remote = short.slice(0, slash)
    const name = short.slice(slash + 1)
    const exists = refs?.local.some(item => item.name === name) === true
    return (
      <Panel el={ctx.el} key={`ap-${key}`}>
        {row([
          !exists
            ? <Button key="ra-track" label="Create local branch" variant="primary" onPress={() => trackRemote($, short)} />
            : <Button key="ra-new" label="New branch from here…" variant="primary" onPress={() => openDialog($, { kind: 'newBranch', startPoint: short, switchTo: true })} />,
          <Button key="ra-fetch" label={`Fetch ${remote}`} onPress={() => fetchRemote($, remote)} />,
        ])}
        {row([
          <Button key="ra-merge" label="Merge into current…" onPress={() => openDialog($, { kind: 'merge', source: short })} />,
          <Button key="ra-rebase" label="Rebase onto…" onPress={() => openDialog($, { kind: 'rebase', onto: short })} />,
          <Button key="ra-delete" label="Delete on remote…" onPress={() => openDialog($, { kind: 'deleteRemoteBranch', remote, branch: name })} />,
        ])}
      </Panel>
    )
  }

  if (key.startsWith('tag:')) {
    const name = key.slice(4)
    return (
      <Panel el={ctx.el} key={`ap-${key}`}>
        {row([
          <Button key="ta-new" label="New branch from here…" variant="primary" onPress={() => openDialog($, { kind: 'newBranch', startPoint: name, switchTo: true })} />,
          <Button key="ta-detach" label="Checkout (detached)" onPress={() => checkoutDetached($, name)} />,
        ])}
        {row([
          <Button key="ta-push" label="Push tag…" onPress={() => openDialog($, { kind: 'pushTag', name })} />,
          <Button key="ta-delete" label="Delete tag…" onPress={() => openDialog($, { kind: 'deleteTag', name })} />,
        ])}
      </Panel>
    )
  }

  return <Box />
}

function refRow(
  ctx: Ctx,
  $: EngineInterface,
  props: { key: string; name: string; isCurrent?: boolean; tone?: string; meta: El[] },
): El {
  const { Box, Button, Text } = ctx.el
  const selected = ctx.ui.selection.branchKey === props.key
  return (
    <Box flexDirection="column" key={props.key} rowGap="xs">
      <RowSurface el={ctx.el} key={`rs-${props.key}`} isSelected={selected}>
        {Icon(ctx.el, props.isCurrent ? 'circle-check' : 'circle', props.isCurrent ? INK.accent : INK.rule, 12)}
        <Button key={props.key} plain onPress={() => selectBranch($, props.key)}>
          <Text size="caption" mono color={props.tone ?? (props.isCurrent ? 'claude' : undefined)} weight={props.isCurrent ? 'semibold' : 'regular'} wrap="truncate-middle">
            {props.name}
          </Text>
        </Button>
        <Box flexGrow={1} />
        <Box flexDirection="row" columnGap="sm" alignItems="center">{props.meta}</Box>
      </RowSurface>
      {selected && actionsPanel(ctx, $, props.key)}
    </Box>
  )
}

function localRow(ctx: Ctx, $: EngineInterface, branch: LocalBranch, merged: Set<string>): El {
  const { Text } = ctx.el
  const meta: El[] = []
  if (branch.upstreamShort) {
    meta.push(
      branch.upstreamGone
        ? <Text key="m-gone" color="warning" size="caption">gone</Text>
        : (
            <Text key="m-ab" color="subtle" size="caption" tabular>↑{branch.ahead} ↓{branch.behind}</Text>
          ),
    )
  }
  if (!branch.isCurrent && merged.has(branch.name)) meta.push(<Text key="m-merged" color="success" size="caption">merged</Text>)
  if (branch.worktreePath !== null) meta.push(<Text key="m-wt" color="subtle" size="caption">worktree</Text>)
  if (ctx.columns >= 70) meta.push(<Text key="m-time" color="subtle" size="caption">{relativeTime(branch.updatedAt, Date.now())}</Text>)
  return refRow(ctx, $, { key: `local:${branch.name}`, name: branch.name, isCurrent: branch.isCurrent, meta })
}

function remoteRow(ctx: Ctx, $: EngineInterface, branch: RemoteBranch): El {
  const { Text } = ctx.el
  const meta: El[] = ctx.columns >= 70 ? [<Text key="m-time" color="subtle" size="caption">{relativeTime(branch.updatedAt, Date.now())}</Text>] : []
  return refRow(ctx, $, { key: `remote:${branch.short}`, name: branch.name, meta })
}

function tagRow(ctx: Ctx, $: EngineInterface, tag: TagInfo): El {
  const { Text } = ctx.el
  const meta: El[] = [<Text key="m-oid" color="subtle" size="caption" mono>{tag.commitOid.slice(0, 7)}</Text>]
  if (tag.isAnnotated) meta.unshift(<Text key="m-ann" color="subtle" size="caption">annotated</Text>)
  return refRow(ctx, $, { key: `tag:${tag.name}`, name: tag.name, tone: 'remember', meta })
}

function group(ctx: Ctx, $: EngineInterface, props: { key: string; title: string; glyph: 'branch' | 'cloud' | 'tag'; total: number; rows: El[]; emptyTitle: string }): El {
  const { Box, Text } = ctx.el
  const open = !ctx.ui.collapsed.includes(props.key)
  return (
    <Box flexDirection="column" key={`g-${props.key}`}>
      {groupHeader(ctx, $, props.key, props.title, props.total, props.glyph)}
      {open && (
        <Box flexDirection="column">
          {props.rows.length === 0 && <Text color="subtle" size="caption">{props.emptyTitle}</Text>}
          {props.rows.slice(0, MAX_ROWS)}
          {props.rows.length > MAX_ROWS && <Text color="subtle" size="caption">+{props.rows.length - MAX_ROWS} more — refine the search</Text>}
        </Box>
      )}
    </Box>
  )
}

export function branchesView(ctx: Ctx, $: EngineInterface): El {
  const { Box, Input, Button } = ctx.el
  const refs = ctx.snapshot.refs
  if (!refs) return <Figure el={ctx.el} key="refs-load" icon="refresh" text="loading refs" />

  const filter = ctx.ui.filters.branches.toLowerCase()
  const match = (name: string) => filter === '' || name.toLowerCase().includes(filter)
  const merged = new Set(refs.mergedIntoHead)
  const head = ctx.snapshot.status?.head
  const startPoint = head?.kind === 'branch' ? head.branch : head?.kind === 'detached' ? head.oid : 'HEAD'
  const searching = filter !== ''

  const local = refs.local.filter(branch => match(branch.name))
  const tags = refs.tags.filter(tag => match(tag.name))
  const remoteNames = Object.keys(refs.remotes).sort()

  return (
    <Box flexDirection="column" rowGap="sm">
      <Box flexDirection="row" columnGap="sm" alignItems="center" flexWrap="wrap">
        <Button key="br-new" label="New branch…" variant="primary" onPress={() => openDialog($, { kind: 'newBranch', startPoint, switchTo: true })} />
        <Button key="br-tag" label="New tag…" onPress={() => openDialog($, { kind: 'newTag', target: startPoint })} />
        <Box flexGrow={1} />
        <Figure
          el={ctx.el}
          key="last-fetch"
          icon="clock"
          text={refs.lastFetchAt ? relativeTime(Math.floor(refs.lastFetchAt / 1000), Date.now()) : 'never fetched'}
        />
      </Box>

      <Box flexDirection="row" alignItems="center" columnGap="xs">
        {Icon(ctx.el, 'search', INK.muted, 13)}
        <Box flexGrow={1}>
          <Input
            key="branch-filter"
            value={ctx.ui.filters.branches}
            placeholder="Search branches and tags"
            onInput={value => void setFilter($, 'branches', value)}
            onSubmit={value => void setFilter($, 'branches', value)}
          />
        </Box>
      </Box>

      {group(ctx, $, {
        key: 'local',
        title: 'Local',
        glyph: 'branch',
        total: local.length,
        rows: local.map(branch => localRow(ctx, $, branch, merged)),
        emptyTitle: searching ? 'No local branch matches.' : 'No local branches.',
      })}

      {remoteNames.map(remote => {
        const list = (refs.remotes[remote] ?? []).filter(branch => !branch.isRemoteHead && match(branch.short))
        return group(ctx, $, {
          key: `remote:${remote}`,
          title: remote,
          glyph: 'cloud',
          total: list.length,
          rows: list.map(branch => remoteRow(ctx, $, branch)),
          emptyTitle: searching ? 'Nothing matches.' : 'No remote branches.',
        })
      })}

      {group(ctx, $, {
        key: 'tags',
        title: 'Tags',
        glyph: 'tag',
        total: tags.length,
        rows: tags.map(tag => tagRow(ctx, $, tag)),
        emptyTitle: searching ? 'No tag matches.' : 'No tags.',
      })}

      {ctx.detail.compare && (
        <Panel el={ctx.el} key="compare">
          <Section el={ctx.el} key="compare-h" title={`${ctx.detail.compare.from} → ${ctx.detail.compare.to}`} icon="merge" />
          <Box flexDirection="row" columnGap="sm">
            <Figure el={ctx.el} key="c-a" icon="arrow-up" text={String(ctx.detail.compare.ahead)} tone={INK.added} />
            <Figure el={ctx.el} key="c-b" icon="arrow-down" text={String(ctx.detail.compare.behind)} tone={INK.renamed} />
            <Figure el={ctx.el} key="c-f" icon="file" text={`${ctx.detail.compare.files.length} files`} />
          </Box>
          {ctx.detail.compare.files.slice(0, 40).map((file, index) => (
            <Box key={`cf-${index}`} flexDirection="row" columnGap="sm">
              <Box flexGrow={1}><Box flexDirection="row"><Figure el={ctx.el} key={`cfp-${index}`} text={file.path} /></Box></Box>
              <Figure el={ctx.el} key={`cfa-${index}`} text={`+${file.additions} −${file.deletions}`} />
            </Box>
          ))}
        </Panel>
      )}

      {local.length + tags.length === 0 && remoteNames.length === 0 && (
        <Empty el={ctx.el} key="no-refs" icon="branch" title="No refs yet." />
      )}
    </Box>
  )
}