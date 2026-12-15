import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { readWar } from './model.mjs'
import { victorySeries } from './victory.mjs'

const seed = { at:20, target:2, towns:[['A','Port','WARDENS'],['B','Camp','COLONIALS']] }
const war = { startAt:10, endAt:100, sites:[
  { region:'A', name:'Port', kind:'town', observations:[[12,'COLONIALS'],[24,null],[27,'COLONIALS']] },
  { region:'B', name:'Port', kind:'town', observations:[[25,'WARDENS']] },
  { region:'B', name:'Camp', kind:'relic', observations:[[26,null]] },
] }

it('starts only at a dated VP checkpoint and applies exact town changes without counting other captures', () => {
  expect(victorySeries(seed,war)).toEqual([[20,1,1,2],[24,0,1,2],[27,0,2,2]])
  expect(victorySeries(null,war)).toEqual([])
  expect(victorySeries({...seed, at:101},war)).toEqual([])
  expect(victorySeries({...seed, towns:[seed.towns[0],seed.towns[0]]},war)).toEqual([])
})

it('prefers native VP flags at capture time and subtracts each scorched town only once', () => {
  const mapItems = [
    {iconType:56,teamId:'WARDENS',flags:1}, {iconType:57,teamId:'WARDENS',flags:41},
    {iconType:58,teamId:'COLONIALS',flags:41}, {iconType:58,teamId:'NONE',flags:1},
    {iconType:58,teamId:'COLONIALS',flags:17}, {iconType:56,teamId:'COLONIALS',flags:0},
    {iconType:45,teamId:'WARDENS',flags:1},
  ]
  const capture = {capturedAt:new Date(100000).toISOString(),requiredVictoryTowns:4,regions:{ A:{mapItems,scorchedVictoryTowns:1} }}
  expect(victorySeries(seed,war,capture).at(-1)).toEqual([100,2,1,3])
  delete capture.regions.A.scorchedVictoryTowns
  expect(victorySeries(null,null,capture)).toEqual([[100,2,1,3]])
  delete capture.requiredVictoryTowns
  expect(victorySeries(null,null,capture)).toEqual([])
})

it('reconstructs both winning scores, including WC142 upgrades and a dated scorch', () => {
  const file = path => JSON.parse(readFileSync(`public/${path}.json`))
  const { wars } = file('replay/victory')
  for (const [id, expected] of [['able-142',[33,9,33]],['able-139',[7,32,32]]]) {
    const raw = file(`replay/${id}`)
    const replay = readWar(raw,raw)
    const rows = victorySeries(wars[id],replay)
    expect(rows.at(-1).slice(1)).toEqual(expected)
    if (id === 'able-142') {
      const snapshot = file('map/snapshot')
      const at = Date.parse(snapshot.capturedAt) / 1000
      expect(rows.findLast(row => row[0] <= at).slice(1)).toEqual([22,21,34])
      expect(rows.find(row => row[3] === 33)).toEqual([1794932101,22,20,33])
      expect(rows.at(-1)[0]).toBe(1795842661)
      expect(victorySeries(wars[id],replay,snapshot)).toEqual(rows)
    }
  }
})
