import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  assertArg,
  assertBranchName,
  assertRelPath,
  assertRemoteName,
  assertRevision,
  maskUrl,
} from '../../src/git/exec.ts'

/**
 * Input validation. Everything here is a value a repository, a ref name or a
 * text field can hand the panel; none of it may reach git as an option.
 */

describe('argument validation', () => {
  test('the shared gate refuses empty, NUL-bearing and over-long arguments', () => {
    const nul = String.fromCharCode(0)
    for (const bad of ['', `a${nul}b`, 'x'.repeat(9000)]) {
      assert.throws(() => assertArg(bad, 'value'), /./)
    }
    assert.equal(assertArg('a plain value', 'value'), 'a plain value')
  })

  test('an option-looking value is refused by every named validator', () => {
    for (const bad of ['--force', '-d', '--upload-pack=touch /tmp/x', '-']) {
      assert.throws(() => assertRevision(bad), /./)
      assert.throws(() => assertBranchName(bad), /./)
      assert.throws(() => assertRemoteName(bad), /./)
      assert.throws(() => assertRelPath(bad), /./)
    }
  })

  test('a NUL or newline never survives into an argv', () => {
    const nul = String.fromCharCode(0)
    assert.throws(() => assertArg(`a${nul}b`, 'value'), /./)
    assert.throws(() => assertRevision('main\n--force'), /./)
    assert.throws(() => assertRelPath(`a${nul}b`), /./)
  })

  test('revisions keep the syntax git needs and drop the rest', () => {
    for (const good of ['HEAD', 'main', 'a1b2c3d', 'HEAD~3', 'HEAD^2', 'v1.2.3', 'stash@{0}', 'origin/main', 'release/2026-12', 'main..topic']) {
      assert.equal(assertRevision(good), good)
    }
    for (const bad of ['a b', 'HEAD;', 'main|cat', '*', 'refs/heads/[x]', 'a:b', 'HEAD@{upstream}', '\\', 'a$(id)', 'a&b', 'a`id`', 'main....topic']) {
      assert.throws(() => assertRevision(bad), /./)
    }
  })

  test('branch names follow git check-ref-format, not a guess', () => {
    for (const good of ['feature/x', 'release-1.2', 'ünïcødé', 'a.b.c']) {
      assert.equal(assertBranchName(good), good)
    }
    for (const bad of ['a..b', 'a b', 'a~b', 'a^b', 'a:b', 'a?b', 'a*b', 'a[b', 'a\\b', '/lead', 'trail/', 'trail.', '@', 'a//b', 'a@{b']) {
      assert.throws(() => assertBranchName(bad), /./)
    }
  })

  test('paths stay inside the working tree', () => {
    for (const good of ['src/app.ts', 'a b/c.txt', '中文/文件.md', '.hidden', 'a'.repeat(300)]) {
      assert.equal(assertRelPath(good), good)
    }
    for (const bad of ['/etc/passwd', '../outside', 'a/../../b', './a', '', 'a//b']) {
      assert.throws(() => assertRelPath(bad), /./)
    }
  })

  test('a remote name is a name, not a URL or a flag', () => {
    assert.equal(assertRemoteName('origin'), 'origin')
    assert.equal(assertRemoteName('up-stream_2'), 'up-stream_2')
    for (const bad of ['https://x/y', 'a b', 'a/b', '--all']) {
      assert.throws(() => assertRemoteName(bad), /./)
    }
  })
})

describe('credential masking', () => {
  test('user:password in an https URL is dropped', () => {
    const masked = maskUrl('https://alice:ghp_supersecret@github.com/owner/repo.git')
    assert.equal(masked.includes('ghp_supersecret'), false)
    assert.equal(masked.includes('alice'), false)
    assert.equal(masked.includes('github.com/owner/repo.git'), true)
  })

  test('a bare token userinfo is dropped too', () => {
    const masked = maskUrl('https://oauth2:token-value@git.example.com/a/b')
    assert.equal(masked.includes('token-value'), false)
    assert.equal(masked.includes('oauth2'), false)
  })

  test('a URL without credentials is left alone', () => {
    for (const url of ['git@github.com:owner/repo.git', 'https://github.com/owner/repo.git', '/local/path']) {
      assert.equal(maskUrl(url), url)
    }
  })

  test('even a harmless login is hidden, and the removal is visible', () => {
    assert.equal(maskUrl('ssh://git@host:22/a/b'), 'ssh://***@host:22/a/b')
    assert.equal(maskUrl('https://alice:ghp_supersecret@github.com/owner/repo.git'), 'https://***@github.com/owner/repo.git')
  })

  test('a query string or fragment carrying a token is cut', () => {
    const masked = maskUrl('https://host/a/b?access_token=abc123#secret')
    assert.equal(masked.includes('abc123'), false)
    assert.equal(masked.includes('secret'), false)
  })
})