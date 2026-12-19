import { historyShading } from '../war-replay/history-shading.mjs'
import { siteIdentity } from '../war-replay/openings.mjs'
import { insideHex } from './geometry.mjs'
import { hexPoints, point, validPoint } from './model.mjs'
import { matchSubregion, nativeSites } from './subregions.mjs'
import { territoryCells } from './territory.mjs'

// Only cursor-visible observations become markers. The basic family glyphs do
// not establish a tier, victory flag, storage entrance or build state.
export function historyRows(atlas, history) {
  const radius = atlas.geometry.hexRadius
  return atlas.regions.map(hex => {
    const { id, cx, cy, status } = hex
    const disabled = status === 'disabled'
    const record = disabled ? null : history.observations.get(id)
    const sites = []
    for (const site of record?.sites ?? []) {
      if (!validPoint(site.coordinates)) continue
      const [px, py] = point(hex, site.coordinates, radius)
      if (!insideHex([px, py], hex, radius)) continue
      const town = site.kind === 'town', relic = site.kind === 'relic'
      sites.push({ ...site, region:id, i:site.id, x:site.coordinates.x, y:site.coordinates.y, px, py,
        teamId:site.owner, category:town || relic ? 'base' : 'other',
        type:town ? 'Town Base' : relic ? 'Relic Base' : 'Site', iconType:town ? 56 : relic ? 45 : undefined })
    }
    const known = new Set(sites.map(siteIdentity))
    const labels = disabled ? [] : [
      ...(hex.labels ?? []).filter(l => l.name && validPoint(l)).map(({name,x,y}) => ({name,x,y})),
      ...nativeSites(id).filter(s => !known.has(siteIdentity(s))).map(s => ({ name:s.name, ...s.coordinates })),
    ]
    const [casualties, casualtyRate] = history.casualties?.regions?.[id] ?? []
    return { ...hex, points:hexPoints(cx, cy, radius), observed:!!record, sites, labels,
      owner:null, counts:{ WARDENS:0, COLONIALS:0, NONE:0 }, casualties, casualtyRate }
  })
}

// Unreported anchors bound the partition but are never selectable or routable.
export function historyCells(regions, history, partitions) {
  const { atlas, anchors, observations, openingSites, useNativeSeeds } = history
  const radius = atlas.geometry.hexRadius
  const estimates = historyShading(atlas, anchors, observations, openingSites)
  return new Map(regions.map(hex => {
    if (hex.status === 'disabled') return [hex.id, []]
    const known = new Set(hex.sites.map(siteIdentity))
    const gaps = (anchors?.get(hex.id) ?? []).filter(s => validPoint(s.coordinates) && !known.has(siteIdentity(s)))
    function seedPoint(site, owner) {
      const seed = site.seed ?? (useNativeSeeds && matchSubregion(hex.id, site.kind, site.name, site.coordinates)?.seed)
      const [px, py] = point(hex, seed || site.coordinates, radius)
      return { i:site.id, px, py, owner, takenAt:site.takenAt }
    }
    const seeds = [...hex.sites.map(s => seedPoint(s, s.teamId)), ...gaps.map(s => seedPoint(s, null))]
    const cells = territoryCells(hex, radius, seeds, false, partitions)
    if (cells.length > 1) for (const cell of cells) {
      if (cell.tone !== 'unknown') continue
      const report = hex.sites.find(s => s.id === cell.id)
      if (report) cell.wasTeam = report.wasTeam
      else cell.estimate = estimates.get(cell.id)
    }
    return [hex.id, cells]
  }))
}
