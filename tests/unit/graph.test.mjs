import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { ROW_HEIGHT, drawGraph, graphAlt, graphRowSvg, laneColor, layoutGraph } from '../../src/graph/lanes.ts'

const oid = ch => ch.repeat(40)
const commit = (ch, parents = []) => ({
  oid: oid(ch),
  parents: parents.map(oid),
  authorName: 'Ada',
  authorEmail: 'ada@example.invalid',
  authorTime: 1_700_000_000,
  committerName: 'Ada',
  committerTime: 1_700_000_000,
  subject: `commit ${ch}`,
})

describe('lane allocation', () => {
  test('a straight line stays in one lane', () => {
    const layout = layoutGraph([commit('1', ['2']), commit('2', ['3']), commit('3')])
    assert.equal(layout.laneCount, 1)
    assert.deepEqual(layout.rows.map(row => row.lane), [0, 0, 0])
    assert.deepEqual(layout.rows.map(row => row.through), [[], [], []])
  })

  test('a merge opens a second lane and closes it at the parent', () => {
    // 1 is a merge of 2 (first parent) and 3; 2 and 3 both sit on 4.
    const layout = layoutGraph([commit('1', ['2', '3']), commit('2', ['4']), commit('3', ['4']), commit('4')])
    assert.equal(layout.rows[0].isMerge, true)
    assert.equal(layout.rows[0].lane, 0)
    assert.equal(layout.rows[1].lane, 0)
    assert.equal(layout.rows[2].lane, 1)
    assert.deepEqual(layout.rows[2].through, [0])
    assert.equal(layout.rows[3].lane, 0)
    assert.equal(layout.laneCount, 2)
  })

  test('an octopus merge takes one lane per extra parent', () => {
    const layout = layoutGraph([commit('1', ['2', '3', '4']), commit('2'), commit('3'), commit('4')])
    assert.equal(layout.laneCount, 3)
    assert.deepEqual(layout.rows.slice(1).map(row => row.lane), [0, 1, 2])
  })

  test('a parent outside the page keeps its edge, with no target row', () => {
    const layout = layoutGraph([commit('1', ['9'])])
    assert.equal(layout.edges.length, 1)
    assert.equal(layout.edges[0].toRow, null)
    assert.equal(layout.edges[0].viaLane, 0)
  })

  test('two lanes waiting for the same commit converge on the leftmost', () => {
    const layout = layoutGraph([commit('1', ['2', '3']), commit('3', ['4']), commit('2', ['4']), commit('4')])
    const target = layout.edges.filter(edge => edge.toRow === 3)
    assert.equal(target.length, 2)
    for (const edge of target) assert.equal(edge.toLane, layout.rows[3].lane)
  })

  test('an empty page draws nothing rather than throwing', () => {
    const layout = layoutGraph([])
    assert.deepEqual(layout.rows, [])
    assert.deepEqual(layout.edges, [])
    const drawing = drawGraph([], null)
    assert.equal(drawing.rowCount, 0)
    assert.equal(graphRowSvg(drawing, 0).source.includes('<circle'), false)
  })

  test('a repeated oid does not shift the rows', () => {
    const layout = layoutGraph([commit('1', ['2']), commit('2'), commit('2')])
    assert.equal(layout.rows.length, 3)
    assert.equal(layout.edges[0].toRow, 1)
  })
})

describe('row rendering', () => {
  const commits = [commit('1', ['2', '3']), commit('2', ['4']), commit('3', ['4']), commit('4')]

  test('every row is one SVG whose height is the row height', () => {
    const drawing = drawGraph(commits, oid('1'))
    for (let row = 0; row < commits.length; row += 1) {
      const svg = graphRowSvg(drawing, row)
      assert.equal(svg.height, ROW_HEIGHT)
      assert.equal(svg.width, drawing.width)
      assert.equal(svg.source.includes(`viewBox="0 ${row * ROW_HEIGHT} ${drawing.width} ${ROW_HEIGHT}"`), true)
      assert.equal(svg.source.includes('<circle'), true)
    }
  })

  test('a long edge appears in every row it crosses, so windows line up', () => {
    // 1 -> 4 spans rows 0..3; each intermediate row must carry part of it.
    const spanning = [commit('1', ['4']), commit('2', ['4']), commit('3', ['4']), commit('4')]
    const drawing = drawGraph(spanning, null)
    for (let row = 0; row < 3; row += 1) {
      assert.equal(graphRowSvg(drawing, row).source.includes('<path'), true)
    }
  })

  test('HEAD is ringed, and only HEAD', () => {
    const drawing = drawGraph(commits, oid('2'))
    const rings = drawing.shapes.filter(shape => shape.markup.includes('r="7.5"'))
    assert.equal(rings.length, 1)
    assert.equal(rings[0].top, ROW_HEIGHT + ROW_HEIGHT / 2 - 8)
  })

  test('a merge node is hollow and a normal node is filled', () => {
    const drawing = drawGraph(commits, null)
    const nodes = drawing.shapes.filter(shape => shape.markup.includes('r="4"') || shape.markup.includes('r="4.2"'))
    assert.equal(nodes[0].markup.includes('fill="none"'), true)
    assert.equal(nodes[1].markup.includes('fill="none"'), false)
  })

  test('an edge leaving the page is dashed', () => {
    const drawing = drawGraph([commit('1', ['9'])], null)
    assert.equal(drawing.shapes.some(shape => shape.markup.includes('stroke-dasharray')), true)
  })

  test('lane colours repeat rather than run out', () => {
    assert.equal(laneColor(0), laneColor(8))
    assert.notEqual(laneColor(0), laneColor(1))
  })

  test('the alt text names what the row draws', () => {
    const layout = layoutGraph(commits)
    assert.equal(graphAlt(layout, 0, 'merge subject'), 'merge: merge subject')
    assert.equal(graphAlt(layout, 2, 'side subject'), 'line, commit: side subject')
    assert.equal(graphAlt(layout, 99, 'gone'), 'gone')
  })

  test('a wide fan-out widens the image, not the row', () => {
    const many = [commit('1', ['2', '3', '4', '5', '6']), commit('2'), commit('3'), commit('4'), commit('5'), commit('6')]
    const drawing = drawGraph(many, null)
    assert.equal(drawing.width > 50, true)
    assert.equal(graphRowSvg(drawing, 0).height, ROW_HEIGHT)
  })
})