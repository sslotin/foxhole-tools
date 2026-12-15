// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref, shallowRef } from 'vue'
import { useLiveMap, warmActivity, warmRates } from './use-live-map.mjs'
import { captureRate } from './model.mjs'

const refresh = vi.hoisted(() => vi.fn())
vi.mock('./war-api.mjs', () => ({ createWarApi: () => refresh }))
const at = Date.parse('2026-12-14T11:00:00Z')
const seed = { source:'api', phase:'Conquest', warId:'w', warNumber:143, capturedAt:new Date(at).toISOString(),
  regions:{ A:{ casualties:{ wardens:100, colonials:20 }, casualtyRate:{ since:at-1800000, at, wardens:12, colonials:0 } } } }
const current = { ...seed, anchorMs:at-3600000, capturedAt:new Date(at+3000).toISOString(),
  regions:{ A:{ casualties:{ wardens:101, colonials:20 } } } }
let wrapper
afterEach(() => { wrapper?.unmount(); vi.useRealTimers(); vi.restoreAllMocks(); refresh.mockReset() })

it('keeps the previous native rate dated, separate from the latest counters and never carries it across resets', () => {
  const latest = warmRates(current, seed)
  expect(captureRate(latest,'A')).toMatchObject({ at, wardens:12, colonials:0 })
  expect(latest.regions.A.casualties.wardens).toBe(101)
  expect(current.recentRates).toBeUndefined()
  for (const patch of [{ warId:'b' }, { phase:'Resistance' }, { source:'other' }, { anchorMs:at-100 },
    { capturedAt:new Date(at+3600001).toISOString() }, { regions:{ A:{ casualties:{ wardens:99, colonials:20 } } } }]) {
    expect(warmRates({ ...current,...patch }, seed).recentRates).toBeUndefined()
  }
})

it('retains independently dated supplemental rates across direct polls without refreshing their age', () => {
  const report = { source:'FoxholeStats', at:at-60_000, wardens:0, colonials:28 }
  const supplemental = { ...seed, regions:current.regions, reportedRates:{ A:report } }
  const first = warmRates(current, supplemental)
  expect(captureRate(first,'A')).toEqual(report)
  const later = ms => ({ ...current, capturedAt:new Date(at+ms).toISOString() })
  const next = warmRates(later(3_540_000), first)
  expect(captureRate(next,'A')).toEqual(report)
  expect(captureRate(warmRates(later(3_540_001), next),'A')).toBeUndefined()
  expect(captureRate(warmRates(current, { ...supplemental, shard:'Charlie' }),'A')).toBeUndefined()
  const native = { ...current, regions:{ A:{ ...current.regions.A, casualtyRate:{ since:at-1_800_000, at:at+3000, wardens:5, colonials:0 } } } }
  expect(warmRates(native, first)).toBe(native)
})

it('fills only gaps from matching, recent regional history without overwriting native totals or rates', () => {
  const row = [at/1000,90,10,38,0]
  const report = { warId:'w', anchorMs:current.anchorMs, regions:{ A:[row] } }
  const result = warmActivity(current, report)
  expect(captureRate(result,'A')).toEqual({ source:'FoxholeStats', at, wardens:38, colonials:0 })
  expect(result.regions).toBe(current.regions)
  const filled = warmRates(current, seed)
  expect(warmActivity(filled, report)).toBe(filled)
  for (const patch of [{ warId:'other' }, { anchorMs:at }, ...[
    [at/1000+5,90,10,38,0], [at/1000-3600,90,10,38,0], [at/1000,102,10,38,0], [at/1000,90,10,null,0],
  ].map(r => ({ regions:{ A:[r] } }))]) expect(warmActivity(current, { ...report, ...patch })).toBe(current)
})

it('does not delay the first map for history or refetch it on marker updates', async () => {
  vi.useFakeTimers()
  const pending = Promise.withResolvers(), load = vi.fn(() => pending.promise)
  refresh.mockResolvedValue(current)
  let latest
  wrapper = mount({ setup() {
    latest = useLiveMap(() => true, shallowRef(), async () => seed, undefined, load)
    return () => null
  } })
  await vi.advanceTimersByTimeAsync(0)
  expect(latest.value).toBe(current)
  const history = { warId:'w', samples:[] }
  pending.resolve(history)
  await vi.advanceTimersByTimeAsync(6000)
  expect(load).toHaveBeenCalledOnce()
  expect(refresh).toHaveBeenLastCalledWith(expect.objectContaining({ casualtyHistory:history }))
})

it('keeps the successful capture time on failure and does not revive rates after a counter reset', async () => {
  vi.useFakeTimers()
  vi.spyOn(console,'warn').mockImplementation(() => {})
  const reset = { ...current, capturedAt:new Date(at+9000).toISOString(), regions:{ A:{ casualties:{ wardens:99, colonials:20 } } } }
  refresh.mockResolvedValueOnce(current).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(reset)
    .mockResolvedValue({ ...current, capturedAt:new Date(at+12000).toISOString() })
  let latest
  wrapper = mount({ setup() {
    latest = useLiveMap(() => true, shallowRef(seed), async () => seed)
    return () => null
  } })
  await vi.advanceTimersByTimeAsync(3001)
  expect(refresh).toHaveBeenCalledTimes(2)
  expect(latest.value.capturedAt).toBe(current.capturedAt)
  expect(captureRate(latest.value,'A').at).toBe(at)
  await vi.advanceTimersByTimeAsync(9000)
  expect(refresh).toHaveBeenCalledTimes(4)
  expect(captureRate(latest.value,'A')).toBeUndefined()
})

it('polls every three seconds, pausing and aborting on rewind, tab hide and unmount', async () => {
  vi.useFakeTimers()
  const active = ref(false), hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  const pending = Promise.withResolvers()
  refresh.mockResolvedValue(current).mockResolvedValueOnce(current).mockReturnValueOnce(pending.promise)
  let latest
  wrapper = mount({ setup() {
    latest = useLiveMap(() => active.value, shallowRef(seed), async () => seed)
    return () => null
  } })
  active.value = true
  await vi.advanceTimersByTimeAsync(2999)
  expect(refresh).toHaveBeenCalledTimes(1)
  expect(latest.value.capturedAt).toBe(current.capturedAt)
  await vi.advanceTimersByTimeAsync(7000)
  expect(refresh).toHaveBeenCalledTimes(2)
  active.value = false
  await vi.advanceTimersByTimeAsync(0)
  expect(refresh.mock.calls[1][0].signal.aborted).toBe(true)
  pending.resolve(seed)
  await vi.advanceTimersByTimeAsync(5000)
  expect(latest.value.capturedAt).toBe(current.capturedAt)
  active.value = true
  await vi.advanceTimersByTimeAsync(1)
  expect(refresh).toHaveBeenCalledTimes(3)
  hidden.mockReturnValue(true)
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.advanceTimersByTimeAsync(8000)
  expect(refresh).toHaveBeenCalledTimes(3)
  hidden.mockReturnValue(false)
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.advanceTimersByTimeAsync(1)
  expect(refresh).toHaveBeenCalledTimes(4)
  wrapper.unmount(); wrapper = null
  await vi.advanceTimersByTimeAsync(6000)
  expect(refresh).toHaveBeenCalledTimes(4)
})
