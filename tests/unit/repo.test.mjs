import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { absolutise, baseName, isGitSupported, joinPath, parseGitVersion } from '../../src/git/repo.ts'

/**
 * Path handling and the Git floor, without a Git process.
 *
 * Git reports POSIX separators on every platform, including Windows, so the
 * helpers work on strings rather than on `node:path`. These tests are what
 * stands behind the cross-platform claim in CI, which runs the same helpers on
 * a Windows runner against real repositories.
 */

describe('the Git version floor', () => {
  test('the version is read from the real banner shapes', () => {
    assert.deepEqual(parseGitVersion('git version 2.50.1 (Apple Git-155)'), { major: 2, minor: 50, raw: 'git version 2.50.1 (Apple Git-155)' })
    assert.deepEqual(parseGitVersion('git version 2.31.0'), { major: 2, minor: 31, raw: 'git version 2.31.0' })
    assert.deepEqual(parseGitVersion('git version 2.39.3.windows.1'), { major: 2, minor: 39, raw: 'git version 2.39.3.windows.1' })
  })

  test('2.31 is the floor, and anything older is refused', () => {
    for (const good of ['2.31', '2.39', '2.50', '3.0']) {
      assert.equal(isGitSupported(parseGitVersion(`git version ${good}.0`)), true, good)
    }
    for (const bad of ['2.30', '2.25', '1.99']) {
      assert.equal(isGitSupported(parseGitVersion(`git version ${bad}.0`)), false, bad)
    }
  })

  test('output that is not a version banner is not treated as supported', () => {
    assert.equal(isGitSupported(parseGitVersion('command not found')), false)
    assert.equal(isGitSupported(parseGitVersion('')), false)
  })
})

describe('path helpers', () => {
  test('joining never doubles or drops a separator', () => {
    assert.equal(joinPath('/repo', 'src', 'app.ts'), '/repo/src/app.ts')
    assert.equal(joinPath('/repo/', '/src/', 'app.ts'), '/repo/src/app.ts')
    assert.equal(joinPath('/repo', ''), '/repo')
    assert.equal(joinPath('C:/repo', 'src'), 'C:/repo/src')
  })

  test('the repository name is the last component', () => {
    assert.equal(baseName('/Users/someone/develop/app'), 'app')
    assert.equal(baseName('/Users/someone/develop/app/'), 'app')
    assert.equal(baseName('app'), 'app')
    assert.equal(baseName('C:/work/app'), 'app')
  })

  test('a relative git dir is resolved against the working tree', () => {
    assert.equal(absolutise('.git', '/repo/app'), '/repo/app/.git')
    assert.equal(absolutise('../shared/.git', '/repo/app'), '/repo/shared/.git')
    assert.equal(absolutise('/repo/app/.git', '/elsewhere'), '/repo/app/.git')
  })

  test('normalising removes empty and dot components', () => {
    assert.equal(absolutise('/repo//app/./.git', '/x'), '/repo/app/.git')
    assert.equal(absolutise('C:/repo/app', '/x'), 'C:/repo/app')
  })

  test('a path that would climb above the root stops at the root', () => {
    assert.equal(absolutise('/../../etc', '/x'), '/etc')
  })
})