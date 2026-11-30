import { describe, expect, it } from 'vitest'
import activity from '../../parser/examples/war-dashboard/activity.json' with {type:'json'}
import infrastructure from '../../parser/examples/war-dashboard/infrastructure.json' with {type:'json'}
import bands from '../../parser/examples/war-dashboard/forecast-bands.json' with {type:'json'}
import { activeWar, busyHexes, hexes, milestones, siteRows, techRows } from './model.mjs'

const now = Date.parse(activity.asOf)
describe('WC142 replay: 29 October 2026, 18:00 UTC', () => {
  it('uses prior wars only and anchors both tech tracks to the official start', () => {
    expect(activity.asOf).toBe(infrastructure.asOf)
    expect(bands.trainingThroughWar.infrastructure).toBeLessThan(activity.warNumber)
    expect(bands.trainingThroughWar.tech).toBeLessThan(activity.warNumber)
    const rows = techRows(activity.startTime,bands)
    expect(rows).toHaveLength(12)
    expect(new Date(rows[3].aluminum.mid).toISOString()).toBe('2026-10-31T06:00:03.238Z')
    expect(milestones).toEqual({4:'sledge',5:'T2',10:'T3'})
    for (const r of rows) for (const track of ['aluminum','vehicle']) {
      expect(r[track].low).toBeLessThan(r[track].mid); expect(r[track].mid).toBeLessThan(r[track].high)
    }
  })
  it('matches measured per-hex values and uses an inclusive threshold on the sum', () => {
    const rows=busyHexes(activity,now)
    expect(rows).toHaveLength(8)
    expect(rows[0]).toEqual({region:'Farranac Coast',warden:989.2,colonial:560.5,total:1549.7})
    expect(busyHexes({...activity,casualties:[{region:'A',warden:49,colonial:51},{region:'B',warden:98,colonial:1}]},now)).toHaveLength(1)
  })
  it('matches eligible map sites and checks subsequent actual events separately from the predictor', () => {
    const rows = siteRows(infrastructure,activity,bands,now)
    expect(rows.map(s=>s.site)).toEqual(['Loggerhead',"Liar's Haven",'Arcadia'])
    expect(rows.every(s=>hexes.some(h=>h.name===s.region))).toBe(true)
    expect(rows.every(s=>s.eta.low >= now)).toBe(true) // all three were still pending at the cutoff
    // Later WC142 Storage Depot Taken events #1307231, #1307805 (never forecast inputs).
    for (const [i,observed] of ['2026-11-01T06:12:02Z','2026-11-02T08:17:01Z'].entries()) {
      const actual = Date.parse(observed)
      expect(actual).toBeGreaterThan(rows[i].eta.low); expect(actual).toBeLessThan(rows[i].eta.high)
    }
    // The third ownership spell ended before its median; there is no observed rebuild to score.
    expect(Date.parse('2026-10-30T13:10:01Z')).toBeLessThan(rows[2].eta.mid)
  })
  it('does not carry a past war, a stale sample, or a relic aircraft estimate onto a town', () => {
    expect(activeWar({...activity, warStatus:'resistance'},now)).toBe(false)
    expect(busyHexes(activity,now+3600_001)).toEqual([])
    expect(siteRows({...infrastructure,warNumber:141},activity,bands,now)).toEqual([])
    const site = {...infrastructure.sites[0],kind:'aircraft-depot'}
    expect(siteRows({...infrastructure,sites:[site]},activity,bands,now)).toEqual([])
    expect(siteRows({...infrastructure,sites:[{...site,base:'relic'}]},activity,bands,now)).toHaveLength(1)
  })
})
