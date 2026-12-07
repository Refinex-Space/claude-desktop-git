import type { CommitInfo } from '../git/types.ts'

/**
 * Commit DAG layout and vector rendering.
 *
 * The layout is the classic lane allocation: every lane waits for one commit,
 * and a commit lands in the leftmost lane waiting for it. Edges are kept as
 * spans so a windowed view can draw only the shapes that cross the rows it
 * shows, and adjacent windows line up into one continuous graph.
 */

export type GraphRow = {
  lane: number
  isMerge: boolean
  /** Lanes that pass through this row without a commit on them. */
  through: number[]
}

export type GraphEdge = {
  fromRow: number
  fromLane: number
  /** Lane the edge travels down before reaching its target row. */
  viaLane: number
  /** Row of the parent commit, or null when it lies outside the loaded page. */
  toRow: number | null
  toLane: number
}

export type GraphLayout = {
  rows: GraphRow[]
  edges: GraphEdge[]
  laneCount: number
}

export function layoutGraph(commits: readonly CommitInfo[]): GraphLayout {
  const lanes: (string | null)[] = []
  const rowOf = new Map<string, number>()
  commits.forEach((commit, index) => {
    if (!rowOf.has(commit.oid)) rowOf.set(commit.oid, index)
  })

  const rows: GraphRow[] = []
  const pending: { fromRow: number; fromLane: number; viaLane: number; parent: string }[] = []
  let laneCount = 1

  const allocate = (oid: string): number => {
    const free = lanes.indexOf(null)
    if (free === -1) {
      lanes.push(oid)
      return lanes.length - 1
    }
    lanes[free] = oid
    return free
  }

  commits.forEach((commit, rowIndex) => {
    let lane = lanes.indexOf(commit.oid)
    const through: number[] = []
    lanes.forEach((waiting, index) => {
      if (waiting !== null && waiting !== commit.oid) through.push(index)
      if (waiting === commit.oid) lanes[index] = null
    })
    if (lane === -1) lane = allocate(commit.oid)
    lanes[lane] = null

    commit.parents.forEach((parent, parentIndex) => {
      let via: number
      if (parentIndex === 0) {
        // The first parent continues this lane. If another lane already waits
        // for it, both converge and the parent lands in the leftmost of them.
        lanes[lane] = parent
        via = lane
      } else {
        via = lanes.indexOf(parent)
        if (via === -1) via = allocate(parent)
      }
      pending.push({ fromRow: rowIndex, fromLane: lane, viaLane: via, parent })
    })

    laneCount = Math.max(laneCount, lanes.length, lane + 1)
    rows.push({ lane, isMerge: commit.parents.length > 1, through })
  })

  const edges: GraphEdge[] = pending.map(edge => {
    const toRow = rowOf.get(edge.parent) ?? null
    return {
      fromRow: edge.fromRow,
      fromLane: edge.fromLane,
      viaLane: edge.viaLane,
      toRow,
      toLane: toRow === null ? edge.viaLane : (rows[toRow]?.lane ?? edge.viaLane),
    }
  })

  return { rows, edges, laneCount }
}

/** Row height in CSS pixels. The row's SVG sets the height of the whole row. */
export const ROW_HEIGHT = 26
export const LANE_WIDTH = 13
export const GRAPH_PAD = 9

/** Mid-lane hues that stay legible on a light and a dark backdrop. */
export const LANE_COLORS = ['#6C8FD6', '#3F9E77', '#D0703C', '#B062A8', '#C29A2E', '#4FA3B8', '#C25B6E', '#7E8B99']

export function laneColor(lane: number): string {
  return LANE_COLORS[lane % LANE_COLORS.length] ?? '#7E8B99'
}

type Shape = { top: number; bottom: number; markup: string }

export type GraphDrawing = {
  shapes: Shape[]
  width: number
  rowCount: number
}

function curve(x1: number, y1: number, x2: number, y2: number): string {
  if (x1 === x2) return `V${y2}`
  const mid = (y1 + y2) / 2
  return `C${x1} ${mid} ${x2} ${mid} ${x2} ${y2}`
}

export function drawGraph(commits: readonly CommitInfo[], headOid: string | null): GraphDrawing {
  const layout = layoutGraph(commits)
  const height = layout.rows.length * ROW_HEIGHT
  const x = (lane: number) => GRAPH_PAD + lane * LANE_WIDTH
  const y = (row: number) => row * ROW_HEIGHT + ROW_HEIGHT / 2
  const shapes: Shape[] = []

  for (const edge of layout.edges) {
    const xa = x(edge.fromLane)
    const xk = x(edge.viaLane)
    const ya = y(edge.fromRow)
    const color = laneColor(edge.viaLane)
    if (edge.toRow === null) {
      const path = xk === xa ? `M${xa} ${ya}V${height}` : `M${xa} ${ya}${curve(xa, ya, xk, ya + ROW_HEIGHT)}V${height}`
      shapes.push({ top: ya, bottom: height, markup: `<path d="${path}" fill="none" stroke="${color}" stroke-width="1.6" stroke-dasharray="3 3" opacity="0.65"/>` })
      continue
    }
    const xb = x(edge.toLane)
    const yb = y(edge.toRow)
    let path: string
    if (edge.toRow === edge.fromRow + 1) {
      path = `M${xa} ${ya}${curve(xa, ya, xb, yb)}`
    } else if (xk === xa) {
      path = `M${xa} ${ya}V${yb - ROW_HEIGHT}${curve(xk, yb - ROW_HEIGHT, xb, yb)}`
    } else {
      path = `M${xa} ${ya}${curve(xa, ya, xk, ya + ROW_HEIGHT)}V${yb - ROW_HEIGHT}${curve(xk, yb - ROW_HEIGHT, xb, yb)}`
    }
    shapes.push({ top: ya, bottom: yb, markup: `<path d="${path}" fill="none" stroke="${color}" stroke-width="1.6"/>` })
  }

  layout.rows.forEach((row, rowIndex) => {
    const cx = x(row.lane)
    const cy = y(rowIndex)
    const color = laneColor(row.lane)
    if (headOid !== null && commits[rowIndex]?.oid === headOid) {
      shapes.push({ top: cy - 8, bottom: cy + 8, markup: `<circle cx="${cx}" cy="${cy}" r="7.5" fill="none" stroke="${color}" stroke-width="1.2" opacity="0.85"/>` })
    }
    shapes.push({
      top: cy - 5,
      bottom: cy + 5,
      markup: row.isMerge
        ? `<circle cx="${cx}" cy="${cy}" r="4" fill="none" stroke="${color}" stroke-width="2.2"/>`
        : `<circle cx="${cx}" cy="${cy}" r="4.2" fill="${color}"/>`,
    })
  })

  return {
    shapes,
    width: GRAPH_PAD * 2 + Math.max(0, layout.laneCount - 1) * LANE_WIDTH,
    rowCount: layout.rows.length,
  }
}

/**
 * One row of the graph as a standalone SVG.
 *
 * The host draws it beside that row's own button, so the image's height sets
 * the row height and no cell-to-pixel assumption is needed. Lines cut at the
 * window edge meet the next window's, so stacked rows read as one graph.
 */
export function graphRowSvg(drawing: GraphDrawing, rowIndex: number): { source: string; width: number; height: number } {
  const top = rowIndex * ROW_HEIGHT
  const height = ROW_HEIGHT
  const bottom = top + height
  const inner = drawing.shapes.filter(shape => shape.bottom >= top && shape.top <= bottom).map(shape => shape.markup).join('')
  return {
    width: drawing.width,
    height,
    source: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ${top} ${drawing.width} ${height}" width="${drawing.width}" height="${height}">${inner}</svg>`,
  }
}

/** A plain-text lane summary, used only for accessible alt text. */
export function graphAlt(layout: GraphLayout, rowIndex: number, subject: string): string {
  const row = layout.rows[rowIndex]
  if (!row) return subject
  const parts: string[] = []
  for (let lane = 0; lane < layout.laneCount; lane += 1) {
    if (lane === row.lane) parts.push(row.isMerge ? 'merge' : 'commit')
    else if (row.through.includes(lane)) parts.push('line')
  }
  return `${parts.join(', ')}: ${subject}`
}