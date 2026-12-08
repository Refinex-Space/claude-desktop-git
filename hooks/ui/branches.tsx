import type { EngineInterface } from 'claude-code'
import type { Ctx, El } from './ctx.ts'
import { fieldWidth, relativeTime, t } from './ctx.ts'
import { Chevron, Empty, Figure, Glyph, Icon, Menu, Panel, RowSurface, Section } from './kit.tsx'
import type { MenuItem } from './kit.tsx'
import { INK } from './icons.ts'
import type { IconName } from './icons.ts'
import { checkoutDetached, closeCompare, copyText, fetchRemote, openDialog, selectBranch, setFilter, setTab, showRefHistory, switchToBranch, toggleGroup, trackRemote } from '../actions.ts'
import type { LocalBranch, RemoteBranch, TagInfo } from '../../src/git/types.ts'

const MAX_ROWS = 120

/** A collapsible group. The chevron is drawn, and turns with the group. */
function groupHeader(ctx: Ctx, $: EngineInterface, key: string, title: string, count: number, glyph: 'branch' | 'cloud' | 'tag'): El {
  const { Box, Text, Button } = ctx.el
  const collapsed = ctx.ui.collapsed.includes(key)
  return (
    <Box key={`gh-${key}`} flexDirection="row" alignItems="center" columnGap="xs" paddingX="xs" paddingY="xs" hover={{ backgroundColor: INK.hover }}>
      {Chevron(ctx.el, key, !collapsed)}
      {Icon(ctx.el, glyph, INK.muted, 13)}
      <Button key={`grp-${key}`} plain onPress={() => toggleGroup($, key)}>
        <Text size="caption" weight="semibold" color="subtle">{title}</Text>
        <Text size="caption" color="subtle" tabular>{`  ${count}`}</Text>
      </Button>
    </Box>
  )
}

/**
 * What a ref can do, as a menu under its row.
 *
 * The order is the one an IDE's branch popup uses: move there first, then
 * make something from it, then relate it to the current branch, then manage
 * it — with every destructive entry last, in the danger ink. Labels name the
 * refs involved ("Merge into main…"), so a press is never a guess.
 */
function menuFor(ctx: Ctx, $: EngineInterface, key: string): El | null {
  const refs = ctx.snapshot.refs
  const head = ctx.snapshot.status?.head
  const currentBranch = head?.kind === 'branch' ? head.branch : null
  const busy = ctx.activity.running !== null
  const copy = (text: string) => () => void copyText($, text, 'desktop')
  const done = (run: () => unknown) => () => {
    void selectBranch($, null)
    void run()
  }

  if (key.startsWith('local:')) {
    const name = key.slice(6)
    const branch = refs?.local.find(item => item.name === name)
    if (!branch) return null
    const isCurrent = branch.isCurrent
    const elsewhere = branch.worktreePath !== null && !isCurrent
    const remote = branch.upstreamShort?.split('/')[0] ?? refs?.remoteConfigs[0]?.name ?? 'origin'
    const groups: MenuItem[][] = [
      isCurrent
        ? []
        : elsewhere
          ? [{ key: 'ba-wt', icon: 'worktree', label: t(ctx, 'brElsewhere'), onPress: done(() => setTab($, 'worktrees')) }]
          : [{ key: 'ba-switch', icon: 'switch', label: t(ctx, 'brCheckout'), isDisabled: busy, onPress: done(() => switchToBranch($, name)) }],
      [
        { key: 'ba-new', icon: 'plus', label: t(ctx, 'brNewFromHere'), onPress: done(() => openDialog($, { kind: 'newBranch', startPoint: name, switchTo: true })) },
        { key: 'ba-tag', icon: 'tag', label: t(ctx, 'newTag'), onPress: done(() => openDialog($, { kind: 'newTag', target: name })) },
        { key: 'ba-log', icon: 'clock', label: t(ctx, 'brShowHistory'), onPress: done(() => showRefHistory($, name)) },
      ],
      currentBranch !== null && !isCurrent
        ? [
            { key: 'ba-compare', icon: 'compare', label: t(ctx, 'brCompareWith', { current: currentBranch }), onPress: done(() => openDialog($, { kind: 'compare', from: currentBranch, to: name })) },
            { key: 'ba-merge', icon: 'merge', label: t(ctx, 'brMergeInto', { current: currentBranch }), isDisabled: busy, onPress: done(() => openDialog($, { kind: 'merge', source: name })) },
            { key: 'ba-rebase', icon: 'rebase', label: t(ctx, 'brRebaseOnto', { current: currentBranch }), isDisabled: busy, onPress: done(() => openDialog($, { kind: 'rebase', onto: name })) },
          ]
        : [],
      [
        {
          key: 'ba-push',
          icon: 'arrow-up',
          label: t(ctx, 'brPushBranch'),
          hint: branch.upstreamShort ?? undefined,
          onPress: done(() =>
            openDialog($, {
              kind: 'push',
              branch: name,
              remote,
              remoteBranch: branch.upstreamShort ? branch.upstreamShort.slice(remote.length + 1) : name,
              setUpstream: branch.upstreamShort === null,
            }),
          ),
        },
        { key: 'ba-upstream', icon: 'link', label: t(ctx, 'brUpstream'), hint: branch.upstreamShort ?? undefined, onPress: done(() => openDialog($, { kind: 'setUpstream', branch: name })) },
        { key: 'ba-rename', icon: 'edit', label: t(ctx, 'brRename'), onPress: done(() => openDialog($, { kind: 'renameBranch', branch: name })) },
        { key: 'ba-copy', icon: 'copy', label: t(ctx, 'copyName'), onPress: done(copy(name)) },
      ],
      isCurrent ? [] : [{ key: 'ba-delete', icon: 'trash', label: t(ctx, 'brDelete'), isDanger: true, onPress: done(() => openDialog($, { kind: 'deleteBranch', branch: name })) }],
    ]
    return <Menu el={ctx.el} key={`ap-${key}`} groups={groups} />
  }

  if (key.startsWith('remote:')) {
    const short = key.slice(7)
    const slash = short.indexOf('/')
    const remote = short.slice(0, slash)
    const name = short.slice(slash + 1)
    const exists = refs?.local.some(item => item.name === name) === true
    const groups: MenuItem[][] = [
      [
        exists
          ? { key: 'ra-new', icon: 'plus', label: t(ctx, 'brNewFromRemote'), onPress: done(() => openDialog($, { kind: 'newBranch', startPoint: short, switchTo: true })) }
          : { key: 'ra-track', icon: 'switch', label: t(ctx, 'brTrack'), hint: name, isDisabled: busy, onPress: done(() => trackRemote($, short)) },
        { key: 'ra-detach', icon: 'commit', label: t(ctx, 'brCheckoutDetached'), isDisabled: busy, onPress: done(() => checkoutDetached($, short)) },
        { key: 'ra-log', icon: 'clock', label: t(ctx, 'brShowHistory'), onPress: done(() => showRefHistory($, short)) },
      ],
      currentBranch !== null
        ? [
            { key: 'ra-compare', icon: 'compare', label: t(ctx, 'brCompareWith', { current: currentBranch }), onPress: done(() => openDialog($, { kind: 'compare', from: currentBranch, to: short })) },
            { key: 'ra-merge', icon: 'merge', label: t(ctx, 'brMergeInto', { current: currentBranch }), isDisabled: busy, onPress: done(() => openDialog($, { kind: 'merge', source: short })) },
            { key: 'ra-rebase', icon: 'rebase', label: t(ctx, 'brRebaseOnto', { current: currentBranch }), isDisabled: busy, onPress: done(() => openDialog($, { kind: 'rebase', onto: short })) },
          ]
        : [],
      [
        { key: 'ra-fetch', icon: 'cloud', label: t(ctx, 'brFetchRemote', { name: remote }), isDisabled: busy, onPress: done(() => fetchRemote($, remote)) },
        { key: 'ra-copy', icon: 'copy', label: t(ctx, 'copyName'), onPress: done(copy(short)) },
      ],
      [{ key: 'ra-delete', icon: 'trash', label: t(ctx, 'brDeleteRemote'), isDanger: true, onPress: done(() => openDialog($, { kind: 'deleteRemoteBranch', remote, branch: name })) }],
    ]
    return <Menu el={ctx.el} key={`ap-${key}`} groups={groups} />
  }

  if (key.startsWith('tag:')) {
    const name = key.slice(4)
    const groups: MenuItem[][] = [
      [
        { key: 'ta-detach', icon: 'commit', label: t(ctx, 'brCheckoutDetached'), isDisabled: busy, onPress: done(() => checkoutDetached($, name)) },
        { key: 'ta-new', icon: 'plus', label: t(ctx, 'brNewFromRemote'), onPress: done(() => openDialog($, { kind: 'newBranch', startPoint: name, switchTo: true })) },
        { key: 'ta-log', icon: 'clock', label: t(ctx, 'brShowHistory'), onPress: done(() => showRefHistory($, name)) },
      ],
      [
        { key: 'ta-push', icon: 'arrow-up', label: t(ctx, 'brPushTag'), onPress: done(() => openDialog($, { kind: 'pushTag', name })) },
        { key: 'ta-copy', icon: 'copy', label: t(ctx, 'copyName'), onPress: done(copy(name)) },
      ],
      [{ key: 'ta-delete', icon: 'trash', label: t(ctx, 'brDeleteTag'), isDanger: true, onPress: done(() => openDialog($, { kind: 'deleteTag', name })) }],
    ]
    return <Menu el={ctx.el} key={`ap-${key}`} groups={groups} />
  }

  return null
}

/**
 * One ref. The whole name opens its menu, and so does the `⋯` at the end of
 * the row — the affordance a right-click would have been, had the host given
 * pane rows one.
 */
function refRow(
  ctx: Ctx,
  $: EngineInterface,
  props: { key: string; name: string; glyph: IconName; isCurrent?: boolean; tone?: string; meta: El[] },
): El {
  const { Box, Button, Text } = ctx.el
  const open = ctx.ui.selection.branchKey === props.key
  return (
    <Box flexDirection="column" key={props.key}>
      <RowSurface el={ctx.el} key={`rs-${props.key}`} isSelected={open}>
        {Icon(ctx.el, props.isCurrent ? 'circle-check' : props.glyph, props.isCurrent ? INK.accent : INK.muted, 13)}
        <Box flexGrow={1} flexShrink={1}>
          <Button key={props.key} label={props.name} plain onPress={() => selectBranch($, props.key)}>
            <Text size="caption" mono color={props.tone ?? (props.isCurrent ? 'text' : undefined)} weight={props.isCurrent ? 'semibold' : 'regular'} wrap="truncate-middle">
              {props.name}
            </Text>
          </Button>
        </Box>
        <Box flexDirection="row" columnGap="sm" alignItems="center" flexShrink={0}>{props.meta}</Box>
        <Glyph el={ctx.el} key={`more:${props.key}`} glyph="⋯" label={t(ctx, 'moreActions')} onPress={() => void selectBranch($, props.key)} />
      </RowSurface>
      {open && menuFor(ctx, $, props.key)}
    </Box>
  )
}

function localRow(ctx: Ctx, $: EngineInterface, branch: LocalBranch, merged: Set<string>): El {
  const { Text } = ctx.el
  const meta: El[] = []
  if (branch.upstreamShort) {
    if (branch.upstreamGone) {
      meta.push(<Text key="m-gone" color="warning" size="caption">{t(ctx, 'gone')}</Text>)
    } else {
      // Only when there is something to sync: ↑0 ↓0 on every row is noise.
      if (branch.ahead > 0) meta.push(<Figure el={ctx.el} key="m-ahead" icon="arrow-up" text={String(branch.ahead)} tone={INK.added} />)
      if (branch.behind > 0) meta.push(<Figure el={ctx.el} key="m-behind" icon="arrow-down" text={String(branch.behind)} tone={INK.renamed} />)
    }
  }
  if (branch.isCurrent) meta.unshift(<Text key="m-cur" color="subtle" size="caption">{t(ctx, 'badgeCurrent')}</Text>)
  if (!branch.isCurrent && merged.has(branch.name)) meta.push(<Text key="m-merged" color="success" size="caption">{t(ctx, 'badgeMerged')}</Text>)
  if (branch.worktreePath !== null) meta.push(<Text key="m-wt" color="subtle" size="caption">{t(ctx, 'badgeWorktree')}</Text>)
  if (ctx.columns >= 70) meta.push(<Text key="m-time" color="subtle" size="caption">{relativeTime(branch.updatedAt, Date.now())}</Text>)
  return refRow(ctx, $, { key: `local:${branch.name}`, name: branch.name, glyph: 'branch', isCurrent: branch.isCurrent, meta })
}

function remoteRow(ctx: Ctx, $: EngineInterface, branch: RemoteBranch): El {
  const { Text } = ctx.el
  const meta: El[] = ctx.columns >= 70 ? [<Text key="m-time" color="subtle" size="caption">{relativeTime(branch.updatedAt, Date.now())}</Text>] : []
  return refRow(ctx, $, { key: `remote:${branch.short}`, name: branch.name, glyph: 'cloud', meta })
}

function tagRow(ctx: Ctx, $: EngineInterface, tag: TagInfo): El {
  const { Text } = ctx.el
  const meta: El[] = [<Text key="m-oid" color="subtle" size="caption" mono>{tag.commitOid.slice(0, 7)}</Text>]
  return refRow(ctx, $, { key: `tag:${tag.name}`, name: tag.name, glyph: 'tag', meta })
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

/** The result of a comparison: the two refs, how far apart, which files differ. */
function compareView(ctx: Ctx, $: EngineInterface): El | null {
  const compare = ctx.detail.compare
  if (!compare) return null
  const { Box, Text, Button } = ctx.el
  return (
    <Panel el={ctx.el} key="compare">
      <Box flexDirection="row" alignItems="center" columnGap="xs">
        {Icon(ctx.el, 'compare', INK.accent, 14)}
        <Text size="caption" mono weight="semibold" wrap="truncate-middle">{`${compare.from}  ↔  ${compare.to}`}</Text>
        <Box flexGrow={1} />
        <Figure el={ctx.el} key="c-a" icon="arrow-up" text={String(compare.ahead)} tone={INK.added} />
        <Figure el={ctx.el} key="c-b" icon="arrow-down" text={String(compare.behind)} tone={INK.renamed} />
        <Box key="c-close-slot" paddingX="xs" hover={{ backgroundColor: INK.hover }}>
          <Button key="compare-close" plain onPress={() => void closeCompare($)}>
            <Text size="caption" color="subtle">{t(ctx, 'closeCompare')}</Text>
          </Button>
        </Box>
      </Box>
      <Section el={ctx.el} key="compare-h" title={t(ctx, 'files')} icon="file" count={compare.files.length} />
      <Box flexDirection="column">
        {compare.files.slice(0, 80).map((file, index) => {
          const slash = file.path.lastIndexOf('/')
          return (
            <Box key={`cf-${index}`} flexDirection="row" alignItems="center" columnGap="sm" paddingX="xs">
              <Box flexGrow={1} flexShrink={1}>
                <Text size="caption" wrap="truncate-middle">
                  {slash === -1 ? file.path : file.path.slice(slash + 1)}
                  {slash === -1 ? null : <Text color="subtle">{`  ${file.path.slice(0, slash)}`}</Text>}
                </Text>
              </Box>
              {file.isBinary
                ? <Text color="subtle" size="caption">binary</Text>
                : (
                    <Box flexDirection="row" columnGap="xs" flexShrink={0}>
                      <Text color="diffAdded" size="caption" tabular>+{file.additions}</Text>
                      <Text color="diffRemoved" size="caption" tabular>−{file.deletions}</Text>
                    </Box>
                  )}
            </Box>
          )
        })}
        {compare.files.length > 80 && <Text color="subtle" size="caption">{t(ctx, 'moreCount', { n: compare.files.length - 80 })}</Text>}
      </Box>
    </Panel>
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

      {ctx.detail.compare && compareView(ctx, $)}

      {local.length + tags.length === 0 && remoteNames.length === 0 && (
        <Empty el={ctx.el} key="no-refs" icon="branch" title={t(ctx, 'noRefs')} />
      )}
    </Box>
  )
}