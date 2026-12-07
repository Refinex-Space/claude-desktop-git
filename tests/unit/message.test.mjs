import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  MAX_CONTEXT_CHARS,
  MAX_MESSAGE_CHARS,
  PER_FILE_CHARS,
  buildCommitPrompt,
  cleanCommitMessage,
  redactSecrets,
} from '../../src/git/message.ts'

/**
 * The text a draft is written from. Nothing here needs a repository, an engine
 * or an API: the budgets, the masking and the reply cleaning are plain
 * functions over strings, which is why they live in their own module.
 */

/**
 * Synthetic fixtures, assembled rather than written out.
 *
 * None of these is a credential — they are repeated letters in a token's
 * shape. Keeping them out of the source as whole literals means a public
 * repository carries no string a secret scanner would report, while the value
 * the masking sees is still exactly the format it has to recognise.
 */
const FAKE = {
  aws: 'AKIA' + 'X'.repeat(16),
  pat: 'ghp_' + 'x'.repeat(36),
  slack: 'xoxb-' + 'x'.repeat(20),
  api: 'sk-' + 'x'.repeat(30),
  google: 'AIza' + 'x'.repeat(35),
  jwt: ['eyJ' + 'a'.repeat(12), 'b'.repeat(12), 'c'.repeat(12)].join('.'),
  bearer: 'abcdef0123456789.signature',
}
const PEM = [
  ['-----BEGIN', 'RSA PRIVATE', 'KEY-----'].join(' '),
  'MIIEowIBAAKCAQEA0123456789',
  'abcdefghijklmnopqrstuvwxyz',
  ['-----END', 'RSA PRIVATE', 'KEY-----'].join(' '),
].join('\n')

describe('credential masking', () => {
  test('every token family it knows is masked, and counted', () => {
    const samples = [FAKE.aws, FAKE.pat, FAKE.slack, FAKE.api, FAKE.google, FAKE.jwt]
    for (const sample of samples) {
      const { text, count } = redactSecrets(`const value = "${sample}"`)
      assert.equal(text.includes(sample), false, sample)
      assert.ok(count >= 1, sample)
      assert.ok(text.includes('[redacted]'))
    }
  })

  test('a private key block goes whole, not line by line', () => {
    const { text } = redactSecrets(`before\n${PEM}\nafter`)
    assert.equal(text.includes('MIIEow'), false)
    assert.equal(text, 'before\n[redacted]\nafter')
  })

  test('a URL keeps its scheme and host and loses its userinfo', () => {
    const { text } = redactSecrets('origin https://alice:s3cr3tpassword@github.com/owner/app.git')
    assert.equal(text.includes('s3cr3tpassword'), false)
    assert.equal(text.includes('alice'), false)
    assert.ok(text.includes('https://[redacted]@github.com/owner/app.git'))
  })

  test('an assignment to a name that means a secret loses its value', () => {
    const { text } = redactSecrets('API_KEY = abcdef0123456789\npassword: hunter2000')
    assert.equal(text.includes('abcdef0123456789'), false)
    assert.equal(text.includes('hunter2000'), false)
    assert.ok(text.includes('API_KEY = [redacted]'))
  })

  test('a quoted value with spaces goes whole, not up to its first space', () => {
    const { text } = redactSecrets('password = "my long secret phrase"')
    assert.equal(text.includes('long secret phrase'), false)
    assert.equal(text, 'password = [redacted]')
  })

  test('an auth header loses the credential after its scheme, not just the scheme', () => {
    const { text } = redactSecrets(`Authorization: Bearer ${FAKE.bearer}`)
    assert.equal(text.includes('abcdef0123456789'), false)
    assert.equal(text.includes('token'), false)
    const bare = redactSecrets(`headers.set("x", "Bearer ${FAKE.bearer}")`)
    assert.equal(bare.text.includes('abcdef0123456789'), false)
  })

  test('ordinary code is left as it is', () => {
    const source = ['+export function add(a: number, b: number) {', '+  return a + b', '+}'].join('\n')
    const { text, count } = redactSecrets(source)
    assert.equal(text, source)
    assert.equal(count, 0)
  })
})

describe('the request', () => {
  const file = (path, patch) => ({ path, label: 'unstaged', patch })

  test('it carries the branch, the status and the recent subjects', () => {
    const ask = buildCommitPrompt({
      files: [file('src/app.ts', '@@ -1 +1 @@\n-old\n+new')],
      subjects: ['feat: earlier work', 'fix: a repair'],
      language: 'en',
      branch: 'topic/panel',
      status: '   M src/app.ts',
    })
    assert.ok(ask.prompt.includes('Branch: topic/panel'))
    assert.ok(ask.prompt.includes('M src/app.ts'))
    assert.ok(ask.prompt.includes('feat: earlier work'))
    assert.ok(ask.prompt.includes('--- src/app.ts (unstaged)'))
    assert.ok(ask.system.includes('Conventional Commits'))
    assert.ok(ask.system.includes('write in English'))
    assert.equal(ask.isTruncated, false)
    assert.equal(ask.described, 1)
  })

  test('a detached head is named as one, and no history is stated plainly', () => {
    const ask = buildCommitPrompt({ files: [file('a', '+x')], subjects: [], language: 'zh', branch: null })
    assert.ok(ask.prompt.includes('(detached HEAD)'))
    assert.ok(ask.prompt.includes('no history yet'))
    assert.ok(ask.system.includes('write in Chinese'))
  })

  test('a long patch is cut on a line boundary and marked as cut', () => {
    const line = '+a line of some length\n'
    const patch = line.repeat(1000)
    const ask = buildCommitPrompt({ files: [file('big.ts', patch)], subjects: [], language: 'en' })
    assert.equal(ask.isTruncated, true)
    assert.ok(ask.prompt.includes('[patch cut to fit]'))
    const sent = ask.prompt.slice(ask.prompt.indexOf('--- big.ts'))
    assert.ok(sent.length <= PER_FILE_CHARS + 200)
    assert.equal(sent.trimEnd().endsWith('+a line of some length'), true)
  })

  test('files past the budget are named without a patch, never silently dropped', () => {
    const files = Array.from({ length: 40 }, (_unused, index) => file(`f${index}.ts`, '+x\n'.repeat(900)))
    const ask = buildCommitPrompt({ files, subjects: [], language: 'en' })
    assert.ok(ask.described < files.length)
    assert.equal(ask.described + ask.omitted, files.length)
    assert.ok(ask.prompt.includes('Also changed, patch not shown'))
    assert.ok(ask.prompt.includes(`f${files.length - 1}.ts`))
    assert.ok(ask.prompt.length < MAX_CONTEXT_CHARS + 2000)
    assert.equal(ask.isTruncated, true)
  })

  test('paths whose patch was never read are named too', () => {
    const ask = buildCommitPrompt({
      files: [file('a.ts', '+x')],
      subjects: [],
      language: 'en',
      alsoChanged: ['logo.png', 'notes.txt'],
    })
    assert.equal(ask.omitted, 2)
    assert.ok(ask.prompt.includes('logo.png'))
    assert.equal(ask.isTruncated, true)
  })

  test('a credential in a patch is masked on the way out and reported', () => {
    const ask = buildCommitPrompt({
      files: [file('config.ts', `+const key = "${FAKE.pat}"`)],
      subjects: [],
      language: 'en',
    })
    assert.equal(ask.prompt.includes(FAKE.pat), false)
    assert.ok(ask.masked >= 1)
  })
})

describe('the reply as a message', () => {
  test('a fenced reply is unwrapped', () => {
    assert.equal(cleanCommitMessage('```\nfeat: a change\n```'), 'feat: a change')
    assert.equal(cleanCommitMessage('```text\nfix: a repair\n\n- detail\n```'), 'fix: a repair\n\n- detail')
  })

  test('line endings, trailing spaces and blank runs are normalised', () => {
    assert.equal(cleanCommitMessage('feat: a change  \r\n\r\n\r\n\r\n- detail\t\n\n'), 'feat: a change\n\n- detail')
  })

  test('a plain message is left alone', () => {
    const message = 'refactor: split the pane\n\n- one row per file'
    assert.equal(cleanCommitMessage(message), message)
  })

  test('a runaway reply is cut to a message length', () => {
    const cut = cleanCommitMessage('x'.repeat(MAX_MESSAGE_CHARS + 500))
    assert.ok(cut.length <= MAX_MESSAGE_CHARS + 1)
  })

  test('an empty reply stays empty, so the caller can refuse it', () => {
    assert.equal(cleanCommitMessage('   \n\n ```\n```  '), '')
  })
})