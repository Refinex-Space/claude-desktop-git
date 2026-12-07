/**
 * Icon set for the pane.
 *
 * The Mod API's `Svg` takes a whole document and cannot read the host's theme
 * tokens, so every glyph takes its ink explicitly. The inks below are mid-tones
 * chosen to clear 3:1 against both a light and a dark pane; washes are
 * translucent neutrals, so one value serves both looks.
 *
 * Geometry is a 16×16 grid, 1.6 stroke, round caps and joins — the weight the
 * host's own caption text sits at, so an icon beside a label reads as one line.
 */

export const INK = {
  /** Icons and rules that carry no meaning of their own. */
  muted: '#8A8F98',
  /** A hairline that separates without drawing a box. */
  rule: '#80808033',
  /** Row hover. */
  hover: '#80808014',
  /** Row selection. */
  selected: '#8080802E',
  /** Input and inset surfaces. */
  field: '#8080801A',
  /** Semantic inks, all legible on light and dark. */
  added: '#3F9E77',
  removed: '#C25B6E',
  changed: '#C08A2E',
  renamed: '#5B8FD6',
  accent: '#5B8FD6',
  danger: '#C25B6E',
} as const

export type IconName =
  | 'branch'
  | 'commit'
  | 'merge'
  | 'tag'
  | 'cloud'
  | 'stash'
  | 'worktree'
  | 'refresh'
  | 'settings'
  | 'chevron-down'
  | 'chevron-right'
  | 'arrow-up'
  | 'arrow-down'
  | 'plus'
  | 'check'
  | 'alert'
  | 'search'
  | 'file'
  | 'user'
  | 'clock'
  | 'copy'
  | 'trash'
  | 'circle'
  | 'circle-check'

const PATHS: Record<IconName, string> = {
  branch: '<circle cx="4.5" cy="3.5" r="1.8"/><circle cx="4.5" cy="12.5" r="1.8"/><circle cx="11.5" cy="5.5" r="1.8"/><path d="M4.5 5.3v5.4"/><path d="M11.5 7.3c0 2.4-2 3.2-4.2 3.6"/>',
  commit: '<circle cx="8" cy="8" r="2.6"/><path d="M1.5 8h3.9M10.6 8h3.9"/>',
  merge: '<circle cx="4.5" cy="3.5" r="1.8"/><circle cx="4.5" cy="12.5" r="1.8"/><circle cx="11.5" cy="8" r="1.8"/><path d="M4.5 5.3v5.4"/><path d="M9.7 8H8.2C6 8 4.5 6.6 4.5 5.3"/>',
  tag: '<path d="M2.5 7.2V3.2a.7.7 0 0 1 .7-.7h4a1 1 0 0 1 .7.3l5.3 5.3a1 1 0 0 1 0 1.4l-3.9 3.9a1 1 0 0 1-1.4 0L2.8 8a1 1 0 0 1-.3-.8Z"/><circle cx="5.4" cy="5.4" r=".9"/>',
  cloud: '<path d="M4.6 12.5h6.6a2.9 2.9 0 0 0 .3-5.8 4.2 4.2 0 0 0-8-1.1 2.9 2.9 0 0 0 1.1 6.9Z"/>',
  stash: '<path d="M2.5 5.5 8 2.5l5.5 3-5.5 3-5.5-3Z"/><path d="m2.5 8.6 5.5 3 5.5-3"/><path d="m2.5 11.4 5.5 3 5.5-3"/>',
  worktree: '<rect x="2.3" y="2.5" width="5" height="4" rx="1"/><rect x="8.7" y="9.5" width="5" height="4" rx="1"/><path d="M4.8 6.5v3.2a1.8 1.8 0 0 0 1.8 1.8h2.1"/>',
  refresh: '<path d="M13.2 8a5.2 5.2 0 1 1-1.6-3.8"/><path d="M13.4 2.6v3.2h-3.2"/>',
  settings: '<path d="M2.5 4.5h6M11 4.5h2.5M2.5 11.5h2.5M7.5 11.5h6"/><circle cx="9.6" cy="4.5" r="1.7"/><circle cx="6.2" cy="11.5" r="1.7"/>',
  'chevron-down': '<path d="m4 6.2 4 4 4-4"/>',
  'chevron-right': '<path d="m6.2 4 4 4-4 4"/>',
  'arrow-up': '<path d="M8 13V3.4"/><path d="m4.2 7.2 3.8-3.8 3.8 3.8"/>',
  'arrow-down': '<path d="M8 3v9.6"/><path d="m4.2 8.8 3.8 3.8 3.8-3.8"/>',
  plus: '<path d="M8 3.4v9.2M3.4 8h9.2"/>',
  check: '<path d="m3.2 8.4 3.2 3.2 6.4-7"/>',
  alert: '<path d="M8 2.8 14.2 13H1.8L8 2.8Z"/><path d="M8 6.6v2.9"/><circle cx="8" cy="11.4" r=".55" fill="currentColor" stroke="none"/>',
  search: '<circle cx="7.2" cy="7.2" r="4.2"/><path d="m10.4 10.4 3 3"/>',
  file: '<path d="M9 2.5H4.4a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h7.2a1 1 0 0 0 1-1V6.2L9 2.5Z"/><path d="M8.8 2.6v3.6h3.6"/>',
  user: '<circle cx="8" cy="5.6" r="2.6"/><path d="M3.4 13.2c0-2.3 2.1-3.6 4.6-3.6s4.6 1.3 4.6 3.6"/>',
  clock: '<circle cx="8" cy="8" r="5.6"/><path d="M8 4.8V8l2.2 1.6"/>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.2"/><path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/>',
  trash: '<path d="M2.8 4.4h10.4"/><path d="M6 4.4V3.2a.8.8 0 0 1 .8-.8h2.4a.8.8 0 0 1 .8.8v1.2"/><path d="M4.4 4.4 5 12.6a1 1 0 0 0 1 .9h4a1 1 0 0 0 1-.9l.6-8.2"/>',
  circle: '<circle cx="8" cy="8" r="4.4"/>',
  'circle-check': '<circle cx="8" cy="8" r="5.6"/><path d="m5.4 8.2 1.9 1.9 3.4-4"/>',
}

/** One icon as a standalone SVG document. */
export function icon(name: IconName, color: string = INK.muted, size = 14): string {
  const body = PATHS[name].replaceAll('currentColor', color)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="${size}" height="${size}"><g fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`
}

/**
 * A horizontal hairline, drawn rather than measured.
 *
 * `Box` height counts in character cells, so a one-pixel rule cannot be asked
 * for there. An `Svg` takes CSS pixels: draw it far wider than any pane and let
 * an `overflow="hidden"` Box cut it, which is how a line spans its slot at any
 * width without knowing the width.
 */
export const RULE_WIDTH = 4000

export function hairline(color: string = INK.rule, thickness = 1): string {
  const middle = thickness / 2
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${RULE_WIDTH}" height="${thickness}"><line x1="0" y1="${middle}" x2="${RULE_WIDTH}" y2="${middle}" stroke="${color}" stroke-width="${thickness}"/></svg>`
}

/**
 * A checkbox, drawn rather than typed.
 *
 * `Svg` takes no press, so this sits inside the row's own pressable element;
 * the row is what a click reaches.
 */
export function checkbox(isChecked: boolean, color: string = INK.muted, size = 14): string {
  const box = `<rect x="2.6" y="2.6" width="10.8" height="10.8" rx="2.6" fill="${isChecked ? color : 'none'}" stroke="${color}" stroke-width="1.5"/>`
  const tick = isChecked ? '<path d="m5.2 8.1 2 2 3.6-4.2" fill="none" stroke="#FFFFFF" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>' : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="${size}" height="${size}">${box}${tick}</svg>`
}