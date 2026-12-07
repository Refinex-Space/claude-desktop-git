import { NUL } from './exec.ts'
import type {
  CommitInfo,
  DiffFileStat,
  FileChange,
  FileDiff,
  FileStatusKind,
  HeadState,
  LocalBranch,
  RefsSnapshot,
  RemoteBranch,
  RemoteInfo,
  StashEntry,
  StatusEntry,
  StatusSnapshot,
  TagInfo,
  UpstreamState,
  WorktreeInfo,
} from './types.ts'
import { maskUrl } from './exec.ts'

/** Split a NUL-terminated record stream, dropping the trailing empty field. */
export function splitNul(text: string): string[] {
  if (text.length === 0) return []
  const parts = text.split(NUL)
  if (parts[parts.length - 1] === '') parts.pop()
  return parts
}

/**
 * Split a fixed-field record stream produced with `%x00` separators.
 *
 * Git ends each record with a newline as well as the format's own terminator,
 * so the first field of every record after the first carries a leading line
 * break. It is stripped here, once, for every parser.
 */
export function splitRecords(text: string, fields: number): string[][] {
  const parts = splitNul(text)
  const rows: string[][] = []
  for (let i = 0; i + fields <= parts.length; i += fields) {
    const row = parts.slice(i, i + fields)
    row[0] = (row[0] ?? '').replace(/^[\r\n]+/, '')
    rows.push(row)
  }
  return rows
}

function statusKind(code: string): FileStatusKind {
  switch (code) {
    case 'A':
      return 'added'
    case 'M':
      return 'modified'
    case 'D':
      return 'deleted'
    case 'R':
      return 'renamed'
    case 'C':
      return 'copied'
    case 'T':
      return 'type-changed'
    default:
      return 'unknown'
  }
}

function change(code: string): FileChange | undefined {
  if (code === '.' || code === '') return undefined
  return { kind: statusKind(code), code }
}

/** Take the first `count` space-separated fields, keeping the rest intact. */
function head(record: string, count: number): { fields: string[]; rest: string } {
  const fields: string[] = []
  let index = 0
  for (let i = 0; i < count; i += 1) {
    const next = record.indexOf(' ', index)
    if (next === -1) {
      fields.push(record.slice(index))
      index = record.length
    } else {
      fields.push(record.slice(index, next))
      index = next + 1
    }
  }
  return { fields, rest: record.slice(index) }
}

export type StatusHeadInfo = {
  head: HeadState
  upstream: UpstreamState | null
}

/**
 * A cheap, stable fingerprint of the exact porcelain bytes: any change to HEAD,
 * the index or the working tree changes it. Used to refuse a stale action.
 */
export function fingerprintOf(text: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    h1 = (h1 ^ code) * 0x01000193
    h1 >>>= 0
    h2 = ((h2 << 5) + h2 + code) >>> 0
  }
  return `${h1.toString(16)}-${h2.toString(16)}-${text.length}`
}

/**
 * `git status --porcelain=v2 --branch -z --untracked-files=all`.
 *
 * With `-z` every record is NUL-terminated and paths are raw UTF-8, never
 * C-quoted. A `2` record is followed by one extra field holding the original
 * path.
 */
export function parseStatus(text: string): StatusSnapshot {
  const records = splitNul(text)
  let oid: string | null = null
  let branch: string | null = null
  let upstreamRef: string | null = null
  let ahead = 0
  let behind = 0

  const entries: StatusEntry[] = []

  for (let i = 0; i < records.length; i += 1) {
    const record = records[i] ?? ''
    if (record.startsWith('# branch.oid ')) {
      const value = record.slice('# branch.oid '.length)
      oid = value === '(initial)' ? null : value
    } else if (record.startsWith('# branch.head ')) {
      const value = record.slice('# branch.head '.length)
      branch = value === '(detached)' ? null : value
    } else if (record.startsWith('# branch.upstream ')) {
      upstreamRef = record.slice('# branch.upstream '.length)
    } else if (record.startsWith('# branch.ab ')) {
      const match = /\+(\d+) -(\d+)/.exec(record)
      if (match) {
        ahead = Number(match[1])
        behind = Number(match[2])
      }
    } else if (record.startsWith('1 ')) {
      const { fields, rest } = head(record, 8)
      const xy = fields[1] ?? '..'
      entries.push({
        path: rest,
        staged: change(xy[0] ?? '.'),
        unstaged: change(xy[1] ?? '.'),
        isUntracked: false,
        isIgnored: false,
        submodule: fields[2] !== 'N...' ? fields[2] : undefined,
      })
    } else if (record.startsWith('2 ')) {
      const { fields, rest } = head(record, 9)
      const xy = fields[1] ?? '..'
      const origPath = records[i + 1] ?? ''
      i += 1
      const score = Number((fields[8] ?? 'R0').slice(1))
      entries.push({
        path: rest,
        origPath,
        staged: change(xy[0] ?? '.'),
        unstaged: change(xy[1] ?? '.'),
        isUntracked: false,
        isIgnored: false,
        submodule: fields[2] !== 'N...' ? fields[2] : undefined,
        score: Number.isFinite(score) ? score : undefined,
      })
    } else if (record.startsWith('u ')) {
      const { fields, rest } = head(record, 10)
      entries.push({
        path: rest,
        conflict: fields[1] ?? 'UU',
        isUntracked: false,
        isIgnored: false,
        submodule: fields[2] !== 'N...' ? fields[2] : undefined,
      })
    } else if (record.startsWith('? ')) {
      entries.push({ path: record.slice(2), isUntracked: true, isIgnored: false })
    } else if (record.startsWith('! ')) {
      entries.push({ path: record.slice(2), isUntracked: false, isIgnored: true })
    }
  }

  const head_: HeadState =
    branch !== null
      ? oid === null
        ? { kind: 'unborn', branch }
        : { kind: 'branch', branch, oid }
      : { kind: 'detached', oid: oid ?? '' }

  const upstream: UpstreamState | null =
    upstreamRef === null
      ? null
      : {
          ref: `refs/remotes/${upstreamRef}`,
          short: upstreamRef,
          ahead,
          behind,
          isGone: false,
        }

  const visible = entries.filter(entry => !entry.isIgnored)
  const counts = {
    staged: visible.filter(entry => entry.staged !== undefined).length,
    unstaged: visible.filter(entry => entry.unstaged !== undefined).length,
    untracked: visible.filter(entry => entry.isUntracked).length,
    conflicted: visible.filter(entry => entry.conflict !== undefined).length,
  }

  return { head: head_, upstream, entries, counts, isClean: visible.length === 0, fingerprint: fingerprintOf(text) }
}

/** `%(upstream:track,nobracket)`: `ahead 1, behind 2`, `gone`, or empty. */
export function parseTrack(text: string): { ahead: number; behind: number; gone: boolean } {
  if (text === 'gone') return { ahead: 0, behind: 0, gone: true }
  const ahead = /ahead (\d+)/.exec(text)
  const behind = /behind (\d+)/.exec(text)
  return {
    ahead: ahead ? Number(ahead[1]) : 0,
    behind: behind ? Number(behind[1]) : 0,
    gone: false,
  }
}

export const REF_FORMAT =
  '%(refname)%00%(objectname)%00%(*objectname)%00%(upstream)%00%(upstream:track,nobracket)%00%(symref)%00%(creatordate:unix)%00%(contents:subject)%00'

export const REF_FIELDS = 8

export type RefRow = {
  refname: string
  oid: string
  peeled: string
  upstream: string
  track: string
  symref: string
  date: number
  subject: string
}

export function parseRefRows(text: string): RefRow[] {
  return splitRecords(text, REF_FIELDS).map(fields => ({
    refname: fields[0] ?? '',
    oid: fields[1] ?? '',
    peeled: fields[2] ?? '',
    upstream: fields[3] ?? '',
    track: fields[4] ?? '',
    symref: fields[5] ?? '',
    date: Number(fields[6] ?? '0') || 0,
    subject: fields[7] ?? '',
  }))
}

export function shortRemoteRef(ref: string): string {
  return ref.startsWith('refs/remotes/') ? ref.slice('refs/remotes/'.length) : ref
}

/** Build the branch/tag/remote snapshot from `for-each-ref` rows. */
export function buildRefs(input: {
  rows: RefRow[]
  currentBranch: string | null
  worktreeByBranch: Map<string, string>
  remoteConfigs: RemoteInfo[]
  mergedIntoHead: string[]
  remoteHeads: Set<string>
  lastFetchAt: number | null
}): RefsSnapshot {
  const local: LocalBranch[] = []
  const remotes: Record<string, RemoteBranch[]> = {}
  const tags: TagInfo[] = []

  for (const row of input.rows) {
    if (row.refname.startsWith('refs/heads/')) {
      const name = row.refname.slice('refs/heads/'.length)
      const track = parseTrack(row.track)
      local.push({
        name,
        ref: row.refname,
        oid: row.oid,
        upstream: row.upstream || null,
        upstreamShort: row.upstream ? shortRemoteRef(row.upstream) : null,
        ahead: track.ahead,
        behind: track.behind,
        upstreamGone: track.gone,
        isCurrent: name === input.currentBranch,
        worktreePath: input.worktreeByBranch.get(row.refname) ?? null,
        subject: row.subject,
        updatedAt: row.date,
      })
    } else if (row.refname.startsWith('refs/remotes/')) {
      const short = row.refname.slice('refs/remotes/'.length)
      const slash = short.indexOf('/')
      if (slash <= 0) continue
      const remote = short.slice(0, slash)
      const name = short.slice(slash + 1)
      const isRemoteHead = input.remoteHeads.has(row.refname) || row.symref !== ''
      const list = remotes[remote] ?? (remotes[remote] = [])
      list.push({
        name,
        short,
        remote,
        ref: row.refname,
        oid: row.oid,
        subject: row.subject,
        updatedAt: row.date,
        isRemoteHead,
      })
    } else if (row.refname.startsWith('refs/tags/')) {
      const name = row.refname.slice('refs/tags/'.length)
      tags.push({
        name,
        ref: row.refname,
        oid: row.oid,
        commitOid: row.peeled || row.oid,
        isAnnotated: row.peeled !== '' && row.peeled !== row.oid,
        subject: row.subject,
        updatedAt: row.date,
      })
    }
  }

  local.sort((a, b) => (a.isCurrent === b.isCurrent ? b.updatedAt - a.updatedAt || a.name.localeCompare(b.name) : a.isCurrent ? -1 : 1))
  for (const list of Object.values(remotes)) {
    list.sort((a, b) => (a.name === 'HEAD' ? -1 : b.name === 'HEAD' ? 1 : a.name.localeCompare(b.name)))
  }
  tags.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name))

  return {
    local,
    remotes,
    tags,
    remoteConfigs: input.remoteConfigs,
    mergedIntoHead: input.mergedIntoHead,
    lastFetchAt: input.lastFetchAt,
  }
}

/** `git remote -v`: `name<TAB>url (fetch|push)`. */
export function parseRemotes(text: string): RemoteInfo[] {
  const byName = new Map<string, RemoteInfo>()
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    const match = /^(\S+)\t(.*) \((fetch|push)\)$/.exec(line)
    if (!match) continue
    const name = match[1] ?? ''
    const url = match[2] ?? ''
    const kind = match[3]
    const entry =
      byName.get(name) ??
      ({ name, fetchUrl: '', pushUrl: '', fetchUrlSafe: '', pushUrlSafe: '' } satisfies RemoteInfo)
    if (kind === 'fetch') {
      entry.fetchUrl = url
      entry.fetchUrlSafe = maskUrl(url)
    } else {
      entry.pushUrl = url
      entry.pushUrlSafe = maskUrl(url)
    }
    byName.set(name, entry)
  }
  for (const entry of byName.values()) {
    if (!entry.pushUrl) {
      entry.pushUrl = entry.fetchUrl
      entry.pushUrlSafe = entry.fetchUrlSafe
    }
    if (!entry.fetchUrl) {
      entry.fetchUrl = entry.pushUrl
      entry.fetchUrlSafe = entry.pushUrlSafe
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * `git worktree list --porcelain -z`: fields are NUL-separated and an empty
 * field ends one worktree's record.
 */
export function parseWorktrees(text: string, currentRoot: string): WorktreeInfo[] {
  const parts = text.split(NUL)
  const out: WorktreeInfo[] = []
  let current: WorktreeInfo | null = null
  const flush = () => {
    if (current) out.push(current)
    current = null
  }
  for (const part of parts) {
    if (part === '') {
      flush()
      continue
    }
    if (part.startsWith('worktree ')) {
      flush()
      const path = part.slice('worktree '.length)
      current = {
        path,
        head: null,
        branch: null,
        isDetached: false,
        isBare: false,
        isLocked: false,
        lockReason: null,
        isPrunable: false,
        prunableReason: null,
        isCurrent: path === currentRoot,
      }
    } else if (current) {
      if (part.startsWith('HEAD ')) current.head = part.slice(5)
      else if (part.startsWith('branch ')) current.branch = part.slice(7).replace(/^refs\/heads\//, '')
      else if (part === 'detached') current.isDetached = true
      else if (part === 'bare') current.isBare = true
      else if (part === 'locked') current.isLocked = true
      else if (part.startsWith('locked ')) {
        current.isLocked = true
        current.lockReason = part.slice(7)
      } else if (part === 'prunable') current.isPrunable = true
      else if (part.startsWith('prunable ')) {
        current.isPrunable = true
        current.prunableReason = part.slice(9)
      }
    }
  }
  flush()
  return out
}

export const LOG_FORMAT = '%H%x00%P%x00%an%x00%ae%x00%at%x00%cn%x00%ct%x00%s%x00'
export const LOG_FIELDS = 8

export function parseLog(text: string): CommitInfo[] {
  return splitRecords(text, LOG_FIELDS).map(fields => ({
    oid: fields[0] ?? '',
    parents: (fields[1] ?? '').split(' ').filter(part => part.length > 0),
    authorName: fields[2] ?? '',
    authorEmail: fields[3] ?? '',
    authorTime: Number(fields[4] ?? '0') || 0,
    committerName: fields[5] ?? '',
    committerTime: Number(fields[6] ?? '0') || 0,
    subject: fields[7] ?? '',
  }))
}

export const STASH_FORMAT = '%gd%x00%H%x00%gs%x00'
export const STASH_FIELDS = 3

export function parseStash(text: string): StashEntry[] {
  return splitRecords(text, STASH_FIELDS).map(fields => {
    const message = fields[2] ?? ''
    // `WIP on main: 1a2b3c4 subject` or `On main: subject`
    const match = /^(?:WIP )?[Oo]n ([^:]+):/.exec(message)
    return {
      selector: fields[0] ?? '',
      oid: fields[1] ?? '',
      message,
      branch: match ? (match[1] ?? '').trim() : null,
    }
  })
}

/** `git diff --numstat -z`: `adds<TAB>dels<TAB>path<NUL>` (+ one field for renames). */
export function parseNumstat(text: string): DiffFileStat[] {
  const parts = splitNul(text)
  const out: DiffFileStat[] = []
  for (let i = 0; i < parts.length; i += 1) {
    const record = parts[i] ?? ''
    const first = record.indexOf('\t')
    const second = record.indexOf('\t', first + 1)
    if (first === -1 || second === -1) continue
    const adds = record.slice(0, first)
    const dels = record.slice(first + 1, second)
    let path = record.slice(second + 1)
    let origPath: string | undefined
    if (path === '') {
      // Rename with -z: the next two fields are old path then new path.
      origPath = parts[i + 1] ?? ''
      path = parts[i + 2] ?? ''
      i += 2
    }
    out.push({
      path,
      origPath,
      additions: adds === '-' ? 0 : Number(adds) || 0,
      deletions: dels === '-' ? 0 : Number(dels) || 0,
      isBinary: adds === '-' && dels === '-',
    })
  }
  return out
}

/**
 * Split a `git diff` patch into per-file hunks.
 *
 * Paths come from `--numstat -z` when available; this parser only needs the
 * `diff --git` boundaries, so a quoted or unusual path never breaks it.
 */
export function splitPatch(patch: string): { header: string; body: string }[] {
  const out: { header: string; body: string }[] = []
  const lines = patch.split('\n')
  let start = -1
  for (let i = 0; i < lines.length; i += 1) {
    if ((lines[i] ?? '').startsWith('diff --git ') || (lines[i] ?? '').startsWith('diff --cc ')) {
      if (start !== -1) out.push({ header: lines[start] ?? '', body: lines.slice(start, i).join('\n') })
      start = i
    }
  }
  if (start !== -1) out.push({ header: lines[start] ?? '', body: lines.slice(start).join('\n') })
  return out
}

/** Strip the `diff --git`/index/mode preamble so `Code format="diff"` parses. */
export function hunksOnly(filePatch: string): string {
  const lines = filePatch.split('\n')
  const firstHunk = lines.findIndex(line => line.startsWith('@@'))
  if (firstHunk === -1) return ''
  return lines.slice(firstHunk).join('\n')
}

/**
 * Count added and removed lines in a hunk body.
 *
 * The preamble is already gone (`hunksOnly`), so a line starting `---` here is
 * a removed line whose own text begins with `--`, not a file header.
 */
export function countPatchLines(hunks: string): { additions: number; deletions: number } {
  let additions = 0
  let deletions = 0
  for (const line of hunks.split('\n')) {
    if (line.startsWith('+')) additions += 1
    else if (line.startsWith('-')) deletions += 1
  }
  return { additions, deletions }
}

export function makeFileDiff(path: string, patch: string, isBinary: boolean, origPath?: string): FileDiff {
  const hunks = hunksOnly(patch)
  const counts = countPatchLines(hunks)
  return {
    path,
    origPath,
    patch: hunks,
    isBinary,
    additions: counts.additions,
    deletions: counts.deletions,
    isTruncated: false,
  }
}

/** `git rev-parse` output for the repository resolver. */
export function parseRepoPaths(stdout: string): { toplevel: string; gitDir: string; commonDir: string } | null {
  const lines = stdout.split('\n').filter(line => line.length > 0)
  if (lines.length < 3) return null
  return { toplevel: lines[0] ?? '', gitDir: lines[1] ?? '', commonDir: lines[2] ?? '' }
}

/**
 * `git config --list --show-scope -z`.
 *
 * With `-z` each entry is two NUL-terminated fields: the scope, then
 * `key\nvalue`. Entries come in Git's own precedence order, so the last one
 * that names a key is the one that wins. The host's command-line `-c` override
 * is not part of `--list`, which is what makes the repository's real
 * `core.hooksPath` readable here.
 */
export function parseScopedConfig(text: string): { scope: string; key: string; value: string }[] {
  const out: { scope: string; key: string; value: string }[] = []
  const parts = splitNul(text)
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const scope = parts[i] ?? ''
    const entry = parts[i + 1] ?? ''
    const newline = entry.indexOf('\n')
    const key = newline === -1 ? entry : entry.slice(0, newline)
    const value = newline === -1 ? '' : entry.slice(newline + 1)
    out.push({ scope, key: key.toLowerCase(), value })
  }
  return out
}

/** `git ls-files -u -z`: unmerged stages, used for conflict resolution state. */
export function parseUnmerged(text: string): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>()
  for (const record of splitNul(text)) {
    // `<mode> <oid> <stage>\t<path>`
    const tab = record.indexOf('\t')
    if (tab === -1) continue
    const meta = record.slice(0, tab).split(' ')
    const path = record.slice(tab + 1)
    const stage = Number(meta[2] ?? '0')
    const set = out.get(path) ?? new Set<number>()
    set.add(stage)
    out.set(path, set)
  }
  return out
}