import type { EngineInterface } from 'claude-code'
import type { Ctx, El } from './ctx.ts'
import { Figure, Icon, RowSurface, Rule } from './kit.tsx'
import { INK, checkbox } from './icons.ts'
import type { IconName } from './icons.ts'
import { closeDialog, confirmDialog, setCommitMessage, setField, setFlag, setPref } from '../actions.ts'
import type { GitDialog } from '../../types/index.js'

type Choice = { value: string; label: string }
type Field = { name: string; label: string; placeholder?: string; rows?: number; options?: Choice[] }
type Flag = { name: string; label: string }
type Spec = {
  title: string
  icon: IconName
  /** The refs, paths or counts this acts on — data, not explanation. */
  meta?: string
  /** What cannot be undone. Kept for every irreversible operation. */
  warning?: string
  fields: Field[]
  flags: Flag[]
  confirm: string
  isDestructive?: boolean
}

const STRATEGIES: Choice[] = [
  { value: 'ff-only', label: 'Fast-forward only' },
  { value: 'merge', label: 'Merge' },
  { value: 'rebase', label: 'Rebase' },
]

function specFor(ctx: Ctx, dialog: GitDialog): Spec {
  const remotes = ctx.snapshot.refs?.remoteConfigs.map(remote => remote.name) ?? []
  const defaultRemote = remotes[0] ?? 'origin'
  switch (dialog.kind) {
    case 'newBranch':
      return {
        title: 'New branch',
        icon: 'branch',
        meta: `from ${dialog.startPoint}`,
        fields: [{ name: 'name', label: 'Branch name', placeholder: 'feature/short-name' }],
        flags: [
          { name: 'switchTo', label: 'Switch to it after creating' },
          { name: 'track', label: 'Track the start point' },
        ],
        confirm: 'Create branch',
      }
    case 'renameBranch':
      return {
        title: 'Rename branch',
        icon: 'branch',
        meta: dialog.branch,
        fields: [{ name: 'name', label: 'New name' }],
        flags: [],
        confirm: 'Rename',
      }
    case 'deleteBranch':
      return {
        title: 'Delete local branch',
        icon: 'trash',
        meta: dialog.branch,
        warning: 'The local ref is removed. Git refuses when the branch is not merged, so unmerged commits are not lost.',
        fields: [],
        flags: [],
        confirm: 'Delete branch',
        isDestructive: true,
      }
    case 'deleteRemoteBranch':
      return {
        title: 'Delete branch on remote',
        icon: 'cloud',
        meta: `${dialog.remote}/${dialog.branch}`,
        warning: 'This changes a shared remote: everyone fetching it sees the branch disappear. Nothing is force-pushed.',
        fields: [],
        flags: [],
        confirm: `Delete on ${dialog.remote}`,
        isDestructive: true,
      }
    case 'newTag':
      return {
        title: 'New tag',
        icon: 'tag',
        meta: `at ${dialog.target.slice(0, 12)}`,
        fields: [
          { name: 'name', label: 'Tag name', placeholder: 'v1.2.0' },
          { name: 'message', label: 'Annotation message', rows: 2 },
        ],
        flags: [{ name: 'annotated', label: 'Annotated tag' }],
        confirm: 'Create tag',
      }
    case 'deleteTag':
      return {
        title: 'Delete local tag',
        icon: 'trash',
        meta: `${dialog.name} — a tag already pushed stays on the remote`,
        fields: [],
        flags: [],
        confirm: 'Delete tag',
        isDestructive: true,
      }
    case 'pushTag':
      return {
        title: 'Push tag',
        icon: 'cloud',
        meta: dialog.name,
        fields: [{ name: 'remote', label: 'Remote', placeholder: defaultRemote }],
        flags: [],
        confirm: 'Push tag',
      }
    case 'push':
      return {
        title: 'Push branch',
        icon: 'arrow-up',
        meta: `refs/heads/${dialog.branch} → ${dialog.remote}/refs/heads/${dialog.remoteBranch}`,
        warning: 'Never a force push: Git refuses if the remote has commits this branch does not.',
        fields: [
          { name: 'remote', label: 'Remote', placeholder: dialog.remote },
          { name: 'remoteBranch', label: 'Remote branch', placeholder: dialog.remoteBranch },
        ],
        flags: [{ name: 'setUpstream', label: 'Set as upstream after pushing' }],
        confirm: 'Push',
      }
    case 'pull':
      return {
        title: 'Pull',
        icon: 'arrow-down',
        meta: `${dialog.remote}/${dialog.branch}`,
        fields: [{ name: 'strategy', label: 'Strategy', options: STRATEGIES }],
        flags: [],
        confirm: 'Pull',
      }
    case 'merge':
      return {
        title: 'Merge into current branch',
        icon: 'merge',
        meta: dialog.source,
        warning: 'Conflicts stay in the working tree for you to resolve; nothing is resolved automatically.',
        fields: [
          {
            name: 'strategy',
            label: 'Strategy',
            options: [
              { value: 'default', label: 'Git default' },
              { value: 'ff-only', label: 'Fast-forward only' },
              { value: 'no-ff', label: 'Always a merge commit' },
            ],
          },
        ],
        flags: [],
        confirm: 'Merge',
      }
    case 'rebase':
      return {
        title: 'Rebase current branch',
        icon: 'commit',
        meta: `onto ${dialog.onto}`,
        warning: 'This rewrites the current branch’s commits. If it is already pushed, the branch diverges from the remote — this panel never force-pushes.',
        fields: [],
        flags: [],
        confirm: 'Rebase',
        isDestructive: true,
      }
    case 'cherryPick':
      return {
        title: `Cherry-pick ${dialog.oids.length} commit${dialog.oids.length === 1 ? '' : 's'}`,
        icon: 'commit',
        meta: dialog.oids.map(oid => oid.slice(0, 8)).join(', '),
        fields: [{ name: 'mainline', label: 'Mainline parent (merge commits only)', placeholder: '1' }],
        flags: [],
        confirm: 'Cherry-pick',
      }
    case 'revert':
      return {
        title: `Revert ${dialog.oids.length} commit${dialog.oids.length === 1 ? '' : 's'}`,
        icon: 'commit',
        meta: dialog.oids.map(oid => oid.slice(0, 8)).join(', '),
        fields: [{ name: 'mainline', label: 'Mainline parent (merge commits only)', placeholder: '1' }],
        flags: [],
        confirm: 'Revert',
      }
    case 'stashPush':
      return {
        title: 'Stash uncommitted changes',
        icon: 'stash',
        meta: 'working tree and index',
        fields: [{ name: 'message', label: 'Message (optional)' }],
        flags: [{ name: 'includeUntracked', label: 'Include untracked files' }],
        confirm: 'Stash',
      }
    case 'stashApply':
      return {
        title: dialog.pop ? 'Pop stash entry' : 'Apply stash entry',
        icon: 'stash',
        meta: dialog.pop ? 'applies, then removes the entry when it applies cleanly' : 'applies and keeps the entry',
        warning: 'This changes the working tree. Conflicts stay for you to resolve.',
        fields: [],
        flags: [],
        confirm: dialog.pop ? 'Pop' : 'Apply',
      }
    case 'stashDrop':
      return {
        title: 'Drop stash entry',
        icon: 'trash',
        meta: `${dialog.selector} · ${dialog.oid.slice(0, 12)}`,
        warning: 'The entry is deleted. Recovering it afterwards needs the reflog or fsck. The selector is re-checked against this object first.',
        fields: [],
        flags: [],
        confirm: 'Drop entry',
        isDestructive: true,
      }
    case 'discard':
      return {
        title: `Discard changes in ${dialog.paths.length} file${dialog.paths.length === 1 ? '' : 's'}`,
        icon: 'trash',
        meta: dialog.paths.slice(0, 6).join('\n') + (dialog.paths.length > 6 ? `\n+${dialog.paths.length - 6} more` : ''),
        warning: 'Restores these files from the index. Unstaged edits in them are lost and cannot be undone. Staged content and untracked files are untouched.',
        fields: [],
        flags: [],
        confirm: 'Discard changes',
        isDestructive: true,
      }
    case 'newWorktree':
      return {
        title: 'Add worktree',
        icon: 'worktree',
        meta: `from ${dialog.startPoint.slice(0, 12)} — this session stays where it is`,
        fields: [
          { name: 'path', label: 'Absolute path', placeholder: '/path/to/repo-feature' },
          { name: 'branch', label: 'New branch name (blank checks out the start point)' },
        ],
        flags: [],
        confirm: 'Add worktree',
      }
    case 'removeWorktree':
      return {
        title: 'Remove worktree',
        icon: 'trash',
        meta: dialog.path,
        warning: 'Git refuses to remove a worktree with local changes; this panel never forces it.',
        fields: [],
        flags: [],
        confirm: 'Remove worktree',
        isDestructive: true,
      }
    case 'setUpstream':
      return {
        title: 'Set upstream',
        icon: 'cloud',
        meta: dialog.branch,
        fields: [{ name: 'upstream', label: 'Upstream ref (blank unsets it)', placeholder: 'origin/main' }],
        flags: [],
        confirm: 'Set upstream',
      }
    case 'compare':
      return {
        title: 'Compare branches',
        icon: 'merge',
        meta: `${dialog.from} → ${dialog.to}`,
        fields: [],
        flags: [],
        confirm: 'Compare',
      }
    case 'amend':
      return {
        title: 'Amend the last commit',
        icon: 'commit',
        meta: 'current index and the message below',
        warning: 'This rewrites the last commit. If it is already pushed, the branch diverges from the remote.',
        fields: [],
        flags: [],
        confirm: 'Amend commit',
        isDestructive: true,
      }
    case 'settings':
      return {
        title: 'Panel settings',
        icon: 'settings',
        fields: [],
        flags: [],
        confirm: 'Done',
      }
  }
}

/** One setting: a label, and a picker that shows the value in force. */
function settingRow(ctx: Ctx, props: { key: string; label: string; value: string; options: Choice[]; onPick: (value: string) => void }): El {
  const { Select } = ctx.el
  return (
    <Select
      key={props.key}
      label={props.label}
      options={props.options}
      value={props.value}
      onSelect={value => props.onPick(value)}
    />
  )
}

function settingsBody(ctx: Ctx, $: EngineInterface): El {
  const { Box, Text } = ctx.el
  const p = ctx.prefs
  return (
    <Box flexDirection="column" rowGap="xs">
      {settingRow(ctx, {
        key: 'set-hooks',
        label: 'Repository hooks',
        value: p.repoHooks,
        options: [
          { value: 'repo', label: 'Run them' },
          { value: 'host', label: 'Host policy (off)' },
        ],
        onPick: value => void setPref($, 'repoHooks', value),
      })}
      <Text color="subtle" size="caption" wrap="wrap">
        The host runs Git with repository hooks disabled. “Run them” restores your repository’s own hooks, as Git does in a terminal.
      </Text>
      {settingRow(ctx, {
        key: 'set-refresh',
        label: 'Refresh',
        value: p.autoRefresh,
        options: [
          { value: 'turn', label: 'After each turn' },
          { value: 'tool', label: 'After each tool call' },
          { value: 'off', label: 'Manual only' },
        ],
        onPick: value => void setPref($, 'autoRefresh', value),
      })}
      {settingRow(ctx, {
        key: 'set-fetch',
        label: 'Fetch when idle',
        value: p.autoFetch ? 'on' : 'off',
        options: [
          { value: 'off', label: 'Off' },
          { value: 'on', label: 'Every 5 minutes' },
        ],
        onPick: value => void setPref($, 'autoFetch', value === 'on'),
      })}
      {settingRow(ctx, {
        key: 'set-open',
        label: 'Open at session start',
        value: p.openOnStart ? 'on' : 'off',
        options: [
          { value: 'off', label: 'Off' },
          { value: 'on', label: 'On' },
        ],
        onPick: value => void setPref($, 'openOnStart', value === 'on'),
      })}
      {settingRow(ctx, {
        key: 'set-page',
        label: 'History page size',
        value: String(p.pageSize),
        options: [60, 120, 250].map(size => ({ value: String(size), label: `${size} commits` })),
        onPick: value => void setPref($, 'pageSize', Number(value)),
      })}
    </Box>
  )
}

/** A flag as a real checkbox row: drawn box, pressable label, one hit area. */
function flagRow(ctx: Ctx, $: EngineInterface, flag: Flag): El {
  const { Text, Button, Svg } = ctx.el
  const on = ctx.draft.flags[flag.name] === true
  return (
    <RowSurface el={ctx.el} key={`fr-${flag.name}`} isSelected={false}>
      <Svg source={checkbox(on, on ? INK.accent : INK.muted, 14)} alt={on ? 'checked' : 'unchecked'} width={14} height={14} />
      <Button key={`dlg-flag-${flag.name}`} plain onPress={() => setFlag($, flag.name, !on)}>
        <Text size="caption" color={on ? 'text' : 'subtle'}>{flag.label}</Text>
      </Button>
    </RowSurface>
  )
}

function fieldControl(ctx: Ctx, $: EngineInterface, field: Field): El {
  const { Input, Select } = ctx.el
  if (field.options) {
    return (
      <Select
        key={`dlg-${field.name}`}
        label={field.label}
        options={field.options}
        value={ctx.draft.fields[field.name] ?? field.options[0]?.value ?? ''}
        onSelect={value => void setField($, field.name, value)}
      />
    )
  }
  return (
    <Input
      key={`dlg-${field.name}`}
      label={field.label}
      rows={field.rows}
      value={ctx.draft.fields[field.name] ?? ''}
      placeholder={field.placeholder}
      onInput={value => void setField($, field.name, value)}
      onSubmit={() => void confirmDialog($)}
    />
  )
}

export function dialogView(ctx: Ctx, $: EngineInterface): El {
  const { Box, Text, Button, Input } = ctx.el
  const dialog = ctx.ui.dialog
  if (dialog === null) return <Box />
  const spec = specFor(ctx, dialog)
  const busy = ctx.activity.running !== null
  const isSettings = dialog.kind === 'settings'

  return (
    <Box flexDirection="column" rowGap="sm" paddingX="sm" paddingY="sm" backgroundColor={INK.field}>
      <Box flexDirection="row" alignItems="center" columnGap="xs" paddingY="xs">
        {Icon(ctx.el, spec.icon, spec.isDestructive ? INK.danger : INK.accent, 14)}
        <Text weight="semibold" color={spec.isDestructive ? 'warning' : undefined} wrap="truncate-end">{spec.title}</Text>
        <Box flexGrow={1} />
        {busy && <Figure el={ctx.el} key="dlg-busy" icon="refresh" text={`${ctx.activity.running}…`} tone={INK.changed} />}
      </Box>

      {spec.meta && <Text color="subtle" size="caption" mono wrap="wrap">{spec.meta}</Text>}
      {spec.warning && (
        <Box flexDirection="row" columnGap="xs" alignItems="flex-start">
          {Icon(ctx.el, 'alert', INK.changed, 13)}
          <Box flexGrow={1}><Text color="warning" size="caption" wrap="wrap">{spec.warning}</Text></Box>
        </Box>
      )}

      {isSettings && settingsBody(ctx, $)}
      {spec.fields.map(field => fieldControl(ctx, $, field))}
      {spec.flags.length > 0 && <Box flexDirection="column">{spec.flags.map(flag => flagRow(ctx, $, flag))}</Box>}
      {dialog.kind === 'amend' && (
        <Input
          key="dlg-amend-message"
          label="Commit message"
          rows={3}
          value={ctx.draft.commitMessage}
          onInput={value => void setCommitMessage($, value)}
          onSubmit={() => void confirmDialog($)}
        />
      )}

      {Rule(ctx.el, 'dlg-rule')}
      <Box flexDirection="row" columnGap="sm" alignItems="center">
        {!isSettings && <Button key="dlg-confirm" label={spec.confirm} variant="primary" dimColor={busy} onPress={() => confirmDialog($)} />}
        <Button key="dlg-cancel" label={isSettings ? 'Done' : 'Cancel'} role="dismiss" onPress={() => closeDialog($)} />
      </Box>
    </Box>
  )
}