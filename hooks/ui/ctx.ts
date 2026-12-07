import type { ElementTable, RenderElement } from 'claude-code'
import type { GitActivity, GitDetail, GitDraft, GitPrefs, GitSnapshot, GitUiState } from '../../types/index.js'

/**
 * What every view function receives.
 *
 * The engine interface is passed beside this value, never inside it: the
 * engine refuses a module that puts `$` in an object.
 */
export type Ctx = {
  el: ElementTable<'desktop'>
  columns: number
  snapshot: GitSnapshot
  ui: GitUiState
  detail: GitDetail
  activity: GitActivity
  prefs: GitPrefs
  draft: GitDraft
}

export type El = RenderElement

/** Two columns only when the pane is wide enough for both to read. */
export function isWide(ctx: Ctx): boolean {
  return ctx.columns >= 84
}

export function shortOid(oid: string): string {
  return oid.slice(0, 8)
}

export function relativeTime(seconds: number, now: number): string {
  if (!seconds) return ''
  const delta = Math.max(0, Math.floor(now / 1000) - seconds)
  if (delta < 60) return 'just now'
  const minutes = Math.floor(delta / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 31) return `${days}d ago`
  const months = Math.floor(days / 30)
  if (months < 12) return `${months}mo ago`
  return `${Math.floor(months / 12)}y ago`
}

export function statusLetter(ctx: Ctx, code: string | undefined): string {
  void ctx
  switch (code) {
    case 'A':
      return 'A'
    case 'M':
      return 'M'
    case 'D':
      return 'D'
    case 'R':
      return 'R'
    case 'C':
      return 'C'
    case 'T':
      return 'T'
    case undefined:
      return ' '
    default:
      return code
  }
}

export function statusColor(code: string | undefined): string {
  switch (code) {
    case 'A':
      return 'diffAdded'
    case 'D':
      return 'diffRemoved'
    case 'R':
    case 'C':
      return 'ide'
    case 'M':
      return 'warning'
    case 'U':
      return 'error'
    default:
      return 'subtle'
  }
}

/** Trim a path from the left so the file name always stays readable. */
export function tailPath(path: string, room: number): string {
  if (path.length <= room) return path
  return '…' + path.slice(path.length - room + 1)
}