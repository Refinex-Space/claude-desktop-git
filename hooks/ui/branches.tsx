import type { EngineInterface } from 'claude-code'
import type { Ctx, El } from './ctx.ts'
import { relativeTime } from './ctx.ts'
import { checkoutDetached, fetchRemote, openDialog, selectBranch, setFilter, setTab, switchToBranch, toggleGroup, trackRemote } from '../actions.ts'
import type { LocalBranch, RemoteBranch, TagInfo } from '../../src/git/types.ts'

const MAX_ROWS = 120

function groupHeader(ctx: Ctx, $: EngineInterface, key: string, title: string, count: number): El {
  const { Box, Text, Button } = ctx.el
  const collapsed = ctx.ui.collapsed.includes(key)
  return (
    <Box flexDirection="row" alignItems="center" columnGap={1}>
      <Button key={`grp-${key}`} plain onPress={() => toggleGroup($, key)}>
        <Text color="subtle">{collapsed ? '▸ ' : '▾ '}</Text>
        <Text size="caption" weight="semibold">{title}</Text>
        <Text size="caption" dimColor> {count}</Text>
      </Button>
    </Box>
  )
}

function branchActions(ctx: Ctx, $: EngineInterface, key: string): El {
  const { Box, Button } = ctx.el
  const refs = ctx.snapshot.refs
  const currentBranch = ctx.snapshot.status?.head.kind === 'branch' ? ctx.snapshot.status.head.branch : null
  const busy = ctx.activity.running !== null

  if (key.startsWith('local:')) {
    const name = key.slice(6)
    const branch = refs?.local.find(item => item.name === name)
    if (!branch) return <Box />
    const isCurrent = branch.isCurrent
    return (
      <Box flexDirection="row" columnGap={1} flexWrap="wrap" paddingX={2}>
        {!isCurrent && (
          <Button key="ba-switch" label="Switch" variant="primary" dimColor={busy || branch.worktreePath !== null} onPress={() => switchToBranch($, name)} />
        )}
        <Button key="ba-new" label="New from here…" onPress={() => openDialog($, { kind: 'newBranch', startPoint: name, switchTo: true })} />
        {!isCurrent && <Button key="ba-merge" label="Merge into current…" dimColor={currentBranch === null} onPress={() => openDialog($, { kind: 'merge', source: name })} />}
        {!isCurrent && <Button key="ba-rebase" label="Rebase onto…" dimColor={busy} onPress={() => openDialog($, { kind: 'rebase', onto: name })} />}
        <Button key="ba-upstream" label="Upstream…" onPress={() => openDialog($, { kind: 'setUpstream', branch: name })} />
        <Button key="ba-rename" label="Rename…" onPress={() => openDialog($, { kind: 'renameBranch', branch: name })} />
        {!isCurrent && <Button key="ba-delete" label="Delete…" onPress={() => openDialog($, { kind: 'deleteBranch', branch: name })} />}
        {currentBranch !== null && !isCurrent && (
          <Button key="ba-compare" label="Compare" onPress={() => openDialog($, { kind: 'compare', from: currentBranch, to: name })} />
        )}
        {branch.worktreePath !== null && <Button key="ba-wt" plain label="Open Worktrees tab" onPress={() => setTab($, 'worktrees')} />}
      </Box>
    )
  }

  if (key.startsWith('remote:')) {
    const short = key.slice(7)
    const slash = short.indexOf('/')
    const remote = short.slice(0, slash)
    const name = short.slice(slash + 1)
    const exists = refs?.local.some(item => item.name === name) === true
    return (
      <Box flexDirection="row" columnGap={1} flexWrap="wrap" paddingX={2}>
        {!exists && <Button key="ra-track" label="Create local branch" variant="primary" onPress={() => trackRemote($, short)} />}
        <Button key="ra-new" label="New branch from here…" onPress={() => openDialog($, { kind: 'newBranch', startPoint: short, switchTo: true })} />
        <Button key="ra-merge" label="Merge into current…" onPress={() => openDialog($, { kind: 'merge', source: short })} />
        <Button key="ra-rebase" label="Rebase onto…" onPress={() => openDialog($, { kind: 'rebase', onto: short })} />
        <Button key="ra-fetch" label={`Fetch ${remote}`} onPress={() => fetchRemote($, remote)} />
        <Button key="ra-delete" label="Delete on remote…" onPress={() => openDialog($, { kind: 'deleteRemoteBranch', remote, branch: name })} />
      </Box>
    )
  }

  if (key.startsWith('tag:')) {
    const name = key.slice(4)
    return (
      <Box flexDirection="row" columnGap={1} flexWrap="wrap" paddingX={2}>
        <Button key="ta-new" label="New branch from here…" onPress={() => openDialog($, { kind: 'newBranch', startPoint: name, switchTo: true })} />
        <Button key="ta-detach" label="Checkout (detached)" onPress={() => checkoutDetached($, name)} />
        <Button key="ta-push" label="Push tag…" onPress={() => openDialog($, { kind: 'pushTag', name })} />
        <Button key="ta-delete" label="Delete tag…" onPress={() => openDialog($, { kind: 'deleteTag', name })} />
      </Box>
    )
  }

  return <Box />
}

function localRow(ctx: Ctx, $: EngineInterface, branch: LocalBranch, merged: Set<string>): El {
  const { Box, Button, Text } = ctx.el
  const key = `local:${branch.name}`
  const selected = ctx.ui.selection.branchKey === key
  const now = Date.now()
  return (
    <Box flexDirection="column" key={key}>
      <Button key={key} plain onPress={() => selectBranch($, key)}>
        <Text color={selected ? 'claude' : 'subtle'}>{selected ? '▸ ' : '  '}</Text>
        <Text color={branch.isCurrent ? 'claude' : undefined} weight={branch.isCurrent ? 'semibold' : undefined} wrap="truncate-end">
          {branch.name}
        </Text>
        {branch.upstreamShort && (
          <Text dimColor size="caption">
            {' '}{branch.upstreamGone ? '⚠ gone' : `↑${branch.ahead} ↓${branch.behind}`}
          </Text>
        )}
        {!branch.isCurrent && merged.has(branch.name) && <Text color="success" size="caption"> merged</Text>}
        {branch.worktreePath !== null && <Text color="ide" size="caption"> worktree</Text>}
        {ctx.columns >= 70 && <Text dimColor size="caption"> {relativeTime(branch.updatedAt, now)}</Text>}
      </Button>
      {selected && branchActions(ctx, $, key)}
    </Box>
  )
}

function remoteRow(ctx: Ctx, $: EngineInterface, branch: RemoteBranch): El {
  const { Box, Button, Text } = ctx.el
  const key = `remote:${branch.short}`
  const selected = ctx.ui.selection.branchKey === key
  return (
    <Box flexDirection="column" key={key}>
      <Button key={key} plain onPress={() => selectBranch($, key)}>
        <Text color={selected ? 'claude' : 'subtle'}>{selected ? '▸ ' : '  '}</Text>
        <Text wrap="truncate-end">{branch.name}</Text>
        {ctx.columns >= 70 && <Text dimColor size="caption"> {relativeTime(branch.updatedAt, Date.now())}</Text>}
      </Button>
      {selected && branchActions(ctx, $, key)}
    </Box>
  )
}

function tagRow(ctx: Ctx, $: EngineInterface, tag: TagInfo): El {
  const { Box, Button, Text } = ctx.el
  const key = `tag:${tag.name}`
  const selected = ctx.ui.selection.branchKey === key
  return (
    <Box flexDirection="column" key={key}>
      <Button key={key} plain onPress={() => selectBranch($, key)}>
        <Text color={selected ? 'claude' : 'subtle'}>{selected ? '▸ ' : '  '}</Text>
        <Text color="remember" wrap="truncate-end">{tag.name}</Text>
        {tag.isAnnotated && <Text dimColor size="caption"> annotated</Text>}
        <Text dimColor size="caption"> {tag.commitOid.slice(0, 7)}</Text>
      </Button>
      {selected && branchActions(ctx, $, key)}
    </Box>
  )
}

export function branchesView(ctx: Ctx, $: EngineInterface): El {
  const { Box, Text, Input, Button } = ctx.el
  const refs = ctx.snapshot.refs
  if (!refs) return <Text dimColor size="caption">Loading refs…</Text>

  const filter = ctx.ui.filters.branches.toLowerCase()
  const match = (name: string) => filter === '' || name.toLowerCase().includes(filter)
  const merged = new Set(refs.mergedIntoHead)
  const head = ctx.snapshot.status?.head
  const startPoint = head?.kind === 'branch' ? head.branch : head?.kind === 'detached' ? head.oid : 'HEAD'

  const local = refs.local.filter(branch => match(branch.name))
  const tags = refs.tags.filter(tag => match(tag.name))
  const remoteNames = Object.keys(refs.remotes).sort()

  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="row" columnGap={1} alignItems="center" flexWrap="wrap">
        <Button key="br-new" label="New branch…" variant="primary" onPress={() => openDialog($, { kind: 'newBranch', startPoint, switchTo: true })} />
        <Button key="br-tag" label="New tag…" onPress={() => openDialog($, { kind: 'newTag', target: startPoint })} />
        <Text dimColor size="caption">
          {refs.lastFetchAt ? `last fetch ${relativeTime(Math.floor(refs.lastFetchAt / 1000), Date.now())}` : 'never fetched here'}
        </Text>
      </Box>
      <Input
        key="branch-filter"
        value={ctx.ui.filters.branches}
        placeholder="Search branches and tags"
        onInput={value => void setFilter($, 'branches', value)}
        onSubmit={value => void setFilter($, 'branches', value)}
      />

      {groupHeader(ctx, $, 'local', 'Local', local.length)}
      {!ctx.ui.collapsed.includes('local') && (
        <Box flexDirection="column">
          {local.length === 0 && <Text dimColor size="caption">No local branch matches.</Text>}
          {local.slice(0, MAX_ROWS).map(branch => localRow(ctx, $, branch, merged))}
          {local.length > MAX_ROWS && <Text dimColor size="caption">+{local.length - MAX_ROWS} more — refine the search</Text>}
        </Box>
      )}

      {remoteNames.map(remote => {
        const list = (refs.remotes[remote] ?? []).filter(branch => !branch.isRemoteHead && match(branch.short))
        const key = `remote:${remote}`
        return (
          <Box flexDirection="column" key={key}>
            {groupHeader(ctx, $, key, `Remote · ${remote}`, list.length)}
            {!ctx.ui.collapsed.includes(key) && (
              <Box flexDirection="column">
                {list.length === 0 && <Text dimColor size="caption">Nothing matches.</Text>}
                {list.slice(0, MAX_ROWS).map(branch => remoteRow(ctx, $, branch))}
                {list.length > MAX_ROWS && <Text dimColor size="caption">+{list.length - MAX_ROWS} more — refine the search</Text>}
              </Box>
            )}
          </Box>
        )
      })}

      {groupHeader(ctx, $, 'tags', 'Tags', tags.length)}
      {!ctx.ui.collapsed.includes('tags') && (
        <Box flexDirection="column">
          {tags.length === 0 && <Text dimColor size="caption">No tag matches.</Text>}
          {tags.slice(0, MAX_ROWS).map(tag => tagRow(ctx, $, tag))}
          {tags.length > MAX_ROWS && <Text dimColor size="caption">+{tags.length - MAX_ROWS} more — refine the search</Text>}
        </Box>
      )}

      {ctx.detail.compare && (
        <Box flexDirection="column" borderStyle="round" borderColor="ide" paddingX={1}>
          <Text size="caption" weight="medium">{ctx.detail.compare.from} → {ctx.detail.compare.to}</Text>
          <Text dimColor size="caption">ahead {ctx.detail.compare.ahead} · behind {ctx.detail.compare.behind} · {ctx.detail.compare.files.length} file(s) differ</Text>
          {ctx.detail.compare.files.slice(0, 40).map(file => (
            <Text mono size="caption" wrap="truncate-end">{file.path} +{file.additions} −{file.deletions}</Text>
          ))}
        </Box>
      )}
    </Box>
  )
}