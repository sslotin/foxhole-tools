import { expect, it } from 'vitest'
import { DAY_MS, encodeDay } from '../war-map/history-codec.mjs'
import { readDays } from './use-war-history.mjs'

const identity = { warNumber:143, warId:'able', anchorMs:1_790_000_000_000 }
function dayFile(day, offset = 1) {
  const at = identity.anchorMs + day * DAY_MS + offset
  return encodeDay({ ...identity,day },[{ at,regions:{DeadLandsHex:[day,0]},markers:null }])
}

it('bounds concurrent reads, keeps independent good days, retries gaps and seals the previous day on rollover', async () => {
  const cache = new Map(), controller = new AbortController(), calls = []
  let requests = 0, peak = 0
  const files = Array.from({length:8},(_,day)=>dayFile(day))
  files[1] = { ...files[1], warId:'foreign' }
  files[2] = { ...files[2], anchorMs:1 }
  files[3] = { ...files[3], warNumber:144 }
  files[4] = { ...files[4], rows:[] }
  files[5] = dayFile(6)
  const json = async url => {
    const day = Number(url.split('day=')[1])
    calls.push(day)
    peak = Math.max(peak,++requests)
    await Promise.resolve()
    requests--
    return files[day]
  }
  const load = n => readDays(json,{ ...identity,days:Array.from({length:n},(_,i)=>i) },cache,controller.signal)
  expect((await load(7)).map(s=>s.regions.DeadLandsHex[0])).toEqual([0,6])
  expect(peak).toBe(4)
  for (let i=1;i<=6;i++) files[i] = dayFile(i,200)
  calls.length = 0
  const all = await load(7)
  expect(all).toHaveLength(7)
  expect(calls.sort()).toEqual([1,2,3,4,5,6])
  files[6] = dayFile(6,1)
  expect(await load(7)).toEqual(all)
  files[6] = null
  expect(await load(8)).toHaveLength(8)
  calls.length = 0
  files[6] = dayFile(6,300)
  expect((await load(8))[6].at).toBe(identity.anchorMs + 6*DAY_MS + 300)
  expect(calls.sort()).toEqual([6,7])
  calls.length = 0
  await load(8)
  expect(calls).toEqual([7])
})

it('cancels the worker pool on war changes and ignores late responses', async () => {
  const controller = new AbortController(), cache = new Map(), requests = []
  const json = async (_,request) => {
    requests.push(request)
    await Promise.resolve()
    controller.abort()
    return dayFile(0)
  }
  expect(await readDays(json,{ ...identity,days:[0,1,2,3,4] },cache,controller.signal)).toEqual([])
  expect(requests).toHaveLength(4)
  expect(requests.every(r=>r.signal.aborted)).toBe(true)
})
