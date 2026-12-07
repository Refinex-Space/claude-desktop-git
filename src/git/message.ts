/**
 * The text a commit-message draft is written from.
 *
 * This module is pure: it takes what Git already said and returns what to ask
 * the model. No engine, no process, no Git — so the budgets, the redaction and
 * the reply cleaning are all testable without a repository or an API.
 *
 * The model writes text into the message field and nothing else. It never
 * stages, commits or touches the working tree: the person reads the draft,
 * edits it, and presses Commit themselves.
 */

/** One file's patch, cut to a size a single request can carry. */
export const PER_FILE_CHARS = 4_000
/** Everything sent for one draft, patches and headings together. */
export const MAX_CONTEXT_CHARS = 24_000
/** Recent subjects read as the repository's own style. */
export const MAX_SUBJECT_SAMPLES = 20
/** A draft longer than this is not a commit message. */
export const MAX_MESSAGE_CHARS = 4_000

export type ContextFile = {
  path: string
  /** Which side of the index this patch came from, in the panel's words. */
  label: string
  patch: string
}

export type CommitPrompt = {
  system: string
  prompt: string
  /** Something was cut to fit the budget, so the draft may be partial. */
  isTruncated: boolean
  /** Files whose patch was sent. */
  described: number
  /** Files named but not sent, because the budget ran out. */
  omitted: number
  /** Credential-like values masked before the text left the machine. */
  masked: number
}

const MASK = '[redacted]'

/**
 * Mask credential-shaped values before any repository text leaves the machine.
 *
 * Best effort, and deliberately narrow: it recognises the token formats that
 * are unmistakable, plus assignments to names that mean a secret. It can miss
 * a secret in an unusual shape, and it can mask an ordinary value named
 * `token` — which costs a word of context, not correctness. It is applied only
 * to what is sent to the model; the diff on screen is never altered.
 */
export function redactSecrets(text: string): { text: string; count: number } {
  let count = 0
  let out = text
  const swap = (pattern: RegExp, make: (...parts: string[]) => string): void => {
    out = out.replace(pattern, (...args: unknown[]) => {
      const parts = args.slice(0, -2) as string[]
      count += 1
      return make(...parts)
    })
  }

  swap(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, () => MASK)
  swap(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, () => MASK)
  swap(/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, () => MASK)
  swap(/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, () => MASK)
  swap(/\bsk-[A-Za-z0-9_-]{16,}\b/g, () => MASK)
  swap(/\bAIza[0-9A-Za-z_-]{30,}\b/g, () => MASK)
  swap(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, () => MASK)
  // A URL with a password in it: keep the scheme and host, drop the userinfo.
  swap(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, (_whole, scheme) => `${scheme}${MASK}@`)
  // An auth header carries its scheme and then the credential: take the line.
  swap(/\b(authorization)(["']?\s*[:=]\s*)[^\n]*/gi, (_whole, name, join) => `${name}${join}${MASK}`)
  swap(/\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi, () => `Bearer ${MASK}`)
  // An assignment to a name that means a secret. A quoted value goes whole.
  swap(
    /\b(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret)(["']?\s*[:=]\s*)("[^"]*"|'[^']*'|\S+)/gi,
    (_whole, name, join) => `${name}${join}${MASK}`,
  )
  return { text: out, count }
}

/** Cut on a line boundary, so a patch never ends mid-line. */
function cutLines(text: string, limit: number): { text: string; isCut: boolean } {
  if (text.length <= limit) return { text, isCut: false }
  const boundary = text.lastIndexOf('\n', limit)
  return { text: text.slice(0, boundary > 0 ? boundary : limit), isCut: true }
}

const RULES = `You write Git commit messages for a source-control panel.

Rules:
- Follow the repository's own convention as the recent subjects show it. With no samples, use Conventional Commits: type(scope): summary, where type is one of feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert.
- Subject: imperative mood, no trailing period, at most 72 characters.
- Add a body only when the change needs one: a blank line after the subject, then "- " bullets naming what changed and why, wrapped at 72 columns.
- Describe what the diff actually does. Never invent files, issue numbers or motives.
- Output the commit message alone: no code fence, no preamble, no explanation.`

/**
 * Build one request from the scoped patches.
 *
 * Files are taken in the order given until the budget is spent; the rest are
 * named without their patch, so the model knows the change is wider than what
 * it can see rather than silently describing part of it as the whole.
 */
export function buildCommitPrompt(input: {
  files: readonly ContextFile[]
  subjects: readonly string[]
  language: 'en' | 'zh'
  /** The branch being committed to: a scope hint, nothing more. */
  branch?: string | null
  /** The scoped paths with their Git status letters, renames spelled out. */
  status?: string
  /** Changed paths whose patch was never read, named so the scope is honest. */
  alsoChanged?: readonly string[]
}): CommitPrompt {
  const samples = input.subjects.slice(0, MAX_SUBJECT_SAMPLES)
  const tongue = input.language === 'zh' ? 'Chinese' : 'English'
  const system = `${RULES}\n- Write in the language the recent subjects use; with no samples, write in ${tongue}.`

  const lines = [`Branch: ${input.branch ?? '(detached HEAD)'}`]
  if (input.status !== undefined && input.status !== '') lines.push('', 'Status of the changes in scope:', input.status)
  lines.push(
    '',
    samples.length === 0
      ? 'Recent commit subjects: none (this repository has no history yet).'
      : `Recent commit subjects, newest first:\n${samples.map(subject => `  ${subject}`).join('\n')}`,
  )
  const head = lines.join('\n')

  let used = head.length + system.length
  let masked = 0
  let isTruncated = false
  const described: string[] = []
  const omitted: string[] = []

  for (const file of input.files) {
    const room = MAX_CONTEXT_CHARS - used
    if (room < 200) {
      omitted.push(file.path)
      continue
    }
    const cut = cutLines(file.patch, Math.min(PER_FILE_CHARS, room))
    const red = redactSecrets(cut.text)
    masked += red.count
    if (cut.isCut) isTruncated = true
    const block = `--- ${file.path} (${file.label})${cut.isCut ? ' [patch cut to fit]' : ''}\n${red.text}`
    described.push(block)
    used += block.length
  }
  const parts = [head, '', `Changes to describe (${described.length} file(s)):`, '', described.join('\n\n')]
  const unnamed = [...omitted, ...(input.alsoChanged ?? [])]
  if (unnamed.length > 0) {
    isTruncated = true
    parts.push('', `Also changed, patch not shown (${unnamed.length} file(s)):`, ...unnamed.map(path => `  ${path}`))
  }
  return {
    system,
    prompt: parts.join('\n'),
    isTruncated,
    described: described.length,
    omitted: unnamed.length,
    masked,
  }
}

/**
 * The reply as a message: no fence, no stray blank runs, no runaway length.
 *
 * A model asked for the message alone still sometimes wraps it in a fence.
 * Unwrapping is not guessing at intent — the fence is packaging, and what is
 * inside it is what was asked for.
 */
export function cleanCommitMessage(reply: string): string {
  let text = reply.replaceAll('\r\n', '\n').trim()
  const fenced = /^```[a-zA-Z]*\n([\s\S]*?)\n?```$/.exec(text)
  if (fenced !== null) text = (fenced[1] ?? '').trim()
  text = text
    .split('\n')
    .map(line => line.replace(/\s+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS).trimEnd()}\n` : text
}