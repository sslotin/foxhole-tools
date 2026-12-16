import { expect, it } from 'vitest'
import { civilWars } from './civil-wars.mjs'

const h = 3600, w = 'WARDENS', c = 'COLONIALS'

it('tests strict thresholds using rates derived from successive totals', () => {
  expect(civilWars([[0, 100, 100], [h, 150, 100], [2*h, 201, 105], [2.5*h, 203, 131]]))
    .toEqual([[2.5*h, c, [[2.5*h, .5*h, 2, 26]]]])
})

it('extends a merge through contrary factions, preserving the first qualifying end and faction', () => {
  const rows = [[0, 0, 0], [h, 51, 0], [2*h, 51, 0], [3*h, 51, 51], [5*h, 51, 51], [6*h, 51, 102]]
  const events = [[h, w, [[h,h,51,0], [3*h,2*h,51,51]]], [6*h, c, [[6*h,h,0,51]]]]
  for (const [i, row] of rows.entries()) {
    const known = events.filter(([end]) => end <= row[0])
    expect(civilWars(rows.slice(0, i + 1))).toEqual(known.map(([end, team, steps]) =>
      [end, team, steps.filter(([t]) => t <= row[0])]))
  }
})

it('uses the first chart sample or supplied start and checks the inclusive 240-hour end boundary', () => {
  const rows = [[h, 0, 0], [240*h, 0, 0], [241*h, 60, 0], [242*h, 60, 60]]
  expect(civilWars(rows)).toEqual([[241*h, w, [[241*h,h,60,0]]]])
  expect(civilWars(rows, 0)).toEqual([])
  expect(civilWars([[0, 0, 0], [h, 60, 0], [2*h, 60, 60]], h)).toEqual([[2*h, c, [[2*h,h,0,60]]]])
  expect(civilWars([])).toEqual([])
})

it('ignores intervals with missing, invalid or regressed counts without bridging them', () => {
  const rows = [[0, 0, 50], [h, 120, null], [2*h, 240, 50], [3*h, 300, 49],
    [4*h, 301, -1], [5*h, 400, 50], [6*h, 400, Infinity], [7*h, 500, 60], [8*h, 551, 60]]
  expect(civilWars(rows)).toEqual([[8*h, w, [[8*h,h,51,0]]]])
})

it('does not divide by zero for duplicate timestamps', () => {
  expect(civilWars([[0, 0, 0], [0, 1000, 0], [h, 1000, 51]])).toEqual([[h, c, [[h,h,0,51]]]])
})
