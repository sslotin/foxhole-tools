import { expect, it } from 'vitest'
import { nativeHistory, withNativeRows } from './native-history.mjs'

const start = 1_800_000_000
const capture = seconds => {
  const at = (start + seconds) * 1000
  const rate = { at, since:at-1_800_000, wardens:0, colonials:11 }
  const record = { mapItems:[{ iconType:45, teamId:'COLONIALS' }, { iconType:56, teamId:'WARDENS', flags:16 },
    { iconType:52, teamId:'WARDENS' }], casualties:{ wardens:200, colonials:500 }, casualtyRate:rate }
  return { phase:'Conquest', warId:'w', warNumber:143, anchorMs:(start-1000)*1000, capturedAt:new Date(at).toISOString(),
    regions:{ A:record, B:{ ...record, casualtyRate:seconds ? rate : undefined } } }
}

it('uses only measured counts and complete world rates, keeping history before native observations', () => {
  const history = nativeHistory(nativeHistory([],capture(0)),capture(3))
  const earlier = [start-60,5,3,200,300,400,500]
  expect(withNativeRows([earlier,[start,9,10,11,12,13,14]],history)).toEqual([
    earlier,[start,0,2,null,null,400,1000],[start+3,0,2,0,22,400,1000]])
  expect(withNativeRows([],history,'A')[0]).toEqual([start,0,1,0,11,200,500])
  expect(withNativeRows([],history,'absent')).toEqual([])
})

it('keeps bounded minute checkpoints and the last poll only within the same conquest', () => {
  let history = []
  for (let second=0; second<=7263; second+=3) history = nativeHistory(history,capture(second))
  expect(history.length).toBeLessThanOrEqual(122)
  expect(history[0].t).toBeGreaterThanOrEqual(start+63)
  expect(history.slice(-3).map(p=>p.t)).toEqual([start+7200,start+7260,start+7263])
  for (const change of [{warId:'new'}, {warNumber:144}, {anchorMs:start*1000}]) {
    expect(nativeHistory(history,{...capture(7266), ...change})).toHaveLength(1)
  }
  expect(nativeHistory(history,{...capture(7266), phase:'Resistance'})).toEqual([])
})
