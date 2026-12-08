import type { EngineInterface } from 'claude-code'
import type { Ctx, El } from './ctx.ts'
import { t } from './ctx.ts'
import { CheckBox, Figure, Icon, RowSurface, Rule } from './kit.tsx'
import { INK } from './icons.ts'
import type { IconName } from './icons.ts'
import type { MessageKey } from './strings.ts'
import { closeDialog, confirmDialog, setCommitMessage, setField, setFlag, setPref } from '../actions.ts'
import type { GitDialog } from '../../types/index.js'

type Choice = { value: string; label: string }
type Field = { name: string; label: MessageKey; placeholder?: string; rows?: number; options?: Choice[] }
type Flag = { name: string; label: MessageKey }
type Meta = { key: MessageKey; params?: Record<string, string | number> } | { text: string }
type Spec = {
  title: MessageKey
  titleParams?: Record<string, string | number>
  icon: IconName
  /** The refs, paths or counts this acts on — data, not explanation. */
  meta?: Meta
  /** What cannot be undone. Kept for every irreversible operation. */
  warning?: MessageKey
  fields: Field[]
  flags: Flag[]
  confirm: MessageKey
  confirmParams?: Record<string, string | number>
  isDestructive?: boolean
}

function metaText(ctx: Ctx, meta: Meta): string {
  return 'text' in meta ? meta.text : t(ctx, meta.key, meta.params)
}

function specFor(ctx: Ctx, dialog: GitDialog): Spec {
  const remotes = ctx.snapshot.refs?.remoteConfigs.map(remote => remote.name) ?? []
  const defaultRemote = remotes[0] ?? 'origin'
  const strategies: Choice[] = [
    { value: 'ff-only', label: t(ctx, 'stratFfOnly') },
    { value: 'merge', label: t(ctx, 'stratMerge') },
    { value: 'rebase', label: t(ctx, 'stratRebase') },
  ]
  switch (dialog.kind) {
    case 'newBranch':
      return {
        title: 'dNewBranch',
        icon: 'branch',
        meta: { key: 'mFrom', params: { ref: dialog.startPoint } },
        fields: [{ name: 'name', label: 'fBranchName', placeholder: 'feature/short-name' }],
        flags: [
          { name: 'switchTo', label: 'flSwitchTo' },
          { name: 'track', label: 'flTrack' },
        ],
        confirm: 'cCreateBranch',
      }
    case 'renameBranch':
      return {
        title: 'dRenameBranch',
        icon: 'branch',
        meta: { text: dialog.branch },
        fields: [{ name: 'name', label: 'fNewName' }],
        flags: [],
        confirm: 'cRename',
      }
    case 'deleteBranch':
      return {
        title: 'dDeleteBranch',
        icon: 'trash',
        meta: { text: dialog.branch },
        warning: 'wDeleteBranch',
        fields: [],
        flags: [],
        confirm: 'cDeleteBranch',
        isDestructive: true,
      }
    case 'deleteRemoteBranch':
      return {
        title: 'dDeleteRemoteBranch',
        icon: 'cloud',
        meta: { text: `${dialog.remote}/${dialog.branch}` },
        warning: 'wDeleteRemote',
        fields: [],
        flags: [],
        confirm: 'cDeleteOn',
        confirmParams: { remote: dialog.remote },
        isDestructive: true,
      }
    case 'newTag':
      return {
        title: 'dNewTag',
        icon: 'tag',
        meta: { key: 'mAt', params: { ref: dialog.target.slice(0, 12) } },
        fields: [
          { name: 'name', label: 'fTagName', placeholder: 'v1.2.0' },
          { name: 'message', label: 'fAnnotation', rows: 2 },
        ],
        flags: [{ name: 'annotated', label: 'flAnnotated' }],
        confirm: 'cCreateTag',
      }
    case 'deleteTag':
      return {
        title: 'dDeleteTag',
        icon: 'trash',
        meta: { key: 'mTagRemoteNote', params: { name: dialog.name } },
        fields: [],
        flags: [],
        confirm: 'cDeleteTag',
        isDestructive: true,
      }
    case 'pushTag':
      return {
        title: 'dPushTag',
        icon: 'cloud',
        meta: { text: dialog.name },
        fields: [{ name: 'remote', label: 'fRemote', placeholder: defaultRemote }],
        flags: [],
        confirm: 'cPushTag',
      }
    case 'push':
      return {
        title: 'dPush',
        icon: 'arrow-up',
        meta: { key: 'mPushRefs', params: { branch: dialog.branch, remote: dialog.remote, remoteBranch: dialog.remoteBranch } },
        warning: 'wPush',
        fields: [
          { name: 'remote', label: 'fRemote', placeholder: dialog.remote },
          { name: 'remoteBranch', label: 'fRemoteBranch', placeholder: dialog.remoteBranch },
        ],
        flags: [{ name: 'setUpstream', label: 'flSetUpstream' }],
        confirm: 'cPush',
      }
    case 'pull':
      return {
        title: 'dPull',
        icon: 'arrow-down',
        meta: { text: `${dialog.remote}/${dialog.branch}` },
        fields: [{ name: 'strategy', label: 'fStrategy', options: strategies }],
        flags: [],
        confirm: 'cPull',
      }
    case 'merge':
      return {
        title: 'dMerge',
        icon: 'merge',
        meta: { text: dialog.source },
        warning: 'wMerge',
        fields: [
          {
            name: 'strategy',
            label: 'fStrategy',
            options: [
              { value: 'default', label: t(ctx, 'stratDefault') },
              { value: 'ff-only', label: t(ctx, 'stratFfOnly') },
              { value: 'no-ff', label: t(ctx, 'stratNoFf') },
            ],
          },
        ],
        flags: [],
        confirm: 'cMerge',
      }
    case 'rebase':
      return {
        title: 'dRebase',
        icon: 'commit',
        meta: { key: 'mOnto', params: { ref: dialog.onto } },
        warning: 'wRebase',
        fields: [],
        flags: [],
        confirm: 'cRebase',
        isDestructive: true,
      }
    case 'cherryPick':
      return {
        title: 'dCherryPick',
        titleParams: { n: dialog.oids.length },
        icon: 'commit',
        meta: { text: dialog.oids.map(oid => oid.slice(0, 8)).join(', ') },
        fields: [{ name: 'mainline', label: 'fMainline', placeholder: '1' }],
        flags: [],
        confirm: 'cCherryPick',
      }
    case 'revert':
      return {
        title: 'dRevert',
        titleParams: { n: dialog.oids.length },
        icon: 'commit',
        meta: { text: dialog.oids.map(oid => oid.slice(0, 8)).join(', ') },
        fields: [{ name: 'mainline', label: 'fMainline', placeholder: '1' }],
        flags: [],
        confirm: 'cRevert',
      }
    case 'stashPush':
      return {
        title: 'dStashPush',
        icon: 'stash',
        meta: { key: 'mWorkingAndIndex' },
        fields: [{ name: 'message', label: 'fMessageOptional' }],
        flags: [{ name: 'includeUntracked', label: 'flIncludeUntracked' }],
        confirm: 'cStash',
      }
    case 'stashApply':
      return {
        title: dialog.pop ? 'dStashPop' : 'dStashApply',
        icon: 'stash',
        meta: { key: dialog.pop ? 'mPopNote' : 'mApplyNote' },
        warning: 'wStashApply',
        fields: [],
        flags: [],
        confirm: dialog.pop ? 'cPop' : 'cApply',
      }
    case 'stashDrop':
      return {
        title: 'dStashDrop',
        icon: 'trash',
        meta: { text: `${dialog.selector} · ${dialog.oid.slice(0, 12)}` },
        warning: 'wStashDrop',
        fields: [],
        flags: [],
        confirm: 'cDropEntry',
        isDestructive: true,
      }
    case 'discard':
      return {
        title: 'dDiscard',
        titleParams: { n: dialog.paths.length },
        icon: 'trash',
        meta: { text: dialog.paths.slice(0, 6).join('\n') + (dialog.paths.length > 6 ? `\n+${dialog.paths.length - 6}` : '') },
        warning: 'wDiscard',
        fields: [],
        flags: [],
        confirm: 'cDiscard',
        isDestructive: true,
      }
    case 'newWorktree':
      return {
        title: 'dNewWorktree',
        icon: 'worktree',
        meta: { key: 'mNewWorktree', params: { ref: dialog.startPoint.slice(0, 12) } },
        fields: [
          { name: 'path', label: 'fAbsolutePath', placeholder: '/path/to/repo-feature' },
          { name: 'branch', label: 'fNewBranchOptional' },
        ],
        flags: [],
        confirm: 'cAddWorktree',
      }
    case 'removeWorktree':
      return {
        title: 'dRemoveWorktree',
        icon: 'trash',
        meta: { text: dialog.path },
        warning: 'wRemoveWorktree',
        fields: [],
        flags: [],
        confirm: 'cRemoveWorktree',
        isDestructive: true,
      }
    case 'setUpstream':
      return {
        title: 'dSetUpstream',
        icon: 'cloud',
        meta: { text: dialog.branch },
        fields: [{ name: 'upstream', label: 'fUpstream', placeholder: 'origin/main' }],
        flags: [],
        confirm: 'cSetUpstream',
      }
    case 'compare':
      return {
        title: 'dCompare',
        icon: 'merge',
        meta: { text: `${dialog.from} → ${dialog.to}` },
        fields: [],
        flags: [],
        confirm: 'cCompare',
      }
    case 'amend':
      return {
        title: 'dAmend',
        icon: 'commit',
        meta: { key: 'mAmendNote' },
        warning: 'wAmend',
        fields: [],
        flags: [],
        confirm: 'cAmend',
        isDestructive: true,
      }
    case 'settings':
      return {
        title: 'setTitle',
        icon: 'settings',
        fields: [],
        flags: [],
        confirm: 'done',
      }
  }
}

/** One label column for every settings row, so the controls line up. */
function labelCells(ctx: Ctx): number {
  return Math.min(24, Math.max(12, Math.floor(ctx.columns * 0.38)))
}

/**
 * One setting on a two-column grid: every label starts at the same column and
 * every picker starts at the same column, whatever the label's length.
 *
 * The label is drawn by the row rather than by `Select`, because `Select`
 * draws its own label immediately before the value — which is what left the
 * pickers ragged. The label text stays beside its control, in reading order.
 */
function settingRow(ctx: Ctx, props: { key: string; label: string; value: string; options: Choice[]; onPick: (value: string) => void }): El {
  const { Box, Text, Select } = ctx.el
  return (
    <Box key={`row-${props.key}`} flexDirection="row" alignItems="center" columnGap="sm">
      <Box width={labelCells(ctx)} flexShrink={0}>
        <Text size="caption" color="subtle" wrap="truncate-end">{props.label}</Text>
      </Box>
      <Box flexGrow={1}>
        <Select
          key={props.key}
          options={props.options}
          value={props.value}
          onSelect={value => props.onPick(value)}
        />
      </Box>
    </Box>
  )
}

/** The same two columns, with a typed value instead of a picked one. */
function settingText(ctx: Ctx, props: { key: string; label: string; value: string; placeholder: string; onType: (value: string) => void }): El {
  const { Box, Text, Input } = ctx.el
  return (
    <Box key={`row-${props.key}`} flexDirection="row" alignItems="center" columnGap="sm">
      <Box width={labelCells(ctx)} flexShrink={0}>
        <Text size="caption" color="subtle" wrap="truncate-end">{props.label}</Text>
      </Box>
      <Box flexGrow={1}>
        <Input
          key={props.key}
          value={props.value}
          placeholder={props.placeholder}
          onInput={props.onType}
          onSubmit={props.onType}
        />
      </Box>
    </Box>
  )
}

function settingsBody(ctx: Ctx, $: EngineInterface): El {
  const { Box, Text } = ctx.el
  const p = ctx.prefs
  return (
    <Box flexDirection="column" rowGap="xs">
      {settingRow(ctx, {
        key: 'set-language',
        label: t(ctx, 'setLanguage'),
        value: p.language,
        options: [
          { value: 'en', label: t(ctx, 'langEn') },
          { value: 'zh', label: t(ctx, 'langZh') },
        ],
        onPick: value => void setPref($, 'language', value),
      })}
      {settingRow(ctx, {
        key: 'set-hooks',
        label: t(ctx, 'setHooks'),
        value: p.repoHooks,
        options: [
          { value: 'repo', label: t(ctx, 'hooksRun') },
          { value: 'host', label: t(ctx, 'hooksHost') },
        ],
        onPick: value => void setPref($, 'repoHooks', value),
      })}
      <Text color="subtle" size="caption" wrap="wrap">{t(ctx, 'hooksNote')}</Text>
      {settingRow(ctx, {
        key: 'set-refresh',
        label: t(ctx, 'setRefresh'),
        value: p.autoRefresh,
        options: [
          { value: 'turn', label: t(ctx, 'refreshTurn') },
          { value: 'tool', label: t(ctx, 'refreshTool') },
          { value: 'off', label: t(ctx, 'refreshOff') },
        ],
        onPick: value => void setPref($, 'autoRefresh', value),
      })}
      {settingRow(ctx, {
        key: 'set-fetch',
        label: t(ctx, 'setFetch'),
        value: p.autoFetch ? 'on' : 'off',
        options: [
          { value: 'off', label: t(ctx, 'fetchOff') },
          { value: 'on', label: t(ctx, 'fetchOn') },
        ],
        onPick: value => void setPref($, 'autoFetch', value === 'on'),
      })}
      {settingRow(ctx, {
        key: 'set-open',
        label: t(ctx, 'setOpen'),
        value: p.openOnStart ? 'on' : 'off',
        options: [
          { value: 'off', label: t(ctx, 'off') },
          { value: 'on', label: t(ctx, 'on') },
        ],
        onPick: value => void setPref($, 'openOnStart', value === 'on'),
      })}
      {settingRow(ctx, {
        key: 'set-page',
        label: t(ctx, 'setPageSize'),
        value: String(p.pageSize),
        options: [60, 120, 250].map(size => ({ value: String(size), label: t(ctx, 'pageSizeN', { n: size }) })),
        onPick: value => void setPref($, 'pageSize', Number(value)),
      })}
      {settingRow(ctx, {
        key: 'set-commit-model',
        label: t(ctx, 'setCommitModel'),
        value: p.commitModel,
        options: [
          { value: 'session', label: t(ctx, 'modelSession') },
          { value: 'haiku', label: 'Haiku' },
          { value: 'sonnet', label: 'Sonnet' },
          { value: 'opus', label: 'Opus' },
          { value: 'custom', label: t(ctx, 'modelCustom') },
        ],
        onPick: value => void setPref($, 'commitModel', value),
      })}
      {p.commitModel === 'custom'
        ? settingText(ctx, {
            key: 'set-commit-model-id',
            label: t(ctx, 'fModelId'),
            value: p.commitModelId,
            placeholder: 'claude-…',
            onType: value => void setPref($, 'commitModelId', value),
          })
        : null}
    </Box>
  )
}

/** A flag as a real checkbox row: the box and its label share one hit area. */
function flagRow(ctx: Ctx, $: EngineInterface, flag: Flag): El {
  const { Text, Button } = ctx.el
  const on = ctx.draft.flags[flag.name] === true
  return (
    <RowSurface el={ctx.el} key={`fr-${flag.name}`} isSelected={false}>
      <Button key={`dlg-flag-${flag.name}`} plain onPress={() => setFlag($, flag.name, !on)}>
        {CheckBox(ctx.el, on)}
        <Text size="caption" color={on ? 'text' : 'subtle'}>{` ${t(ctx, flag.label)}`}</Text>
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
        label={t(ctx, field.label)}
        options={field.options}
        value={ctx.draft.fields[field.name] ?? field.options[0]?.value ?? ''}
        onSelect={value => void setField($, field.name, value)}
      />
    )
  }
  return (
    <Input
      key={`dlg-${field.name}`}
      label={t(ctx, field.label)}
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
        <Text weight="semibold" color={spec.isDestructive ? 'warning' : undefined} wrap="truncate-end">{t(ctx, spec.title, spec.titleParams)}</Text>
        <Box flexGrow={1} />
        {busy && <Figure el={ctx.el} key="dlg-busy" icon="refresh" text={`${ctx.activity.running}…`} tone={INK.changed} />}
      </Box>

      {spec.meta && <Text color="subtle" size="caption" mono wrap="wrap">{metaText(ctx, spec.meta)}</Text>}
      {spec.warning && (
        <Box flexDirection="row" columnGap="xs" alignItems="flex-start">
          {Icon(ctx.el, 'alert', INK.changed, 13)}
          <Box flexGrow={1}><Text color="warning" size="caption" wrap="wrap">{t(ctx, spec.warning)}</Text></Box>
        </Box>
      )}

      {isSettings && settingsBody(ctx, $)}
      {spec.fields.map(field => fieldControl(ctx, $, field))}
      {spec.flags.length > 0 && <Box flexDirection="column">{spec.flags.map(flag => flagRow(ctx, $, flag))}</Box>}
      {dialog.kind === 'amend' && (
        <Input
          key="dlg-amend-message"
          label={t(ctx, 'fCommitMessage')}
          rows={3}
          value={ctx.draft.commitMessage}
          onInput={value => void setCommitMessage($, value)}
          onSubmit={() => void confirmDialog($)}
        />
      )}

      {Rule(ctx.el, 'dlg-rule')}
      <Box flexDirection="row" columnGap="sm" alignItems="center">
        {!isSettings && (
          <Button
            key="dlg-confirm"
            label={t(ctx, spec.confirm, spec.confirmParams)}
            variant={busy ? 'secondary' : 'primary'}
            dimColor={busy}
            onPress={() => confirmDialog($)}
          />
        )}
        <Button key="dlg-cancel" label={isSettings ? t(ctx, 'done') : t(ctx, 'cancel')} role="dismiss" onPress={() => closeDialog($)} />
      </Box>
    </Box>
  )
}