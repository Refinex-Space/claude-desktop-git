import type { EngineInterface } from 'claude-code'
import type { Ctx, El } from './ctx.ts'
import { fieldWidth, relativeTime, t } from './ctx.ts'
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
    <Box flexDirection="row" alignItems="center" columnGap="xs" paddingX="xs" paddingY="xs">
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
            ? <Button key="ba-switch" label={t(ctx, 'brSwitch')} variant={busy || branch.worktreePath !== null ? 'secondary' : 'primary'} dimColor={busy || branch.worktreePath !== null} onPress={() => switchToBranch($, name)} />
            : <Text key="ba-here" color="subtle" size="caption">{t(ctx, 'brIsCurrent')}</Text>,
          <Button key="ba-new" label={t(ctx, 'brNewFromHere')} onPress={() => openDialog($, { kind: 'newBranch', startPoint: name, switchTo: true })} />,
          currentBranch !== null && !isCurrent
            ? <Button key="ba-compare" label={t(ctx, 'brCompare')} onPress={() => openDialog($, { kind: 'compare', from: currentBranch, to: name })} />
            : <Box key="ba-compare-none" />,
        ])}
        {!isCurrent && row([
          <Button key="ba-merge" label={t(ctx, 'brMerge')} dimColor={currentBranch === null} onPress={() => openDialog($, { kind: 'merge', source: name })} />,
          <Button key="ba-rebase" label={t(ctx, 'brRebase')} dimColor={busy} onPress={() => openDialog($, { kind: 'rebase', onto: name })} />,
        ])}
        {row([
          <Button key="ba-upstream" label={t(ctx, 'brUpstream')} onPress={() => openDialog($, { kind: 'setUpstream', branch: name })} />,
          <Button key="ba-rename" label={t(ctx, 'brRename')} onPress={() => openDialog($, { kind: 'renameBranch', branch: name })} />,
          !isCurrent ? <Button key="ba-delete" label={t(ctx, 'brDelete')} onPress={() => openDialog($, { kind: 'deleteBranch', branch: name })} /> : <Box key="ba-del-none" />,
        ])}
        {branch.worktreePath !== null && (
          <Button key="ba-wt" plain onPress={() => setTab($, 'worktrees')}>
            <Text color="subtle" size="caption">{t(ctx, 'brElsewhere')}</Text>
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
            ? <Button key="ra-track" label={t(ctx, 'brTrack')} variant="primary" onPress={() => trackRemote($, short)} />
            : <Button key="ra-new" label={t(ctx, 'brNewFromRemote')} variant="primary" onPress={() => openDialog($, { kind: 'newBranch', startPoint: short, switchTo: true })} />,
          <Button key="ra-fetch" label={t(ctx, 'brFetchRemote', { name: remote })} onPress={() => fetchRemote($, remote)} />,
        ])}
        {row([
          <Button key="ra-merge" label={t(ctx, 'brMerge')} onPress={() => openDialog($, { kind: 'merge', source: short })} />,
          <Button key="ra-rebase" label={t(ctx, 'brRebase')} onPress={() => openDialog($, { kind: 'rebase', onto: short })} />,
          <Button key="ra-delete" label={t(ctx, 'brDeleteRemote')} onPress={() => openDialog($, { kind: 'deleteRemoteBranch', remote, branch: name })} />,
        ])}
      </Panel>
    )
  }

  if (key.startsWith('tag:')) {
    const name = key.slice(4)
    return (
      <Panel el={ctx.el} key={`ap-${key}`}>
        {row([
          <Button key="ta-new" label={t(ctx, 'brNewFromRemote')} variant="primary" onPress={() => openDialog($, { kind: 'newBranch', startPoint: name, switchTo: true })} />,
          <Button key="ta-detach" label={t(ctx, 'brCheckoutDetached')} onPress={() => checkoutDetached($, name)} />,
        ])}
        {row([
          <Button key="ta-push" label={t(ctx, 'brPushTag')} onPress={() => openDialog($, { kind: 'pushTag', name })} />,
          <Button key="ta-delete" label={t(ctx, 'brDeleteTag')} onPress={() => openDialog($, { kind: 'deleteTag', name })} />,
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
          <Text size="caption" mono color={props.tone ?? (props.isCurrent ? 'text' : undefined)} weight={props.isCurrent ? 'semibold' : 'regular'} wrap="truncate-middle">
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
    if (branch.upstreamGone) {
      meta.push(<Text key="m-gone" color="warning" size="caption">{t(ctx, 'gone')}</Text>)
    } else if (branch.ahead > 0 || branch.behind > 0) {
      // Only when there is something to sync: ↑0 ↓0 on every row is noise.
      meta.push(
        <Text key="m-ab" color="subtle" size="caption" tabular>
          {branch.ahead > 0 ? `↑${branch.ahead}` : ''}{branch.ahead > 0 && branch.behind > 0 ? ' ' : ''}{branch.behind > 0 ? `↓${branch.behind}` : ''}
        </Text>,
      )
    }
  }
  if (!branch.isCurrent && merged.has(branch.name)) meta.push(<Text key="m-merged" color="success" size="caption">{t(ctx, 'badgeMerged')}</Text>)
  if (branch.worktreePath !== null) meta.push(<Text key="m-wt" color="subtle" size="caption">{t(ctx, 'badgeWorktree')}</Text>)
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
          {props.rows.length === 0 && <Box paddingX="xs"><Text color="subtle" size="caption">{props.emptyTitle}</Text></Box>}
          {props.rows.slice(0, MAX_ROWS)}
          {props.rows.length > MAX_ROWS && <Box paddingX="xs"><Text color="subtle" size="caption">{t(ctx, 'moreRefine', { n: props.rows.length - MAX_ROWS })}</Text></Box>}
        </Box>
      )}
    </Box>
  )
}

export function branchesView(ctx: Ctx, $: EngineInterface): El {
  const { Box, Input, Button } = ctx.el
  const refs = ctx.snapshot.refs
  if (!refs) return <Figure el={ctx.el} key="refs-load" icon="refresh" text={t(ctx, 'loadingRefs')} />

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
        <Button key="br-new" label={t(ctx, 'newBranch')} variant="primary" onPress={() => openDialog($, { kind: 'newBranch', startPoint, switchTo: true })} />
        <Button key="br-tag" label={t(ctx, 'newTag')} onPress={() => openDialog($, { kind: 'newTag', target: startPoint })} />
        <Box flexGrow={1} />
        <Figure
          el={ctx.el}
          key="last-fetch"
          icon="clock"
          text={refs.lastFetchAt ? relativeTime(Math.floor(refs.lastFetchAt / 1000), Date.now()) : t(ctx, 'neverFetched')}
        />
      </Box>

      <Box flexDirection="row" alignItems="center" columnGap="xs">
        {Icon(ctx.el, 'search', INK.muted, 13)}
        <Box flexGrow={1} flexShrink={1} width={fieldWidth(ctx, 6)}>
          <Input
            key="branch-filter"
            value={ctx.ui.filters.branches}
            placeholder={t(ctx, 'searchBranches')}
            onInput={value => void setFilter($, 'branches', value)}
            onSubmit={value => void setFilter($, 'branches', value)}
          />
        </Box>
      </Box>

      {group(ctx, $, {
        key: 'local',
        title: t(ctx, 'groupLocal'),
        glyph: 'branch',
        total: local.length,
        rows: local.map(branch => localRow(ctx, $, branch, merged)),
        emptyTitle: searching ? t(ctx, 'noLocalMatch') : t(ctx, 'noLocalBranches'),
      })}

      {remoteNames.map(remote => {
        const list = (refs.remotes[remote] ?? []).filter(branch => !branch.isRemoteHead && match(branch.short))
        return group(ctx, $, {
          key: `remote:${remote}`,
          title: remote,
          glyph: 'cloud',
          total: list.length,
          rows: list.map(branch => remoteRow(ctx, $, branch)),
          emptyTitle: searching ? t(ctx, 'nothingMatches') : t(ctx, 'noRemoteBranches'),
        })
      })}

      {group(ctx, $, {
        key: 'tags',
        title: t(ctx, 'groupTags'),
        glyph: 'tag',
        total: tags.length,
        rows: tags.map(tag => tagRow(ctx, $, tag)),
        emptyTitle: searching ? t(ctx, 'noTagMatch') : t(ctx, 'noTags'),
      })}

      {ctx.detail.compare && (
        <Panel el={ctx.el} key="compare">
          <Section el={ctx.el} key="compare-h" title={`${ctx.detail.compare.from} → ${ctx.detail.compare.to}`} icon="merge" />
          <Box flexDirection="row" columnGap="sm">
            <Figure el={ctx.el} key="c-a" icon="arrow-up" text={String(ctx.detail.compare.ahead)} tone={INK.added} />
            <Figure el={ctx.el} key="c-b" icon="arrow-down" text={String(ctx.detail.compare.behind)} tone={INK.renamed} />
            <Figure el={ctx.el} key="c-f" icon="file" text={t(ctx, 'filesCount', { n: ctx.detail.compare.files.length })} />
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
        <Empty el={ctx.el} key="no-refs" icon="branch" title={t(ctx, 'noRefs')} />
      )}
    </Box>
  )
}