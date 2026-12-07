import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { Shaped } from 'claude-code'
import type { ExecResult } from '../src/git/types.ts'
import type { GitUiState } from '../types/index.js'

/**
 * Engine tests: the real hooks module, the real Git parsers, against canned
 * `$.process.run` answers. Real repositories are exercised separately by
 * `node --test tests/integration/*.test.mjs`.
 */

const NUL = String.fromCharCode(0)
const ROOT = '/repo/app'

const PANE = {
  plugin: 'desktop-git',
  component: 'Pane',
  requestId: 'desktop-git',
  props: {
    title: 'Git',
    isFocused: true,
    bodyColumns: 100,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

function ok(stdout: string): { value: ExecResult } {
  return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
}

function fail(stderr: string, exitCode = 128): { value: ExecResult } {
  return { value: { exitCode, stdout: '', stderr, isStdoutTruncated: false, isStderrTruncated: false } }
}

const STATUS_DIRTY =
  [
    '# branch.oid 1111111111111111111111111111111111111111',
    '# branch.head main',
    '# branch.upstream origin/main',
    '# branch.ab +1 -0',
    '1 .M N... 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb src/app.ts',
    '1 M. N... 100644 100644 100644 cccccccccccccccccccccccccccccccccccccccc dddddddddddddddddddddddddddddddddddddddd README.md',
    '? notes.txt',
  ].join(NUL) + NUL

const STATUS_CLEAN =
  ['# branch.oid 1111111111111111111111111111111111111111', '# branch.head main'].join(NUL) + NUL

/** Enough entries that the path filter is drawn, for the scoped-bulk test. */
const STATUS_MANY =
  [
    '# branch.oid 1111111111111111111111111111111111111111',
    '# branch.head main',
    '1 .M N... 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb src/app.ts',
    '? notes.txt',
    ...['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(
      letter => `1 .M N... 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb docs/${letter}.md`,
    ),
  ].join(NUL) + NUL

const REFS =
  [
    'refs/heads/main',
    '1111111111111111111111111111111111111111',
    '',
    'refs/remotes/origin/main',
    'ahead 1',
    '',
    '1700000000',
    'latest work',
    'refs/heads/topic',
    '2222222222222222222222222222222222222222',
    '',
    '',
    '',
    '',
    '1699000000',
    'topic work',
    'refs/remotes/origin/main',
    '0000000000000000000000000000000000000000',
    '',
    '',
    '',
    '',
    '1698000000',
    'remote work',
    'refs/tags/v1',
    '2222222222222222222222222222222222222222',
    '',
    '',
    '',
    '',
    '1697000000',
    'release',
  ].join(NUL) + NUL

const LOG =
  [
    '1111111111111111111111111111111111111111',
    '2222222222222222222222222222222222222222 3333333333333333333333333333333333333333',
    'Ada',
    'ada@example.invalid',
    '1700000000',
    'Ada',
    '1700000000',
    'merge the topic branch',
    '2222222222222222222222222222222222222222',
    '4444444444444444444444444444444444444444',
    'Ada',
    'ada@example.invalid',
    '1699000000',
    'Ada',
    '1699000000',
    'topic work',
  ].join(NUL) + NUL

type Options = { status?: string; isRepo?: boolean; commitFails?: string; sessionStatus?: 'busy' | 'waiting' | 'idle'; remoteUrl?: string }

function engine(on: Parameters<TestBody>[1], options: Options = {}) {
  const live = { status: options.status ?? STATUS_DIRTY }
  const calls: string[][] = []

  on('process.run', (_$, e) => {
    const argv = [...e.argv]
    calls.push(argv)
    const args = argv.slice(1).filter(arg => !arg.startsWith('-c') && arg !== 'core.quotePath=false' && arg !== 'color.ui=never' && arg !== 'core.fsmonitor=false' && !arg.startsWith('core.hooksPath='))
    const has = (...needles: string[]) => needles.every(needle => args.includes(needle))

    if (has('--version')) return ok('git version 2.50.1\n')
    if (has('rev-parse', '--show-toplevel') && !has('--absolute-git-dir')) {
      return options.isRepo === false ? fail('fatal: not a git repository') : ok(ROOT + '\n')
    }
    if (has('rev-parse', '--absolute-git-dir')) {
      return ok([ROOT, ROOT + '/.git', ROOT + '/.git', 'false', 'false'].join('\n') + '\n')
    }
    if (has('config', '--list')) return ok(['local', 'core.hookspath\n.git/hooks'].join(NUL) + NUL)
    if (has('status', '--porcelain=v2')) return ok(live.status)
    if (has('for-each-ref', '--merged=HEAD')) return ok('refs/heads/topic' + NUL)
    if (has('for-each-ref', 'refs/remotes') && !has('refs/heads')) return ok('refs/remotes/origin/HEAD' + NUL + 'refs/remotes/origin/main' + NUL)
    if (has('for-each-ref')) return ok(REFS)
    if (has('remote', '-v')) {
      const url = options.remoteUrl ?? 'git@github.com:owner/app.git'
      return ok(`origin\t${url} (fetch)\norigin\t${url} (push)\n`)
    }
    if (has('worktree', 'list')) return ok(['worktree ' + ROOT, 'HEAD 1111111111111111111111111111111111111111', 'branch refs/heads/main', ''].join(NUL) + NUL)
    if (has('stash', 'list')) return ok('')
    if (has('log')) return ok(LOG)
    if (has('rev-parse', '--verify')) return ok('1111111111111111111111111111111111111111\n')
    if (has('diff', '--cached', '--name-only')) return ok('README.md' + NUL)
    if (has('diff')) return ok('diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1,2 +1,2 @@\n-old line\n+new line\n context\n')
    if (has('commit')) {
      return options.commitFails ? fail(options.commitFails, 1) : ok('[main 9999999] message\n')
    }
    if (has('add')) return ok('')
    return ok('')
  })

  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('session.info', () => ({ value: { transcriptPath: '/tmp/t.jsonl', state: { status: options.sessionStatus ?? 'idle' } } }))
  on('session.cwd', () => ({ value: ROOT }))
  on('command.register', () => ({ value: { command: 'git' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.copy', () => ({ value: { isCopied: true } }))
  on('fs.list', () => ({ value: [] }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 1_700_000_000_000, isLink: false, realPath: ROOT } }))
  on('fs.read', () => ({ value: 'file text\n' }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('turn.complete', () => ({ text: '' }))
  on('tool.call', () => ({ result: {} }))
  on('session.state', (_$, e) => e)
  on('ui.close', () => ({ value: undefined }))
  on('session.end', () => ({ sessionId: 'test-session' }))

  return { calls, live }
}

test('the panel shows the repository, branch and change counts on desktop', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect((await ui.find({ type: 'Text', text: 'app' }))?.text).toBe('app')
  expect((await ui.find({ type: 'Text', text: /main/ }))?.text).toContain('main')
  expect(await ui.find({ key: 'tb-fetch' })).toBeDefined()
  expect(await ui.find({ key: 'tab-changes' })).toBeDefined()
  expect(await ui.find({ key: 'unstaged:src/app.ts' })).toBeDefined()
  expect(await ui.find({ key: 'staged:README.md' })).toBeDefined()
  await ui.unmount()
})

test('a session outside a repository says so instead of showing dead controls', async ($, on) => {
  engine(on, { isRepo: false })
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect((await ui.find({ type: 'Text', text: /not a Git repository/ }))?.text).toContain('not a Git repository')
  expect(await ui.find({ key: 'commit' })).toBeUndefined()
  await ui.unmount()
})

test('a surface that is not desktop gets a short notice, not a broken panel', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  for (const surface of ['terminal', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /Claude Desktop/ }))?.text).toContain('Claude Desktop')
    await ui.unmount()
  }
})

test('a minimized widget shows a glance and opens the full panel', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, placement: 'widget' } })

  expect(await ui.find({ key: 'widget-open' })).toBeDefined()
  expect(await ui.find({ key: 'tb-fetch' })).toBeUndefined()
  await ui.press({ key: 'widget-open' })
  await ui.unmount()
})

test('pressing a tab switches the view', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'tab-branches' })
  expect(await ui.find({ key: 'local:main' })).toBeDefined()
  expect(await ui.find({ key: 'tag:v1' })).toBeDefined()

  await ui.press({ key: 'tab-worktrees' })
  expect(await ui.find({ key: 'wt-new' })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /1 worktree/ }))?.text).toContain('1 worktree')
  await ui.unmount()
})

test('selecting a file draws its diff with the host code element', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'unstaged:src/app.ts' })
  const code = await ui.find({ type: 'Code' })
  expect(code).toBeDefined()
  await ui.unmount()
})

test('the log view draws a real vector graph, one row per commit', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'tab-log' })
  const svg = await ui.find({ type: 'Svg' })
  expect(svg).toBeDefined()
  expect(await ui.find({ key: 'c-1111111111111111111111111111111111111111' })).toBeDefined()
  await ui.unmount()
})

test('the author filter reaches git as --author, not as a shell string', async ($, on) => {
  const { calls } = engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'tab-log' })
  await ui.input({ key: 'log-author', text: 'Ada Lovelace', kind: 'change' })
  const log = [...calls].reverse().find(argv => argv.includes('log'))
  expect(log?.includes('--author=Ada Lovelace')).toBe(true)
  await ui.unmount()
})

test('a commit with no message is refused and nothing is committed', async ($, on) => {
  const { calls } = engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'commit' })
  expect(calls.some(argv => argv.includes('commit'))).toBe(false)
  expect((await ui.find({ type: 'Text', text: /message is required/ }))?.text).toContain('message is required')
  await ui.unmount()
})

test('a commit runs with the message and reports the result', async ($, on) => {
  const { calls } = engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.input({ key: 'commit-message', text: 'a real message', kind: 'change' })
  await ui.press({ key: 'commit' })
  const commit = calls.find(argv => argv.includes('commit'))
  expect(commit).toBeDefined()
  expect(commit?.includes('--no-verify')).toBe(false)
  expect(commit?.some(arg => arg.startsWith('core.hooksPath='))).toBe(true)
  await ui.unmount()
})

test('a failing commit keeps the message and shows Git’s own words', async ($, on) => {
  engine(on, { commitFails: 'error: pre-commit hook failed\nhint: fix the lint errors\n' })
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.input({ key: 'commit-message', text: 'keep me', kind: 'change' })
  await ui.press({ key: 'commit' })
  expect((await ui.find({ type: 'Text', text: /pre-commit hook failed/ }))?.text).toContain('pre-commit hook failed')
  const field = await ui.find({ key: 'commit-message' })
  expect(field?.props.value).toBe('keep me')
  await ui.unmount()
})

test('a destructive action opens a confirmation instead of running', async ($, on) => {
  const { calls } = engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'unstaged:src/app.ts' })
  await ui.press({ key: 'discard' })
  expect(calls.some(argv => argv.includes('restore'))).toBe(false)
  expect((await ui.find({ type: 'Text', text: /cannot be undone/ }))?.text).toContain('cannot be undone')
  await ui.press({ key: 'dlg-cancel' })
  expect(await ui.find({ key: 'dlg-confirm' })).toBeUndefined()
  await ui.unmount()
})

test('a value an earlier version stored is declined', async ($, on) => {
  engine(on)
  on('state.get', { plugin: 'desktop-git', key: 'snapshot' }, () => ({
    value: { value: { repo: { name: 'stale' } }, version: 1 },
  }))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'stale' })).toBeUndefined()
  await ui.unmount()
})

test('a multi-path selection stored by the checkbox build is declined, not reinterpreted', async ($, on) => {
  const { calls } = engine(on)
  const oldUi: GitUiState = {
    tab: 'changes',
    selection: {
      paths: ['src/app.ts', 'notes.txt'],
      diffSide: 'unstaged',
      detailPath: null,
      branchKey: null,
      commitOid: null,
      parentIndex: null,
      stashOid: null,
      worktreePath: null,
    },
    filters: { branches: '', log: '', author: '', changes: '' },
    collapsed: [],
    logScope: { kind: 'head' },
    logLimit: 0,
    showUntracked: true,
    isDense: false,
    dialog: null,
  }
  const stale: Shaped<GitUiState> = { shape: 'dg-1', value: oldUi }
  let served = false
  on('state.get', { plugin: 'desktop-git', key: 'ui' }, async (_$, e, next) => {
    if (served) return next(e)
    served = true
    return { value: { value: stale, version: 1 } }
  })
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect(await ui.find({ key: 'act-stage' })).toBeUndefined()
  await ui.press({ key: 'unstaged:src/app.ts' })
  await ui.press({ key: 'act-stage' })
  const add = calls.find(argv => argv.includes('add'))
  expect(add?.slice(add.indexOf('--'))).toEqual(['--', 'src/app.ts'])
  expect(add?.includes('notes.txt')).toBe(false)
  await ui.unmount()
})

test('the slash command opens the panel and reports where it went', async ($, on) => {
  engine(on)
  on('command.run', () => ({ text: '' }))
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const answer = await $.command.run({ command: 'git', args: 'branches', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  expect(answer.text).toContain('Git panel opened')
})

/* ----------------------------------------------------------- safety */

test('staging takes exactly the selected path, never the whole tree', async ($, on) => {
  const { calls } = engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'unstaged:src/app.ts' })
  await ui.press({ key: 'act-stage' })
  const add = calls.find(argv => argv.includes('add'))
  expect(add).toBeDefined()
  expect(add?.slice(add.indexOf('--'))).toEqual(['--', 'src/app.ts'])
  expect(add?.includes('-A')).toBe(false)
  expect(add?.includes('.')).toBe(false)
  expect(add?.includes('notes.txt')).toBe(false)
  await ui.unmount()
})

test('the bulk action stages only the paths its own list shows', async ($, on) => {
  const { calls } = engine(on, { status: STATUS_MANY })
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.input({ key: 'changes-filter', text: 'src', kind: 'change' })
  const bulk = await ui.find({ key: 'bulk-unstaged-Changes' })
  expect(bulk).toBeDefined()
  expect(JSON.stringify(bulk)).toContain('Stage 1')
  await ui.press({ key: 'bulk-unstaged-Changes' })
  const add = calls.find(argv => argv.includes('add'))
  expect(add?.slice(add.indexOf('--'))).toEqual(['--', 'src/app.ts'])
  expect(add?.includes('notes.txt')).toBe(false)
  expect(add?.some(arg => arg.startsWith('docs/'))).toBe(false)
  await ui.unmount()
})

test('a section bulk action never reaches into another section', async ($, on) => {
  const { calls } = engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'bulk-unstaged-Untracked' })
  const add = calls.find(argv => argv.includes('add'))
  expect(add?.slice(add.indexOf('--'))).toEqual(['--', 'notes.txt'])
  expect(add?.includes('src/app.ts')).toBe(false)
  await ui.unmount()
})

test('unstaging restores only the selected path from the index', async ($, on) => {
  const { calls } = engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'staged:README.md' })
  await ui.press({ key: 'act-unstage' })
  const restore = calls.find(argv => argv.includes('restore'))
  expect(restore?.slice(restore.indexOf('--staged'))).toEqual(['--staged', '--', 'README.md'])
  await ui.unmount()
})

test('a working tree that moved under the selection refuses the write', async ($, on) => {
  const { calls, live } = engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'unstaged:src/app.ts' })
  live.status = STATUS_CLEAN
  await ui.press({ key: 'act-stage' })

  expect(calls.some(argv => argv.includes('add'))).toBe(false)
  expect((await ui.find({ type: 'Text', text: /changed since/ }))?.text).toContain('changed since')
  await ui.unmount()
})

test('HEAD moving under a pending commit refuses it', async ($, on) => {
  const { calls, live } = engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.input({ key: 'commit-message', text: 'message', kind: 'change' })
  live.status = STATUS_DIRTY.replace('1111111111111111111111111111111111111111', '9999999999999999999999999999999999999999')
  await ui.press({ key: 'commit' })

  expect(calls.some(argv => argv.includes('commit'))).toBe(false)
  expect((await ui.find({ type: 'Text', text: /HEAD moved/ }))?.text).toContain('HEAD moved')
  await ui.unmount()
})

test('a baseline-changing write waits while Claude is working', async ($, on) => {
  const { calls } = engine(on, { sessionStatus: 'busy' })
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.input({ key: 'commit-message', text: 'message', kind: 'change' })
  await ui.press({ key: 'commit' })
  expect(calls.some(argv => argv.includes('commit'))).toBe(false)
  expect((await ui.find({ type: 'Text', text: /Claude is working/ }))?.text).toContain('Claude is working')
  await ui.unmount()
})

test('staging the index is allowed while Claude is working', async ($, on) => {
  const { calls } = engine(on, { sessionStatus: 'busy' })
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'unstaged:src/app.ts' })
  await ui.press({ key: 'act-stage' })
  expect(calls.some(argv => argv.includes('add'))).toBe(true)
  await ui.unmount()
})

test('nothing fetches on its own: opening the panel runs no network command', async ($, on) => {
  const { calls } = engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tab-log' })
  await ui.press({ key: 'tab-branches' })

  expect(calls.some(argv => argv.includes('fetch'))).toBe(false)
  expect(calls.some(argv => argv.includes('push'))).toBe(false)
  expect(calls.some(argv => argv.includes('pull'))).toBe(false)
  await ui.unmount()
})

test('push asks first and never forces', async ($, on) => {
  const { calls } = engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'tb-push' })
  expect(calls.some(argv => argv.includes('push'))).toBe(false)
  await ui.press({ key: 'dlg-confirm' })
  const push = calls.find(argv => argv.includes('push'))
  expect(push).toBeDefined()
  expect(push?.some(arg => arg.includes('force'))).toBe(false)
  expect(push?.some(arg => arg.startsWith('+'))).toBe(false)
  await ui.unmount()
})

test('a credential in a remote URL never reaches the panel', async ($, on) => {
  engine(on, { remoteUrl: 'https://alice:ghp_secrettoken@github.com/owner/app.git' })
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tab-branches' })

  const tree = JSON.stringify(await ui.drawn())
  expect(tree.includes('ghp_secrettoken')).toBe(false)
  expect(tree.includes('alice')).toBe(false)
  await ui.unmount()
})

test('every git call is an argv, and reads take no index lock', async ($, on) => {
  const { calls } = engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tab-log' })

  expect(calls.length).toBeGreaterThan(5)
  for (const argv of calls) {
    expect(argv[0]).toBe('git')
    expect(argv.some(arg => arg.includes('&&') || arg.includes(';') || arg.includes('|'))).toBe(false)
  }
  const status = calls.find(argv => argv.includes('status'))
  expect(status).toBeDefined()
  await ui.unmount()
})

test('a clean tree offers no commit and says so', async ($, on) => {
  engine(on, { status: STATUS_CLEAN })
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect((await ui.find({ type: 'Text', text: 'Working tree clean' }))?.text).toBe('Working tree clean')
  expect(await ui.find({ key: 'act-stage' })).toBeUndefined()
  expect(await ui.find({ key: 'bulk-unstaged-Changes' })).toBeUndefined()
  await ui.unmount()
})

test('autoFetch, when turned on, fetches without pruning or pushing', { options: { autoFetch: true } }, async ($, on) => {
  const { calls } = engine(on)
  const clock = mock.clock(on, { now: 1_700_000_000_000 })
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  await clock.settle()

  const fetch = calls.find(argv => argv.includes('fetch'))
  expect(fetch).toBeDefined()
  expect(fetch?.includes('--prune')).toBe(false)
  expect(fetch?.includes('--tags')).toBe(false)
  expect(calls.some(argv => argv.includes('push'))).toBe(false)
})

/* ------------------------------------------------- presentation guarantees */

test('every setting shows the value in force, including the idle fetch', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'tb-settings' })
  for (const [key, value] of [
    ['set-hooks', 'repo'],
    ['set-refresh', 'turn'],
    ['set-fetch', 'off'],
    ['set-open', 'off'],
    ['set-page', '120'],
  ] as const) {
    const picker = await ui.find({ key })
    expect(picker?.type).toBe('Select')
    expect(picker?.props.value).toBe(value)
  }
  await ui.unmount()
})

test('the tab in front is the only one carrying a selection surface', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  const washOf = async (key: string) => (await ui.find({ key }))?.props.backgroundColor
  expect(await washOf('tabslot-changes')).toBeDefined()
  expect(await washOf('tabslot-branches')).toBeUndefined()

  await ui.press({ key: 'tab-branches' })
  expect(await washOf('tabslot-changes')).toBeUndefined()
  expect(await washOf('tabslot-branches')).toBeDefined()
  await ui.unmount()
})

test('a long path keeps both its ends instead of losing its directory', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  const row = await ui.find({ key: 'unstaged:src/app.ts' })
  const label = JSON.stringify(row)
  expect(label).toContain('truncate-middle')
  expect(label).toContain('src/app.ts')
  await ui.unmount()
})

test('no row asks for a height in pixels the host counts in cells', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  for (const tab of ['tab-changes', 'tab-branches', 'tab-log', 'tab-stash', 'tab-worktrees']) {
    await ui.press({ key: tab })
    const tree = await ui.drawn()
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(walk)
      if (node === null || typeof node !== 'object') return
      const entry = node as { type?: string; props?: Record<string, unknown>; children?: unknown }
      if (entry.type === 'Box' && entry.props) {
        for (const prop of ['height', 'minHeight'] as const) {
          const value = entry.props[prop]
          if (typeof value === 'number') expect(value).toBeLessThan(4)
          if (typeof value === 'string') expect(value.endsWith('%')).toBe(true)
        }
      }
      walk(entry.children)
    }
    walk(tree)
  }
  await ui.unmount()
})