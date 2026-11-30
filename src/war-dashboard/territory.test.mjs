import { describe, expect, it } from 'vitest'
import fixture from '../../parser/examples/war-dashboard/territory.json'
import activity from '../../parser/examples/war-dashboard/activity.json'
import history from './territory-history.json'
import { territoryPlot, territorySnapshot, territoryTrajectories } from './territory.mjs'

const replayAt = Date.parse(activity.asOf)

describe('Able territory chart', () => {
  it('uses the replay cutoff and shows historical wars without the focal war’s full trajectory', () => {
    const data = territorySnapshot(fixture, activity, true)
    expect(data.point).toMatchObject({ observedAt: '2026-10-29T17:31:02Z', ageSeconds: 174241, warden: 216, colonial: 215 })
    expect(data.sameAge).toMatchObject({ n: 141, below: 82, tied: 0 })
    expect(data.vsOpenings).toMatchObject({ n: 126, below: 72, tied: 1, ageSeconds: 21600 })
    expect(data.series.at(-1)).toEqual([data.point.ageSeconds, 5012])
    const rows = territoryTrajectories(history, activity, data, true)
    expect(rows.filter(r => r.war === 142)).toEqual([{ war: 142, style: 'current', points: data.series }])
    expect(rows.filter(r => r.style === 'past').every(r => r.war < 142)).toBe(true)
  })

  it('rejects future, stale, mismatched or resistance snapshots', () => {
    expect(territorySnapshot({ ...fixture, point: { ...fixture.point, observedAt: '2026-10-29T18:01:00Z' } }, activity, true)).toBeNull()
    expect(territorySnapshot(fixture, { ...activity, warNumber: 143 }, true)).toBeNull()
    expect(territorySnapshot(fixture, activity, false, replayAt + 7*60_000)).toBeNull()
    const inactive = { ...activity, warStatus: 'resistance', endTime: '2026-11-28T05:18:49.066Z' }
    expect(territorySnapshot(fixture, inactive, false, Date.parse('2026-11-29T12:00:00Z'))).toBeNull()
    expect(territoryTrajectories(history, inactive, null, false, Date.parse('2026-11-29T12:00:00Z')).at(-1))
      .toMatchObject({ style: 'last', war: 142 })
  })

  it('plots data and starts a new segment across gaps', () => {
    const graph = territoryPlot([{ war: 99, style: 'past', points: [[1, 5123], [36000, 4532], null, [86000, 7900], [300000, 8348]] }], true)
    expect(graph.days.map(([age]) => age)).toEqual([0, 1, 2, 3])
    expect(graph.curves[0].path).toMatch(/^M[^L]*L[^M]*M[^L]*$/)
  })
})
