import { expect, it } from 'vitest'
import { avoidOpposingCells } from './road-control.mjs'

it('filters paths through opposing cells even if both endpoints are outside; unknown stays eligible', () => {
  const base = (i, px, teamId) => ({ i, iconType:56, px, py:100, teamId })
  const hex = { id:'FixtureHex', cx:100, cy:100, sites:[base(0,70,'WARDENS'), base(1,130,'COLONIALS')] }
  const allowed = avoidOpposingCells([hex], 50, 'WARDENS')
  expect(allowed({ shape:[[60,110],[90,110]] })).toBe(true)
  expect(allowed({ shape:[[60,110],[170,110]] })).toBe(false)
  expect(allowed({ shape:[[150,180],[150,200]] })).toBe(true)
  expect(avoidOpposingCells([{ ...hex, sites:[hex.sites[1]] }], 50, 'WARDENS')({ shape:[[60,110],[170,110]] })).toBe(true)
})
