import type { EngineInterface } from 'claude-code'
import type { Ctx, El } from './ctx.ts'
import { closeDialog, confirmDialog, setCommitMessage, setField, setFlag, setPref } from '../actions.ts'
import type { GitDialog } from '../../types/index.js'

type Field = { name: string; label: string; placeholder?: string; rows?: number }
type Flag = { name: string; label: string }
type Spec = { title: string; body: string; warning?: string; fields: Field[]; flags: Flag[]; confirm: string; isDestructive?: boolean }

function specFor(ctx: Ctx, _$: EngineInterface, dialog: GitDialog): Spec {
  const remotes = ctx.snapshot.refs?.remoteConfigs.map(remote => remote.name) ?? []
  const defaultRemote = remotes[0] ?? 'origin'
  switch (dialog.kind) {
    case 'newBranch':
      return {
        title: 'New branch',
        body: `From ${dialog.startPoint}.`,
        fields: [{ name: 'name', label: 'Branch name', placeholder: 'feature/short-name' }],
        flags: [
          { name: 'switchTo', label: 'Switch to it after creating' },
          { name: 'track', label: 'Track the start point (remote branches)' },
        ],
        confirm: 'Create branch',
      }
    case 'renameBranch':
      return {
        title: `Rename ${dialog.branch}`,
        body: 'The branch keeps its commits and its upstream.',
        fields: [{ name: 'name', label: 'New name' }],
        flags: [],
        confirm: 'Rename',
      }
    case 'deleteBranch':
      return {
        title: `Delete local branch ${dialog.branch}`,
        body: 'Git refuses to delete a branch that is not merged, so nothing unmerged is lost.',
        warning: 'The local ref is removed. Its commits stay reachable only through other refs or the reflog.',
        fields: [],
        flags: [],
        confirm: 'Delete branch',
        isDestructive: true,
      }
    case 'deleteRemoteBranch':
      return {
        title: `Delete ${dialog.branch} on ${dialog.remote}`,
        body: `This pushes a deletion to the remote ${dialog.remote}. Other people pulling this remote will see the branch disappear.`,
        warning: 'This changes a shared remote. Nothing is force-pushed, but the remote ref is removed.',
        fields: [],
        flags: [],
        confirm: `Delete on ${dialog.remote}`,
        isDestructive: true,
      }
    case 'newTag':
      return {
        title: 'New tag',
        body: `At ${dialog.target.slice(0, 12)}.`,
        fields: [
          { name: 'name', label: 'Tag name', placeholder: 'v1.2.0' },
          { name: 'message', label: 'Annotation message (annotated only)', rows: 2 },
        ],
        flags: [{ name: 'annotated', label: 'Annotated tag' }],
        confirm: 'Create tag',
      }
    case 'deleteTag':
      return {
        title: `Delete local tag ${dialog.name}`,
        body: 'Only the local tag is removed. A tag already pushed stays on the remote.',
        fields: [],
        flags: [],
        confirm: 'Delete tag',
        isDestructive: true,
      }
    case 'pushTag':
      return {
        title: `Push tag ${dialog.name}`,
        body: 'Publishes this tag to the remote.',
        fields: [{ name: 'remote', label: 'Remote', placeholder: defaultRemote }],
        flags: [],
        confirm: 'Push tag',
      }
    case 'push':
      return {
        title: `Push ${dialog.branch}`,
        body: `refs/heads/${dialog.branch} → refs/heads/${dialog.remoteBranch} on ${dialog.remote}. Never a force push.`,
        fields: [
          { name: 'remote', label: 'Remote', placeholder: dialog.remote },
          { name: 'remoteBranch', label: 'Remote branch', placeholder: dialog.remoteBranch },
        ],
        flags: [{ name: 'setUpstream', label: 'Set as upstream after pushing' }],
        confirm: 'Push',
      }
    case 'pull':
      return {
        title: `Pull ${dialog.remote}/${dialog.branch}`,
        body: 'Fast-forward only is the default: it refuses when the branches have diverged, so history is never rewritten silently.',
        fields: [{ name: 'strategy', label: 'Strategy: ff-only | merge | rebase', placeholder: 'ff-only' }],
        flags: [],
        confirm: 'Pull',
      }
    case 'merge':
      return {
        title: `Merge ${dialog.source}`,
        body: `Into the current branch. Conflicts stay in the working tree for you to resolve.`,
        fields: [{ name: 'strategy', label: 'Strategy: default | ff-only | no-ff', placeholder: 'default' }],
        flags: [],
        confirm: 'Merge',
      }
    case 'rebase':
      return {
        title: `Rebase onto ${dialog.onto}`,
        body: 'Replays the current branch on top of the target.',
        warning: 'This rewrites the current branch’s commits. If it is already pushed, the next push needs a force push, which this panel never performs.',
        fields: [],
        flags: [],
        confirm: 'Rebase',
        isDestructive: true,
      }
    case 'cherryPick':
      return {
        title: `Cherry-pick ${dialog.oids.length} commit(s)`,
        body: dialog.oids.map(oid => oid.slice(0, 8)).join(', '),
        fields: [{ name: 'mainline', label: 'Mainline parent for a merge commit (blank for none)', placeholder: '1' }],
        flags: [],
        confirm: 'Cherry-pick',
      }
    case 'revert':
      return {
        title: `Revert ${dialog.oids.length} commit(s)`,
        body: 'Creates new commits that undo these changes. History is kept, unlike a reset.',
        fields: [{ name: 'mainline', label: 'Mainline parent for a merge commit (blank for none)', placeholder: '1' }],
        flags: [],
        confirm: 'Revert',
      }
    case 'stashPush':
      return {
        title: 'Stash uncommitted changes',
        body: 'Moves the working tree and index changes into a new stash entry and restores a clean tree.',
        fields: [{ name: 'message', label: 'Message (optional)' }],
        flags: [{ name: 'includeUntracked', label: 'Include untracked files' }],
        confirm: 'Stash',
      }
    case 'stashApply':
      return {
        title: dialog.pop ? 'Pop stash entry' : 'Apply stash entry',
        body: dialog.pop
          ? 'Applies the stash and removes the entry when it applies cleanly.'
          : 'Applies the stash and keeps the entry.',
        warning: 'This changes the working tree. Conflicts stay for you to resolve.',
        fields: [],
        flags: [],
        confirm: dialog.pop ? 'Pop' : 'Apply',
      }
    case 'stashDrop':
      return {
        title: `Drop ${dialog.selector}`,
        body: `Object ${dialog.oid.slice(0, 12)}. The selector is re-checked against this object before anything is removed.`,
        warning: 'The stash entry is deleted. Recovering it afterwards needs the reflog or fsck.',
        fields: [],
        flags: [],
        confirm: 'Drop entry',
        isDestructive: true,
      }
    case 'discard':
      return {
        title: `Discard unstaged changes in ${dialog.paths.length} file(s)`,
        body: dialog.paths.slice(0, 6).join('\n') + (dialog.paths.length > 6 ? `\n+${dialog.paths.length - 6} more` : ''),
        warning: 'Restores these files from the index. Unstaged edits in them are lost and cannot be undone. Staged content and untracked files are untouched.',
        fields: [],
        flags: [],
        confirm: 'Discard changes',
        isDestructive: true,
      }
    case 'newWorktree':
      return {
        title: 'Add a worktree',
        body: `A second checkout of this repository, starting at ${dialog.startPoint.slice(0, 12)}. This session stays where it is.`,
        fields: [
          { name: 'path', label: 'Absolute path for the new worktree', placeholder: '/path/to/repo-feature' },
          { name: 'branch', label: 'New branch name (blank to check out the start point)' },
        ],
        flags: [],
        confirm: 'Add worktree',
      }
    case 'removeWorktree':
      return {
        title: 'Remove worktree',
        body: dialog.path,
        warning: 'Git refuses to remove a worktree with local changes; this panel never forces it.',
        fields: [],
        flags: [],
        confirm: 'Remove worktree',
        isDestructive: true,
      }
    case 'setUpstream':
      return {
        title: `Upstream of ${dialog.branch}`,
        body: 'For example origin/main. Leave blank to unset the upstream.',
        fields: [{ name: 'upstream', label: 'Upstream ref' }],
        flags: [],
        confirm: 'Set upstream',
      }
    case 'compare':
      return {
        title: 'Compare branches',
        body: `${dialog.from} → ${dialog.to}`,
        fields: [],
        flags: [],
        confirm: 'Compare',
      }
    case 'amend':
      return {
        title: 'Amend the last commit',
        body: 'Replaces the last commit with a new one holding the current index and the message below.',
        warning: 'This rewrites the last commit. If it is already pushed, the branch will diverge from the remote.',
        fields: [],
        flags: [],
        confirm: 'Amend commit',
        isDestructive: true,
      }
    case 'settings':
      return {
        title: 'Panel settings',
        body: 'Stored across sessions. Changes to repository hooks apply to the next operation.',
        fields: [],
        flags: [],
        confirm: 'Close',
      }
  }
}

function settingsBody(ctx: Ctx, $: EngineInterface): El {
  const { Box, Button, Text } = ctx.el
  const p = ctx.prefs
  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="row" columnGap={1} alignItems="center" flexWrap="wrap">
        <Text size="caption">Repository hooks</Text>
        <Button key="set-hooks-repo" plain label="Run them" variant={p.repoHooks === 'repo' ? 'primary' : 'secondary'} onPress={() => setPref($, 'repoHooks', 'repo')} />
        <Button key="set-hooks-host" plain label="Host policy (off)" variant={p.repoHooks === 'host' ? 'primary' : 'secondary'} onPress={() => setPref($, 'repoHooks', 'host')} />
      </Box>
      <Text dimColor size="caption">
        The host runs Git with repository hooks disabled. “Run them” restores your repository’s own hooks for commits, which is what Git does in a terminal.
      </Text>
      <Box flexDirection="row" columnGap={1} alignItems="center" flexWrap="wrap">
        <Text size="caption">Refresh</Text>
        {(['turn', 'tool', 'off'] as const).map(mode => (
          <Button key={`set-refresh-${mode}`} plain label={mode} variant={p.autoRefresh === mode ? 'primary' : 'secondary'} onPress={() => setPref($, 'autoRefresh', mode)} />
        ))}
      </Box>
      <Box flexDirection="row" columnGap={1} alignItems="center" flexWrap="wrap">
        <Text size="caption">Open at session start</Text>
        <Button key="set-open-on" plain label="On" variant={p.openOnStart ? 'primary' : 'secondary'} onPress={() => setPref($, 'openOnStart', true)} />
        <Button key="set-open-off" plain label="Off" variant={p.openOnStart ? 'secondary' : 'primary'} onPress={() => setPref($, 'openOnStart', false)} />
      </Box>
      <Box flexDirection="row" columnGap={1} alignItems="center" flexWrap="wrap">
        <Text size="caption">History page size</Text>
        {[60, 120, 250].map(size => (
          <Button key={`set-page-${size}`} plain label={String(size)} variant={p.pageSize === size ? 'primary' : 'secondary'} onPress={() => setPref($, 'pageSize', size)} />
        ))}
      </Box>
    </Box>
  )
}

export function dialogView(ctx: Ctx, $: EngineInterface): El {
  const { Box, Text, Button, Input } = ctx.el
  const dialog = ctx.ui.dialog
  if (dialog === null) return <Box />
  const spec = specFor(ctx, $, dialog)
  const busy = ctx.activity.running !== null

  return (
    <Box flexDirection="column" gap={1} borderStyle="round" borderColor={spec.isDestructive ? 'warning' : 'claude'} paddingX={1}>
      <Text weight="semibold" color={spec.isDestructive ? 'warning' : 'claude'}>{spec.title}</Text>
      <Text size="caption" wrap="wrap">{spec.body}</Text>
      {spec.warning && <Text size="caption" color="warning" wrap="wrap">{spec.warning}</Text>}
      {dialog.kind === 'settings' && settingsBody(ctx, $)}
      {spec.fields.map(field => (
        <Input
          key={`dlg-${field.name}`}
          label={field.label}
          rows={field.rows}
          value={ctx.draft.fields[field.name] ?? ''}
          placeholder={field.placeholder}
          onInput={value => void setField($, field.name, value)}
          onSubmit={() => void confirmDialog($)}
        />
      ))}
      {spec.flags.map(flag => (
        <Button key={`dlg-flag-${flag.name}`} plain onPress={() => setFlag($, flag.name, ctx.draft.flags[flag.name] !== true)}>
          <Text color={ctx.draft.flags[flag.name] ? 'success' : 'subtle'}>{ctx.draft.flags[flag.name] ? '☑ ' : '☐ '}</Text>
          <Text size="caption">{flag.label}</Text>
        </Button>
      ))}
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
      <Box flexDirection="row" columnGap={1} alignItems="center">
        <Button key="dlg-confirm" label={spec.confirm} variant="primary" dimColor={busy} onPress={() => confirmDialog($)} />
        <Button key="dlg-cancel" label="Cancel" role="dismiss" onPress={() => closeDialog($)} />
        {busy && <Text dimColor size="caption">{ctx.activity.running}…</Text>}
      </Box>
    </Box>
  )
}