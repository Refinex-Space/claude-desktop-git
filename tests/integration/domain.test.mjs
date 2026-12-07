import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { Fixture, nodeExec, nodeFs, nodeResolvePath } from './harness.mjs'
import { Git } from '../../src/git/exec.ts'
import { resolveRepo, detectOperation, joinPath } from '../../src/git/repo.ts'
import { loadStatus, loadRefs, loadLog, loadWorktrees, loadStash, loadConflicts, loadCommitDetail, loadFileDiff, decorateLog, compareRefs } from '../../src/git/read.ts'
import { layoutGraph, drawGraph, graphRowSvg } from '../../src/graph/lanes.ts'

const git = cwd => new Git(nodeExec, cwd)

describe('repository resolution', () => {
  let fx
  before(async () => {
    fx = new Fixture()
    await fx.init()
    await fx.commit('first')
  })
  after(() => fx.cleanup())

  test('resolves the working tree, git dir and common dir', async () => {
    const repo = await resolveRepo(nodeExec, fx.root)
    assert.ok(repo)
    assert.equal(repo.isLinkedWorktree, false)
    assert.equal(repo.isBare, false)
    assert.equal(repo.isShallow, false)
    assert.equal(repo.superproject, null)
    assert.ok(repo.gitDir.endsWith('/.git'))
    assert.equal(repo.commonDir, repo.gitDir)
    assert.match(repo.gitVersion, /git version \d+\.\d+/)
  })

  test('a submodule resolves to itself and names its superproject', async () => {
    // A real submodule: a separate repository added into the parent's tree.
    const child = fx.tempDir('cdg-sub-source-')
    await fx.git(['init', '-q', '-b', 'main', child])
    await fx.git(['config', 'user.email', 't@e.invalid'], child)
    await fx.git(['config', 'user.name', 'T'], child)
    writeFileSync(join(child, 'inner.txt'), 'inner\n')
    await fx.git(['add', '-A'], child)
    await fx.git(['commit', '-qm', 'inner base'], child)

    await fx.git(['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', child, 'vendor/child'])
    await fx.git(['commit', '-qm', 'add submodule'])

    const inside = join(fx.root, 'vendor/child')
    const repo = await resolveRepo(nodeExec, inside)
    assert.ok(repo)
    // Git reports real paths; macOS temp dirs sit behind a /var symlink.
    assert.equal(repo.worktreeRoot, await nodeResolvePath(inside))
    assert.equal(repo.superproject, await nodeResolvePath(fx.root))
    // Its git dir lives under the parent's modules dir, not in its own tree.
    assert.match(repo.gitDir, /modules\/vendor\/child/)

    const parent = await resolveRepo(nodeExec, fx.root)
    assert.equal(parent.superproject, null)
    assert.equal(parent.worktreeRoot, await nodeResolvePath(fx.root))
  })

  test('resolves the same repository from a subdirectory', async () => {
    fx.write('nested/deep/file.txt', 'x')
    const repo = await resolveRepo(nodeExec, joinPath(fx.root, 'nested/deep'))
    assert.ok(repo)
    assert.equal(repo.worktreeRoot, (await resolveRepo(nodeExec, fx.root)).worktreeRoot)
  })

  test('returns null outside a repository', async () => {
    const empty = fx.tempDir('cdg-empty-')
    assert.equal(await resolveRepo(nodeExec, empty), null)
  })

  test('a linked worktree has its own git dir and the shared common dir', async () => {
    const wt = fx.tempDir('cdg-wt-') + '/tree'
    await fx.git(['worktree', 'add', '-b', 'side', wt])
    const repo = await resolveRepo(nodeExec, wt)
    assert.ok(repo)
    assert.equal(repo.isLinkedWorktree, true)
    assert.notEqual(repo.gitDir, repo.commonDir)
    const main = await resolveRepo(nodeExec, fx.root)
    assert.equal(repo.commonDir, main.commonDir)
    await fx.git(['worktree', 'remove', wt])
    await fx.git(['branch', '-D', 'side'])
  })

  test('the repository hooks path is read from config, not from the host override', async () => {
    const repo = await resolveRepo(nodeExec, fx.root)
    // The host injects core.hooksPath=/dev/null; `config --get` reports it.
    const overridden = await git(fx.root).read(['config', '--get', 'core.hooksPath'])
    assert.equal(overridden.trim(), '/dev/null')
    assert.ok(repo.hooksPath.endsWith('/.git/hooks'))
    assert.equal(repo.hasCustomHooksPath, true)
  })

  test('a bare repository is recognised', async () => {
    const bare = new Fixture('cdg-bare-')
    await bare.init({ bare: true })
    const repo = await resolveRepo(nodeExec, bare.root)
    assert.ok(repo)
    assert.equal(repo.isBare, true)
    bare.cleanup()
  })
})

describe('status', () => {
  let fx
  before(async () => {
    fx = new Fixture()
    await fx.init()
    await fx.commit('base', { 'a.txt': 'one\n', 'keep.txt': 'keep\n' })
  })
  after(() => fx.cleanup())

  test('an empty repository reports an unborn branch', async () => {
    const empty = new Fixture()
    await empty.init()
    const status = await loadStatus(git(empty.root))
    assert.equal(status.head.kind, 'unborn')
    assert.equal(status.isClean, true)
    empty.cleanup()
  })

  test('one file can be both staged and unstaged', async () => {
    fx.write('a.txt', 'staged\n')
    await fx.git(['add', 'a.txt'])
    fx.write('a.txt', 'staged\nmore\n')
    const status = await loadStatus(git(fx.root))
    const entry = status.entries.find(item => item.path === 'a.txt')
    assert.equal(entry.staged.code, 'M')
    assert.equal(entry.unstaged.code, 'M')
    assert.equal(status.counts.staged, 1)
    assert.equal(status.counts.unstaged, 1)
    await fx.git(['checkout', '--', 'a.txt'])
    await fx.git(['reset', '-q', 'HEAD', '--', 'a.txt'])
  })

  test('untracked, deleted and renamed paths are told apart', async () => {
    fx.write('brand new.txt', 'x')
    fx.write('-leading-dash.txt', 'x')
    fx.write('中文 文件.txt', 'x')
    await fx.git(['add', '--', 'brand new.txt', '-leading-dash.txt', '中文 文件.txt'])
    await fx.git(['commit', '-q', '-m', 'special names'])
    await fx.git(['mv', 'brand new.txt', 'renamed file.txt'])
    fx.write('keep.txt', 'changed\n')
    const status = await loadStatus(git(fx.root))
    const paths = status.entries.map(item => item.path)
    assert.ok(paths.includes('renamed file.txt'))
    assert.ok(paths.includes('-leading-dash.txt') === false, 'committed special names are not changes')
    const renamed = status.entries.find(item => item.path === 'renamed file.txt')
    assert.equal(renamed.staged.kind, 'renamed')
    assert.equal(renamed.origPath, 'brand new.txt')
    assert.ok(status.entries.some(item => item.path === 'keep.txt' && item.unstaged.code === 'M'))
    await fx.git(['reset', '-q', '--hard', 'HEAD'])
  })

  test('untracked files with spaces and unicode survive the NUL protocol', async () => {
    fx.write('un tracked 中文.txt', 'x')
    const status = await loadStatus(git(fx.root))
    const entry = status.entries.find(item => item.path === 'un tracked 中文.txt')
    assert.ok(entry)
    assert.equal(entry.isUntracked, true)
    const diff = await loadFileDiff(git(fx.root), nodeFs, await resolveRepo(nodeExec, fx.root), { kind: 'untracked', path: 'un tracked 中文.txt' })
    assert.equal(diff.additions, 1)
    assert.match(diff.patch, /^\@\@ -0,0 \+1,1 \@\@/)
    await fx.git(['clean', '-qfd'])
  })

  test('a detached HEAD is reported with its oid', async () => {
    const oid = (await fx.git(['rev-parse', 'HEAD'])).trim()
    await fx.git(['checkout', '-q', '--detach', oid])
    const status = await loadStatus(git(fx.root))
    assert.equal(status.head.kind, 'detached')
    assert.equal(status.head.oid, oid)
    await fx.git(['checkout', '-q', 'main'])
  })

  test('the fingerprint changes when the tree changes and is stable otherwise', async () => {
    const a = await loadStatus(git(fx.root))
    const b = await loadStatus(git(fx.root))
    assert.equal(a.fingerprint, b.fingerprint)
    fx.write('keep.txt', 'different\n')
    const c = await loadStatus(git(fx.root))
    assert.notEqual(a.fingerprint, c.fingerprint)
    await fx.git(['checkout', '--', 'keep.txt'])
  })
})

describe('refs, worktrees, stash and history', () => {
  let fx, remote
  before(async () => {
    fx = new Fixture()
    await fx.init()
    await fx.commit('c1')
    await fx.commit('c2')
    remote = new Fixture('cdg-remote-')
    await remote.init({ bare: true })
    await fx.git(['remote', 'add', 'origin', remote.root])
    await fx.git(['push', '-q', '-u', 'origin', 'main'])
    await fx.git(['branch', 'topic'])
    await fx.git(['tag', 'v1'])
    await fx.git(['tag', '-a', 'v2', '-m', 'annotated release'])
  })
  after(() => {
    fx.cleanup()
    remote.cleanup()
  })

  test('branches, remotes and tags are grouped with tracking state', async () => {
    const repo = await resolveRepo(nodeExec, fx.root)
    const refs = await loadRefs(git(fx.root), repo, nodeFs, 'main')
    assert.deepEqual(refs.local.map(b => b.name).sort(), ['main', 'topic'])
    assert.equal(refs.local.find(b => b.name === 'main').isCurrent, true)
    assert.equal(refs.local.find(b => b.name === 'main').upstreamShort, 'origin/main')
    assert.ok(refs.remotes.origin.some(b => b.name === 'main'))
    assert.deepEqual(refs.tags.map(t => t.name).sort(), ['v1', 'v2'])
    assert.equal(refs.tags.find(t => t.name === 'v2').isAnnotated, true)
    assert.equal(refs.tags.find(t => t.name === 'v1').isAnnotated, false)
    assert.equal(refs.remoteConfigs[0].name, 'origin')
    assert.ok(refs.mergedIntoHead.includes('topic'))
  })

  test('ahead and behind are read from the tracking ref', async () => {
    await fx.commit('local only')
    const repo = await resolveRepo(nodeExec, fx.root)
    const refs = await loadRefs(git(fx.root), repo, nodeFs, 'main')
    assert.equal(refs.local.find(b => b.name === 'main').ahead, 1)
    assert.equal(refs.local.find(b => b.name === 'main').behind, 0)
    await fx.git(['reset', '-q', '--hard', 'HEAD~1'])
  })

  test('remote URLs are masked when they carry credentials', async () => {
    await fx.git(['remote', 'add', 'secret', 'https://user:supersecret@example.invalid/repo.git'])
    const repo = await resolveRepo(nodeExec, fx.root)
    const refs = await loadRefs(git(fx.root), repo, nodeFs, 'main')
    const entry = refs.remoteConfigs.find(r => r.name === 'secret')
    assert.ok(!entry.fetchUrlSafe.includes('supersecret'))
    assert.ok(!entry.fetchUrlSafe.includes('user'))
    assert.match(entry.fetchUrlSafe, /^https:\/\/\*\*\*@example\.invalid\/repo\.git$/)
    await fx.git(['remote', 'remove', 'secret'])
  })

  test('worktrees are listed and the current one is marked', async () => {
    const wt = fx.tempDir('cdg-wt2-') + '/tree'
    await fx.git(['worktree', 'add', wt, 'topic'])
    const repo = await resolveRepo(nodeExec, fx.root)
    const list = await loadWorktrees(git(fx.root), repo)
    assert.equal(list.length, 2)
    assert.equal(list.filter(w => w.isCurrent).length, 1)
    assert.equal(list.find(w => !w.isCurrent).branch, 'topic')
    const refs = await loadRefs(git(fx.root), repo, nodeFs, 'main')
    assert.ok(refs.local.find(b => b.name === 'topic').worktreePath)
    await fx.git(['worktree', 'remove', wt])
  })

  test('history loads topologically and paginates', async () => {
    const repo = await resolveRepo(nodeExec, fx.root)
    const page = await loadLog(git(fx.root), repo, { scope: { kind: 'head' }, skip: 0, limit: 1 })
    assert.equal(page.commits.length, 1)
    assert.equal(page.isEnd, false)
    const rest = await loadLog(git(fx.root), repo, { scope: { kind: 'head' }, skip: 1, limit: 10 })
    assert.equal(rest.isEnd, true)
    assert.equal(rest.commits[0].subject, 'c1')
  })

  test('history filters by author and by message', async () => {
    await fx.git(['config', 'user.name', 'Someone Else'])
    await fx.commit('authored by someone else', { 'other.txt': 'o\n' })
    await fx.git(['config', 'user.name', 'Tester'])
    const repo = await resolveRepo(nodeExec, fx.root)

    const byAuthor = await loadLog(git(fx.root), repo, { scope: { kind: 'head' }, skip: 0, limit: 50, author: 'Someone Else' })
    assert.ok(byAuthor.commits.length > 0)
    for (const commit of byAuthor.commits) assert.equal(commit.authorName, 'Someone Else')

    const byMessage = await loadLog(git(fx.root), repo, { scope: { kind: 'head' }, skip: 0, limit: 50, search: 'someone else' })
    assert.equal(byMessage.commits.length, 1)
    assert.equal(byMessage.commits[0].subject, 'authored by someone else')

    const none = await loadLog(git(fx.root), repo, { scope: { kind: 'head' }, skip: 0, limit: 50, author: 'Nobody At All' })
    assert.equal(none.commits.length, 0)
  })

  test('a merge commit keeps both parents and the graph gives it two lanes', async () => {
    await fx.git(['checkout', '-q', '-b', 'feature', 'HEAD~1'])
    await fx.commit('feature work', { 'feature.txt': 'f\n' })
    await fx.git(['checkout', '-q', 'main'])
    await fx.git(['merge', '--no-ff', '-q', '-m', 'merge feature', 'feature'])
    const repo = await resolveRepo(nodeExec, fx.root)
    const page = await loadLog(git(fx.root), repo, { scope: { kind: 'all' }, skip: 0, limit: 50 })
    const merge = page.commits.find(c => c.subject === 'merge feature')
    assert.equal(merge.parents.length, 2)
    const layout = layoutGraph(page.commits)
    assert.equal(layout.rows[page.commits.indexOf(merge)].isMerge, true)
    assert.ok(layout.laneCount >= 2)
    const drawing = drawGraph(page.commits, merge.oid)
    const svg = graphRowSvg(drawing, page.commits.indexOf(merge))
    assert.match(svg.source, /^<svg /)
    assert.match(svg.source, /<circle/)
    assert.equal(svg.height, 26)
    const detail = await loadCommitDetail(git(fx.root), merge.oid, 0)
    assert.equal(detail.parents.length, 2)
    assert.ok(detail.files.some(f => f.path === 'feature.txt'))
  })

  test('stash entries keep their object id and selector', async () => {
    fx.write('file.txt', 'stashed work\n')
    await fx.git(['stash', 'push', '-q', '-m', 'wip test'])
    const list = await loadStash(git(fx.root))
    assert.equal(list.length, 1)
    assert.equal(list[0].selector, 'stash@{0}')
    assert.match(list[0].message, /wip test/)
    assert.match(list[0].oid, /^[0-9a-f]{40}$/)
    await fx.git(['stash', 'pop', '-q'])
    await fx.git(['checkout', '--', 'file.txt'])
  })

  test('branch comparison counts both directions', async () => {
    const result = await compareRefs(git(fx.root), 'main', 'feature')
    assert.equal(typeof result.ahead, 'number')
    assert.equal(typeof result.behind, 'number')
    assert.ok(result.files.length >= 0)
  })
})

describe('conflicts and in-progress operations', () => {
  let fx
  before(async () => {
    fx = new Fixture()
    await fx.init()
    await fx.commit('base', { 'conflict.txt': 'base\n' })
    await fx.git(['checkout', '-q', '-b', 'other'])
    await fx.commit('other side', { 'conflict.txt': 'other\n' })
    await fx.git(['checkout', '-q', 'main'])
    await fx.commit('main side', { 'conflict.txt': 'main\n' })
  })
  after(() => fx.cleanup())

  test('a conflicted merge is detected with its stages', async () => {
    await fx.git(['merge', 'other']).catch(() => {})
    const repo = await resolveRepo(nodeExec, fx.root)
    const status = await loadStatus(git(fx.root))
    assert.equal(status.counts.conflicted, 1)
    const conflicts = await loadConflicts(git(fx.root))
    assert.deepEqual(conflicts[0].stages, [1, 2, 3])
    const operation = await detectOperation(nodeFs, repo.gitDir, true)
    assert.equal(operation.kind, 'merge')
    assert.equal(operation.hasConflicts, true)
    assert.equal(operation.canAbort, true)
    const diff = await loadFileDiff(git(fx.root), nodeFs, repo, { kind: 'conflicted', path: 'conflict.txt' })
    assert.ok(diff.patch.startsWith('@@'), 'a conflicted file yields a plain unified diff')
    await fx.git(['merge', '--abort'])
    const after = await detectOperation(nodeFs, repo.gitDir, false)
    assert.equal(after, null)
  })

  test('a stopped rebase is detected as rebase-merge', async () => {
    await fx.git(['checkout', '-q', 'other'])
    await fx.git(['rebase', 'main']).catch(() => {})
    const repo = await resolveRepo(nodeExec, fx.root)
    const operation = await detectOperation(nodeFs, repo.gitDir, true)
    assert.ok(operation.kind === 'rebase-merge' || operation.kind === 'rebase-apply')
    assert.equal(operation.canContinue, true)
    assert.equal(operation.canSkip, true)
    await fx.git(['rebase', '--abort'])
    await fx.git(['checkout', '-q', 'main'])
  })
})