import { expect, it } from 'vitest'
import atlas from '../../public/map/atlas.json' with { type: 'json' }
import capture from '../../public/map/snapshot.json' with { type: 'json' }
import feed from '../../public/map/rebuilds.json' with { type: 'json' }
import earlier from '../../parser/examples/war-dashboard/forecast-bands.json' with { type: 'json' }
import later from '../war-dashboard/forecast-bands.json' with { type: 'json' }
import { regionsIndex } from './model.mjs'
import { matchingRebuilds, rebuildEstimate } from './rebuild-estimates.mjs'

it('pins each archived estimate to both distinct markers and the regional observation', () => {
  expect(feed.sites).toHaveLength(7)
  const regions = regionsIndex(atlas, capture)
  for (const row of feed.sites) {
    const region = regions.find(r => r.id === row.regionId)
    const selected = region.sites.find(s => s.iconType === row.baseMarker.iconType && s.x === row.baseMarker.x && s.y === row.baseMarker.y)
    expect(matchingRebuilds(capture, region, selected, feed)).toContain(row)
    expect(matchingRebuilds(capture, { ...region, sites: [selected] }, selected, feed)).toEqual([])
    expect(matchingRebuilds(capture, region, { ...selected, teamId: 'NONE' }, feed)).toEqual([])
    expect(matchingRebuilds({ ...capture, warNumber: 143 }, region, selected, feed)).toEqual([])
    expect(matchingRebuilds(capture, { ...region, lastUpdated: region.lastUpdated - 1000 }, selected, feed)).toEqual([])
    expect(rebuildEstimate(row, 142, later)).toBeNull()
    expect(rebuildEstimate(row, 142, earlier).eta.low).toBeGreaterThan(Date.parse(row.observedAt))
  }
})

it('does not project stale or mixed-war feeds onto a current snapshot', () => {
  const latest = { ...capture, historical: false, warNumber: 143, phase: 'Conquest' }
  const row = feed.sites[0], region = regionsIndex(atlas, latest).find(r => r.id === row.regionId)
  const selected = region.sites.find(s => s.iconType === row.baseMarker.iconType && s.x === row.baseMarker.x && s.y === row.baseMarker.y)
  const updated = { ...feed, historical: false, warNumber: 143 }
  expect(matchingRebuilds(latest, region, selected, updated, Date.parse(feed.asOf))).toContain(row)
  expect(matchingRebuilds(latest, region, selected, updated, Date.parse(feed.asOf) + 3600001)).toEqual([])
  expect(matchingRebuilds(latest, region, selected, feed, Date.parse(feed.asOf))).toEqual([])
})
