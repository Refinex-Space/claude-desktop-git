import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  countPatchLines,
  fingerprintOf,
  hunksOnly,
  parseLog,
  parseNumstat,
  parseRemotes,
  parseScopedConfig,
  parseStash,
  parseStatus,
  parseTrack,
  parseUnmerged,
  parseWorktrees,
  splitNul,
  splitPatch,
  splitRecords,
} from '../../src/git/parse.ts'

const NUL = String.fromCharCode(0)
const rec = (...fields) => fields.join(NUL) + NUL
const oid = ch => ch.repeat(40)

describe('record splitting', () => {
  test('a trailing separator does not invent an empty record', () => {
    assert.deepEqual(splitNul(`a${NUL}b${NUL}`), ['a', 'b'])
    assert.deepEqual(splitNul(''), [])
  })

  test('git’s newline between records is stripped from the first field only', () => {
    const text = rec('one', 'x') + '\n' + rec('two', 'y')
    assert.deepEqual(splitRecords(text, 2), [['one', 'x'], ['two', 'y']])
  })

  test('a subject holding a newline keeps it', () => {
    const text = rec('one', 'line one\nline two')
    assert.deepEqual(splitRecords(text, 2), [['one', 'line one\nline two']])
  })

  test('a short record is dropped rather than misread', () => {
    assert.deepEqual(splitRecords(rec('only-one'), 2), [])
  })
})

describe('status porcelain v2', () => {
  const head = ['# branch.oid ' + oid('1'), '# branch.head main', '# branch.upstream origin/main', '# branch.ab +2 -3']

  test('branch, upstream and ahead/behind are read', () => {
    const status = parseStatus(head.join(NUL) + NUL)
    assert.equal(status.head.kind, 'branch')
    assert.equal(status.head.branch, 'main')
    assert.equal(status.upstream.ref, 'refs/remotes/origin/main')
    assert.equal(status.upstream.ahead, 2)
    assert.equal(status.upstream.behind, 3)
  })

  test('a detached HEAD is not a branch', () => {
    const status = parseStatus(['# branch.oid ' + oid('2'), '# branch.head (detached)'].join(NUL) + NUL)
    assert.equal(status.head.kind, 'detached')
    assert.equal(status.head.oid, oid('2'))
  })

  test('an unborn branch has no oid and no upstream', () => {
    const status = parseStatus(['# branch.oid (initial)', '# branch.head main'].join(NUL) + NUL)
    assert.equal(status.head.kind, 'unborn')
    assert.equal(status.head.branch, 'main')
    assert.equal(status.upstream, null)
  })

  test('one file can be staged and unstaged at once', () => {
    const line = `1 MM N... 100644 100644 100644 ${oid('a')} ${oid('b')} src/app.ts`
    const status = parseStatus([...head, line].join(NUL) + NUL)
    const entry = status.entries[0]
    assert.equal(entry.staged.code, 'M')
    assert.equal(entry.unstaged.code, 'M')
    assert.equal(status.counts.staged, 1)
    assert.equal(status.counts.unstaged, 1)
    assert.equal(status.entries.length, 1)
  })

  test('a rename keeps both paths, and the new one is the key', () => {
    const line = `2 R. N... 100644 100644 100644 ${oid('a')} ${oid('b')} R100 new/name.ts${NUL}old/name.ts`
    const status = parseStatus([...head, line].join(NUL) + NUL)
    const entry = status.entries[0]
    assert.equal(entry.path, 'new/name.ts')
    assert.equal(entry.origPath, 'old/name.ts')
    assert.equal(entry.staged.code, 'R')
  })

  test('unmerged, untracked and ignored entries are told apart', () => {
    const lines = [
      `u UU N... 100644 100644 100644 100644 ${oid('a')} ${oid('b')} ${oid('c')} both.txt`,
      '? new.txt',
      '! skipped.txt',
    ]
    const status = parseStatus([...head, ...lines].join(NUL) + NUL)
    assert.equal(status.counts.conflicted, 1)
    assert.equal(status.counts.untracked, 1)
    assert.equal(status.entries.find(e => e.path === 'both.txt').conflict, 'UU')
    assert.equal(status.entries.find(e => e.path === 'new.txt').isUntracked, true)
  })

  test('a path with spaces, unicode and a quote survives -z intact', () => {
    const path = 'a dir/中文 "quoted".ts'
    const status = parseStatus([...head, `? ${path}`].join(NUL) + NUL)
    assert.equal(status.entries[0].path, path)
  })

  test('the fingerprint moves with the tree and not with the read order', () => {
    const a = parseStatus([...head, '? a.txt'].join(NUL) + NUL)
    const b = parseStatus([...head, '? a.txt'].join(NUL) + NUL)
    const c = parseStatus([...head, '? b.txt'].join(NUL) + NUL)
    assert.equal(a.fingerprint, b.fingerprint)
    assert.notEqual(a.fingerprint, c.fingerprint)
    assert.notEqual(fingerprintOf('x'), fingerprintOf('y'))
  })

  test('ahead/behind parsing tolerates a missing upstream line', () => {
    assert.deepEqual(parseTrack('ahead 4'), { ahead: 4, behind: 0, gone: false })
    assert.deepEqual(parseTrack('behind 7'), { ahead: 0, behind: 7, gone: false })
    assert.deepEqual(parseTrack('gone'), { ahead: 0, behind: 0, gone: true })
  })
})

describe('log and stash records', () => {
  test('parents are split, so a merge keeps every one', () => {
    const text = rec(oid('1'), `${oid('2')} ${oid('3')}`, 'Ada', 'a@b.invalid', '1700000000', 'Ada', '1700000000', 'merge')
    const [commit] = parseLog(text)
    assert.deepEqual(commit.parents, [oid('2'), oid('3')])
    assert.equal(commit.subject, 'merge')
    assert.equal(commit.authorTime, 1700000000)
  })

  test('a root commit has no parents', () => {
    const [commit] = parseLog(rec(oid('1'), '', 'Ada', 'a@b.invalid', '1', 'Ada', '1', 'root'))
    assert.deepEqual(commit.parents, [])
  })

  test('a stash selector and its oid are both kept', () => {
    const [entry] = parseStash(rec('stash@{0}', oid('9'), 'WIP on main: 1234 message'))
    assert.equal(entry.selector, 'stash@{0}')
    assert.equal(entry.oid, oid('9'))
  })
})

describe('diff text', () => {
  const patch = [
    'diff --git a/a.txt b/a.txt',
    'index 1111111..2222222 100644',
    '--- a/a.txt',
    '+++ b/a.txt',
    '@@ -1,2 +1,3 @@',
    ' keep',
    '-gone',
    '+added',
    '+more',
    'diff --git a/b.txt b/b.txt',
    '--- a/b.txt',
    '+++ b/b.txt',
    '@@ -1 +1 @@',
    '-x',
    '+y',
  ].join('\n')

  test('a multi-file patch splits per file', () => {
    const files = splitPatch(patch)
    assert.equal(files.length, 2)
    assert.equal(files[0].header.includes('a/a.txt'), true)
    assert.equal(files[1].header.includes('a/b.txt'), true)
  })

  test('hunks drop the file header but keep the counts honest', () => {
    const hunks = hunksOnly(splitPatch(patch)[0].body)
    assert.equal(hunks.startsWith('@@'), true)
    assert.equal(hunks.includes('diff --git'), false)
    assert.deepEqual(countPatchLines(hunks), { additions: 2, deletions: 1 })
  })

  test('a removed line whose text starts with -- is still a removal', () => {
    const hunks = '@@ -1,1 +1,1 @@\n--- not a header\n+++ not a header either'
    assert.deepEqual(countPatchLines(hunks), { additions: 1, deletions: 1 })
  })

  test('numstat reads binary and rename forms', () => {
    const text = `1\t2\ta.txt${NUL}-\t-\timage.png${NUL}3\t0\t${NUL}old.ts${NUL}new.ts${NUL}`
    const files = parseNumstat(text)
    assert.equal(files.length, 3)
    assert.equal(files[0].additions, 1)
    assert.equal(files[1].isBinary, true)
    assert.equal(files[2].path, 'new.ts')
    assert.equal(files[2].origPath, 'old.ts')
  })
})

describe('remotes, worktrees, config and conflicts', () => {
  test('a remote’s fetch and push URLs are masked separately', () => {
    const text = 'origin\thttps://u:tok@host/a (fetch)\norigin\thttps://other:tok2@host/b (push)\n'
    const [remote] = parseRemotes(text)
    assert.equal(remote.name, 'origin')
    assert.equal(remote.fetchUrlSafe.includes('tok'), false)
    assert.equal(remote.pushUrlSafe.includes('tok2'), false)
    assert.equal(remote.fetchUrlSafe.includes('host/a'), true)
  })

  test('the current worktree is marked, a linked one is not', () => {
    const text = ['worktree /repo/main', 'HEAD ' + oid('1'), 'branch refs/heads/main', '', 'worktree /repo/wt', 'HEAD ' + oid('2'), 'branch refs/heads/topic', '', 'worktree /repo/detached', 'HEAD ' + oid('3'), 'detached', ''].join(NUL) + NUL
    const trees = parseWorktrees(text, '/repo/main')
    assert.equal(trees.length, 3)
    assert.equal(trees[0].isCurrent, true)
    assert.equal(trees[1].branch, 'topic')
    assert.equal(trees[2].branch, null)
  })

  test('scoped config keeps its scope, so a command-line override is visible', () => {
    const text = `local${NUL}core.hookspath\n.git/hooks${NUL}command${NUL}core.hookspath\n/dev/null${NUL}`
    const rows = parseScopedConfig(text)
    assert.equal(rows.length, 2)
    assert.equal(rows[0].scope, 'local')
    assert.equal(rows[1].scope, 'command')
    assert.equal(rows[1].value, '/dev/null')
  })

  test('unmerged stages are collected per path', () => {
    const text = `100644 ${oid('a')} 1\tboth.txt${NUL}100644 ${oid('b')} 2\tboth.txt${NUL}100644 ${oid('c')} 3\tboth.txt${NUL}`
    const map = parseUnmerged(text)
    assert.deepEqual([...map.get('both.txt')].sort(), [1, 2, 3])
  })
})