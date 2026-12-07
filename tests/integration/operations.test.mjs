import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import { Fixture, nodeExec, nodeFs, nodeResolvePath } from './harness.mjs'
import { Git, assertRevision, assertRelPath, assertBranchName, maskUrl } from '../../src/git/exec.ts'
import { GitError } from '../../src/git/types.ts'
import { resolveRepo } from '../../src/git/repo.ts'
import { loadStatus } from '../../src/git/read.ts'
import * as ops from '../../src/git/write.ts'

const git = cwd => new Git(nodeExec, cwd)

const live = []
function track(fx) {
  live.push(fx)
  return fx
}
process.on('exit', () => {
  for (const fx of live) {
    try { fx.cleanup() } catch {}
  }
})

async function contextFor(fx, mode = 'repo') {
  const repo = await resolveRepo(nodeExec, fx.root)
  return { git: git(fx.root), repo, hooks: mode === 'repo' ? { mode: 'repo', hooksPath: repo.hooksPath } : { mode: 'host' }, resolvePath: nodeResolvePath }
}

async function guardFor(fx, { withPaths = null, whole = true } = {}) {
  const status = await loadStatus(git(fx.root))
  const head = status.head
  const guard = {
    headOid: head.kind === 'unborn' ? null : head.oid,
    headBranch: head.kind === 'detached' ? null : head.branch,
  }
  if (whole) guard.fingerprint = status.fingerprint
  if (withPaths) {
    guard.paths = withPaths.map(path => {
      const entry = status.entries.find(item => item.path === path)
      return {
        path,
        staged: entry?.staged?.code,
        unstaged: entry?.unstaged?.code,
        untracked: entry?.isUntracked || undefined,
        conflict: entry?.conflict,
      }
    })
  }
  return guard
}

describe('argument safety', () => {
  test('revisions that could become options are refused', () => {
    for (const bad of ['--upload-pack=touch /tmp/pwn', '-x', 'a b', 'a\tb', 'refs/heads/x:y', 'a*b', 'a?b', 'a[b', 'a\\b']) {
      assert.throws(() => assertRevision(bad), GitError, `should refuse ${bad}`)
    }
  })

  test('ordinary revisions are accepted', () => {
    for (const good of ['HEAD', 'main', 'origin/main', 'refs/heads/topic', 'v1.2.3', 'abc1234', 'HEAD~3', 'HEAD^2', 'a..b', 'a...b', 'stash@{0}']) {
      assert.equal(assertRevision(good), good)
    }
  })

  test('paths must stay inside the working tree', () => {
    for (const bad of ['/etc/passwd', '../escape', 'a/../../b', ':!magic', '-rf', 'C:\\Windows']) {
      assert.throws(() => assertRelPath(bad), GitError, `should refuse ${bad}`)
    }
    assert.equal(assertRelPath('src/a b.txt'), 'src/a b.txt')
    assert.equal(assertRelPath('中文.txt'), '中文.txt')
  })

  test('branch names follow git rules', () => {
    for (const bad of ['-x', 'a b', 'a..b', 'a.lock', 'a/', '/a', 'a//b', 'refs/heads/x', 'a~b']) {
      assert.throws(() => assertBranchName(bad), GitError, `should refuse ${bad}`)
    }
    assert.equal(assertBranchName('feature/x-1'), 'feature/x-1')
  })

  test('credentials in URLs are masked', () => {
    assert.equal(maskUrl('https://user:token@host/repo.git'), 'https://***@host/repo.git')
    assert.equal(maskUrl('https://token@host/repo.git'), 'https://***@host/repo.git')
    assert.equal(maskUrl('git@github.com:owner/repo.git'), 'git@github.com:owner/repo.git')
    assert.equal(maskUrl('https://host/repo.git'), 'https://host/repo.git')
  })
})

describe('index operations', () => {
  let fx
  beforeEach(async () => {
    fx = track(new Fixture())
    await fx.init()
    await fx.commit('base', { 'a.txt': 'a\n', 'b.txt': 'b\n' })
  })
  after(() => fx?.cleanup())

  test('staging one path leaves the others alone', async () => {
    fx.write('a.txt', 'changed a\n')
    fx.write('b.txt', 'changed b\n')
    const guard = await guardFor(fx, { withPaths: ['a.txt'], whole: false })
    const result = await ops.stagePaths(await contextFor(fx), guard, ['a.txt'])
    assert.equal(result.ok, true)
    const status = await loadStatus(git(fx.root))
    assert.equal(status.entries.find(e => e.path === 'a.txt').staged.code, 'M')
    assert.equal(status.entries.find(e => e.path === 'b.txt').staged, undefined)
    assert.equal(fx.read('b.txt'), 'changed b\n', 'the working tree is untouched')
    fx.cleanup()
  })

  test('unstaging keeps the working tree content', async () => {
    fx.write('a.txt', 'changed\n')
    await fx.git(['add', 'a.txt'])
    const guard = await guardFor(fx, { withPaths: ['a.txt'], whole: false })
    const result = await ops.unstagePaths(await contextFor(fx), guard, ['a.txt'])
    assert.equal(result.ok, true)
    assert.equal(fx.read('a.txt'), 'changed\n')
    const status = await loadStatus(git(fx.root))
    assert.equal(status.entries.find(e => e.path === 'a.txt').staged, undefined)
    fx.cleanup()
  })

  test('unstaging works on an unborn branch', async () => {
    const fresh = new Fixture()
    await fresh.init()
    fresh.write('new.txt', 'x')
    await fresh.git(['add', 'new.txt'])
    const repo = await resolveRepo(nodeExec, fresh.root)
    const status = await loadStatus(git(fresh.root))
    const guard = { headOid: null, headBranch: 'main', paths: [{ path: 'new.txt', staged: 'A' }] }
    const result = await ops.unstagePaths({ git: git(fresh.root), repo, hooks: { mode: 'host' } }, guard, ['new.txt'])
    assert.equal(result.ok, true, result.detail)
    assert.equal(fresh.read('new.txt'), 'x')
    assert.equal((await loadStatus(git(fresh.root))).entries[0].isUntracked, true)
    void status
    fresh.cleanup()
  })

  test('a stale path expectation refuses the operation', async () => {
    fx.write('a.txt', 'changed\n')
    const guard = await guardFor(fx, { withPaths: ['a.txt'], whole: false })
    fx.write('a.txt', 'changed again\n')
    await fx.git(['add', 'a.txt'])
    const context = await contextFor(fx)
    await assert.rejects(() => ops.stagePaths(context, guard, ['a.txt']), /changed since/)
    fx.cleanup()
  })
})

describe('commit', () => {
  let fx
  beforeEach(async () => {
    fx = track(new Fixture())
    await fx.init()
    await fx.commit('base', { 'a.txt': 'a\n' })
  })
  after(() => fx?.cleanup())

  test('a commit runs the repository pre-commit hook and reports the real hash', async () => {
    fx.installHook('pre-commit', `echo ran >> "${fx.root}/hook.log"`)
    fx.write('a.txt', 'changed\n')
    await fx.git(['add', 'a.txt'])
    const guard = await guardFor(fx)
    const staged = (await loadStatus(git(fx.root))).entries.filter(e => e.staged)
    const result = await ops.commit(await contextFor(fx, 'repo'), guard, {
      message: 'with hooks',
      isAmend: false,
      expectedStaged: staged.map(e => ({ path: e.path, staged: e.staged.code })),
      allowEmpty: false,
    })
    assert.equal(result.ok, true, result.detail)
    assert.match(result.newOid, /^[0-9a-f]{40}$/)
    assert.equal(fx.read('hook.log'), 'ran\n')
    assert.equal((await fx.git(['log', '-1', '--format=%s'])).trim(), 'with hooks')
    fx.cleanup()
  })

  test('a failing hook aborts the commit and keeps the index and message', async () => {
    fx.installHook('pre-commit', 'echo "lint failed" >&2; exit 1')
    fx.write('a.txt', 'changed\n')
    await fx.git(['add', 'a.txt'])
    const before = (await fx.git(['rev-parse', 'HEAD'])).trim()
    const guard = await guardFor(fx)
    const result = await ops.commit(await contextFor(fx, 'repo'), guard, {
      message: 'should not land',
      isAmend: false,
      expectedStaged: [{ path: 'a.txt', staged: 'M' }],
      allowEmpty: false,
    })
    assert.equal(result.ok, false)
    assert.match(result.detail, /lint failed/)
    assert.equal((await fx.git(['rev-parse', 'HEAD'])).trim(), before)
    const status = await loadStatus(git(fx.root))
    assert.equal(status.entries.find(e => e.path === 'a.txt').staged.code, 'M')
    fx.cleanup()
  })

  test('the host policy leaves hooks disabled', async () => {
    fx.installHook('pre-commit', 'echo "should not run" >&2; exit 1')
    fx.write('a.txt', 'changed\n')
    await fx.git(['add', 'a.txt'])
    const guard = await guardFor(fx)
    const result = await ops.commit(await contextFor(fx, 'host'), guard, {
      message: 'host policy',
      isAmend: false,
      expectedStaged: [{ path: 'a.txt', staged: 'M' }],
      allowEmpty: false,
    })
    assert.equal(result.ok, true, result.detail)
    fx.cleanup()
  })

  test('a commit refuses when the index holds something else', async () => {
    fx.write('a.txt', 'changed\n')
    await fx.git(['add', 'a.txt'])
    const guard = await guardFor(fx)
    const context = await contextFor(fx)
    await assert.rejects(
      () => ops.commit(context, guard, { message: 'mismatch', isAmend: false, expectedStaged: [{ path: 'other.txt', staged: 'A' }], allowEmpty: false }),
      /Nothing was committed/,
    )
    fx.cleanup()
  })

  test('an empty message is refused before anything runs', async () => {
    fx.write('a.txt', 'changed\n')
    await fx.git(['add', 'a.txt'])
    const guard = await guardFor(fx)
    const context = await contextFor(fx)
    await assert.rejects(
      () => ops.commit(context, guard, { message: '   ', isAmend: false, expectedStaged: [{ path: 'a.txt', staged: 'M' }], allowEmpty: false }),
      /message is required/,
    )
    fx.cleanup()
  })

  test('a message with hashes, quotes and unicode is stored verbatim', async () => {
    fx.write('a.txt', 'changed\n')
    await fx.git(['add', 'a.txt'])
    const guard = await guardFor(fx)
    const message = '#123 fix: "quoted" 中文\n\nbody with $(echo nope) and `backticks`'
    const result = await ops.commit(await contextFor(fx), guard, {
      message,
      isAmend: false,
      expectedStaged: [{ path: 'a.txt', staged: 'M' }],
      allowEmpty: false,
    })
    assert.equal(result.ok, true, result.detail)
    assert.equal((await fx.git(['log', '-1', '--format=%B'])).trim(), message)
    fx.cleanup()
  })
})

describe('branches and sync', () => {
  let fx, remote
  beforeEach(async () => {
    fx = track(new Fixture())
    await fx.init()
    await fx.commit('c1')
    remote = track(new Fixture('cdg-remote-'))
    await remote.init({ bare: true })
    await fx.git(['remote', 'add', 'origin', remote.root])
    await fx.git(['push', '-q', '-u', 'origin', 'main'])
  })
  after(() => {
    fx?.cleanup()
    remote?.cleanup()
  })

  test('create and switch, rename, then safe-delete a branch', async () => {
    let guard = await guardFor(fx)
    assert.equal((await ops.createBranch(await contextFor(fx), guard, { name: 'feature/x', startPoint: 'HEAD', switchTo: true, track: false })).ok, true)
    assert.equal((await fx.git(['branch', '--show-current'])).trim(), 'feature/x')
    guard = await guardFor(fx)
    assert.equal((await ops.renameBranch(await contextFor(fx), guard, 'feature/x', 'feature/y')).ok, true)
    guard = await guardFor(fx)
    assert.equal((await ops.switchBranch(await contextFor(fx), guard, 'main')).ok, true)
    guard = await guardFor(fx)
    assert.equal((await ops.deleteBranch(await contextFor(fx), guard, 'feature/y')).ok, true)
    assert.ok(!(await fx.git(['branch', '--list'])).includes('feature/y'))
    fx.cleanup()
    remote.cleanup()
  })

  test('the current branch cannot be deleted', async () => {
    const guard = await guardFor(fx)
    const context = await contextFor(fx)
    await assert.rejects(() => ops.deleteBranch(context, guard, 'main'), /current branch/)
    fx.cleanup()
    remote.cleanup()
  })

  test('an unmerged branch is not force-deleted', async () => {
    await fx.git(['checkout', '-q', '-b', 'unmerged'])
    await fx.commit('unmerged work', { 'u.txt': 'u\n' })
    await fx.git(['checkout', '-q', 'main'])
    const guard = await guardFor(fx)
    const result = await ops.deleteBranch(await contextFor(fx), guard, 'unmerged')
    assert.equal(result.ok, false)
    assert.ok((await fx.git(['branch', '--list'])).includes('unmerged'))
    fx.cleanup()
    remote.cleanup()
  })

  test('switching refuses once HEAD has moved', async () => {
    const guard = await guardFor(fx)
    await fx.git(['branch', 'other'])
    await fx.git(['checkout', '-q', 'other'])
    const context = await contextFor(fx)
    await assert.rejects(() => ops.switchBranch(context, guard, 'main'), /HEAD moved/)
    assert.equal((await fx.git(['branch', '--show-current'])).trim(), 'other')
    fx.cleanup()
    remote.cleanup()
  })

  test('a baseline operation refuses when the working tree changed', async () => {
    await fx.git(['branch', 'other'])
    const guard = await guardFor(fx)
    fx.write('dirty.txt', 'x')
    const context = await contextFor(fx)
    await assert.rejects(() => ops.switchBranch(context, guard, 'other'), /working tree or index changed/)
    assert.equal((await fx.git(['branch', '--show-current'])).trim(), 'main')
    fx.cleanup()
    remote.cleanup()
  })

  test('fetch, fast-forward pull and push work against a bare remote', async () => {
    await fx.commit('local work')
    const guard = await guardFor(fx)
    assert.equal((await ops.push(await contextFor(fx), guard, 'origin', 'main', 'main', true)).ok, true)
    assert.equal((await ops.fetch(await contextFor(fx), 'origin', { prune: false, tags: false })).ok, true)

    const guard2 = await guardFor(fx)
    const pulled = await ops.pull(await contextFor(fx), guard2, 'origin', 'main', 'ff-only')
    assert.equal(pulled.ok, true, pulled.detail)
    fx.cleanup()
    remote.cleanup()
  })

  test('a diverged pull with ff-only refuses instead of rewriting history', async () => {
    // Advance the remote from a second working copy.
    const other = new Fixture('cdg-other-')
    await other.git(['clone', '-q', remote.root, other.root])
    await other.git(['config', 'user.email', 'o@example.invalid'])
    await other.git(['config', 'user.name', 'Other'])
    other.write('remote.txt', 'r\n')
    await other.git(['add', '-A'])
    await other.git(['commit', '-q', '-m', 'remote only'])
    await other.git(['push', '-q', 'origin', 'main'])
    other.cleanup()

    await fx.commit('local only')
    await fx.git(['fetch', '-q', 'origin'])
    const guard = await guardFor(fx)
    const result = await ops.pull(await contextFor(fx), guard, 'origin', 'main', 'ff-only')
    assert.equal(result.ok, false)
    assert.match(result.detail, /Not possible to fast-forward|divergent|fatal/i)
    assert.equal((await fx.git(['log', '-1', '--format=%s'])).trim(), 'local only')
    fx.cleanup()
    remote.cleanup()
  })

  test('a non-fast-forward push is refused, never forced', async () => {
    const other = new Fixture('cdg-other2-')
    await other.git(['clone', '-q', remote.root, other.root])
    await other.git(['config', 'user.email', 'o@example.invalid'])
    await other.git(['config', 'user.name', 'Other'])
    other.write('remote.txt', 'r\n')
    await other.git(['add', '-A'])
    await other.git(['commit', '-q', '-m', 'remote ahead'])
    await other.git(['push', '-q', 'origin', 'main'])
    other.cleanup()

    await fx.commit('local diverged')
    const guard = await guardFor(fx)
    const result = await ops.push(await contextFor(fx), guard, 'origin', 'main', 'main', false)
    assert.equal(result.ok, false)
    assert.match(result.detail, /fetch first|non-fast-forward|rejected/i)
    fx.cleanup()
    remote.cleanup()
  })

  test('tags are created, pushed and deleted explicitly', async () => {
    let guard = await guardFor(fx)
    assert.equal((await ops.createTag(await contextFor(fx), guard, 'v9', 'HEAD', 'release nine')).ok, true)
    assert.equal((await ops.pushTag(await contextFor(fx), 'origin', 'v9')).ok, true)
    assert.ok((await remote.git(['tag', '--list'])).includes('v9'))
    guard = await guardFor(fx)
    assert.equal((await ops.deleteTag(await contextFor(fx), guard, 'v9')).ok, true)
    assert.ok((await remote.git(['tag', '--list'])).includes('v9'), 'deleting locally does not touch the remote')
    fx.cleanup()
    remote.cleanup()
  })
})

describe('integration operations and recovery', () => {
  let fx
  beforeEach(async () => {
    fx = track(new Fixture())
    await fx.init()
    await fx.commit('base', { 'shared.txt': 'base\n' })
    await fx.git(['checkout', '-q', '-b', 'side'])
    await fx.commit('side work', { 'shared.txt': 'side\n' })
    await fx.git(['checkout', '-q', 'main'])
    await fx.commit('main work', { 'shared.txt': 'main\n' })
  })
  after(() => fx?.cleanup())

  test('a conflicting merge is left in place and can be aborted', async () => {
    const guard = await guardFor(fx)
    const result = await ops.merge(await contextFor(fx), guard, { source: 'side', strategy: 'default', message: null })
    assert.equal(result.ok, false)
    assert.equal((await loadStatus(git(fx.root))).counts.conflicted, 1)
    const aborted = await ops.advanceOperation(await contextFor(fx), 'merge', 'abort')
    assert.equal(aborted.ok, true, aborted.detail)
    assert.equal((await loadStatus(git(fx.root))).isClean, true)
    assert.equal(fx.read('shared.txt'), 'main\n')
    fx.cleanup()
  })

  test('a clean merge lands and keeps both histories', async () => {
    await fx.git(['checkout', '-q', '-b', 'clean-side', 'main'])
    fx.write('only-side.txt', 'x\n')
    await fx.git(['add', '-A'])
    await fx.git(['commit', '-q', '-m', 'side extra'])
    await fx.git(['checkout', '-q', 'main'])
    const guard = await guardFor(fx)
    const result = await ops.merge(await contextFor(fx), guard, { source: 'clean-side', strategy: 'no-ff', message: null })
    assert.equal(result.ok, true, result.detail)
    assert.equal((await fx.git(['log', '-1', '--format=%P'])).trim().split(' ').length, 2)
    fx.cleanup()
  })

  test('a conflicting rebase can be aborted without losing the branch', async () => {
    await fx.git(['checkout', '-q', 'side'])
    const before = (await fx.git(['rev-parse', 'HEAD'])).trim()
    const guard = await guardFor(fx)
    const result = await ops.rebase(await contextFor(fx), guard, 'main')
    assert.equal(result.ok, false)
    const aborted = await ops.advanceOperation(await contextFor(fx), 'rebase', 'abort')
    assert.equal(aborted.ok, true, aborted.detail)
    assert.equal((await fx.git(['rev-parse', 'HEAD'])).trim(), before)
    assert.equal((await fx.git(['branch', '--show-current'])).trim(), 'side')
    fx.cleanup()
  })

  test('cherry-pick applies a commit and revert undoes it', async () => {
    await fx.git(['checkout', '-q', '-b', 'pick-target', 'HEAD~1'])
    const source = (await fx.git(['rev-parse', 'side'])).trim()
    let guard = await guardFor(fx)
    const picked = await ops.cherryPick(await contextFor(fx), guard, [source], null)
    assert.equal(picked.ok, true, picked.detail)
    assert.equal(fx.read('shared.txt'), 'side\n')
    guard = await guardFor(fx)
    const reverted = await ops.revert(await contextFor(fx), guard, ['HEAD'], null)
    assert.equal(reverted.ok, true, reverted.detail)
    assert.equal(fx.read('shared.txt'), 'base\n')
    fx.cleanup()
  })

  test('stash push, apply and drop by object id', async () => {
    fx.write('shared.txt', 'work in progress\n')
    let guard = await guardFor(fx)
    const pushed = await ops.stashPush(await contextFor(fx), guard, 'wip', false, null)
    assert.equal(pushed.ok, true, pushed.detail)
    assert.equal(fx.read('shared.txt'), 'main\n')
    const oid = (await fx.git(['rev-parse', 'stash@{0}'])).trim()
    guard = await guardFor(fx)
    const applied = await ops.stashApply(await contextFor(fx), guard, oid, false)
    assert.equal(applied.ok, true, applied.detail)
    assert.equal(fx.read('shared.txt'), 'work in progress\n')
    const dropped = await ops.stashDrop(await contextFor(fx), 'stash@{0}', oid)
    assert.equal(dropped.ok, true, dropped.detail)
    assert.equal((await fx.git(['stash', 'list'])).trim(), '')
    fx.cleanup()
  })

  test('dropping a stash whose selector moved is refused', async () => {
    fx.write('shared.txt', 'one\n')
    await fx.git(['stash', 'push', '-q', '-m', 'first'])
    const firstOid = (await fx.git(['rev-parse', 'stash@{0}'])).trim()
    fx.write('shared.txt', 'two\n')
    await fx.git(['stash', 'push', '-q', '-m', 'second'])
    const context = await contextFor(fx)
    await assert.rejects(() => ops.stashDrop(context, 'stash@{0}', firstOid), /stash list changed/)
    assert.equal((await fx.git(['stash', 'list'])).trim().split('\n').filter(Boolean).length, 2)
    fx.cleanup()
  })

  test('discarding unstaged work restores from the index, not from HEAD', async () => {
    fx.write('shared.txt', 'staged version\n')
    await fx.git(['add', 'shared.txt'])
    fx.write('shared.txt', 'unstaged version\n')
    const guard = await guardFor(fx, { withPaths: ['shared.txt'] })
    const result = await ops.discardUnstaged(await contextFor(fx), guard, ['shared.txt'])
    assert.equal(result.ok, true, result.detail)
    assert.equal(fx.read('shared.txt'), 'staged version\n')
    fx.cleanup()
  })

  test('discard refuses an untracked path', async () => {
    fx.write('fresh.txt', 'x')
    const guard = await guardFor(fx, { withPaths: ['fresh.txt'] })
    const context = await contextFor(fx)
    await assert.rejects(() => ops.discardUnstaged(context, guard, ['fresh.txt']), /Untracked files/)
    assert.equal(fx.read('fresh.txt'), 'x')
    fx.cleanup()
  })
})

describe('worktrees', () => {
  let fx
  before(async () => {
    fx = track(new Fixture())
    await fx.init()
    await fx.commit('base')
  })
  after(() => fx.cleanup())

  test('a worktree is added and removed, and the session tree is protected', async () => {
    const target = fx.tempDir('cdg-wt-') + '/tree'
    const added = await ops.addWorktree(await contextFor(fx), target, { newBranch: 'wt-branch', startPoint: 'HEAD' })
    assert.equal(added.ok, true, added.detail)
    const repo = await resolveRepo(nodeExec, fx.root)
    const context = await contextFor(fx)
    await assert.rejects(() => ops.removeWorktree(context, repo, fx.root), /own working tree/)
    const removed = await ops.removeWorktree(await contextFor(fx), repo, target)
    assert.equal(removed.ok, true, removed.detail)
    await fx.git(['branch', '-D', 'wt-branch'])
  })

  test('a worktree with local changes is not force-removed', async () => {
    const target = fx.tempDir('cdg-wt2-') + '/tree'
    await ops.addWorktree(await contextFor(fx), target, { newBranch: 'wt-dirty', startPoint: 'HEAD' })
    const { writeFileSync } = await import('node:fs')
    writeFileSync(target + '/file.txt', 'dirty\n')
    const repo = await resolveRepo(nodeExec, fx.root)
    const result = await ops.removeWorktree(await contextFor(fx), repo, target)
    assert.equal(result.ok, false)
    await fx.git(['worktree', 'remove', '--force', target])
    await fx.git(['branch', '-D', 'wt-dirty'])
  })
})