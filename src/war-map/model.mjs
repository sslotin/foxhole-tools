import { rateWindow } from './casualty-rates.mjs'

// Local coordinates are normalized War API coordinates, not latitude/longitude.
export const layers = { all: 'All sites', victory: 'Victory towns', base: 'Bases', stockpile: 'Storage', industry: 'Industry', resource: 'Resources', other: 'Other' }
export const teams = { WARDENS: 'Warden', COLONIALS: 'Colonial', NONE: 'Unclaimed' }
export function elapsedLabel(seconds, full = false) {
  const minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60), days = Math.floor(hours / 24)
  return [days, hours % 24, minutes % 60].map((n,i) => full || n ? `${n}${'dhm'[i]}` : '')
    .filter(Boolean).join(' ') || '<1m'
}
export const isVictory = site => !!(site.flags & 1)
export const isScorched = site => !!(site.flags & 16)
export const teamClass = team => ({ WARDENS: 'warden', COLONIALS: 'colonial', NONE: 'neutral' })[team] || 'unknown'
export function category(atlas, code) {
  const cat = atlas.iconTypes?.[code]?.category
  return cat === 'resources' ? 'resource' : Object.hasOwn(layers, cat) && !['all','victory'].includes(cat) ? cat : 'other'
}
export function matchesLayer(s, layer) { return layer === 'all' || (layer === 'victory' ? isVictory(s) : s.category === layer) }
export function hexPoints(cx, cy, r) {
  const h = Math.sqrt(3) * r / 2
  return [[cx-r,cy],[cx-r/2,cy-h],[cx+r/2,cy-h],[cx+r,cy],[cx+r/2,cy+h],[cx-r/2,cy+h]].map(x=>x.join(',')).join(' ')
}
export function frame(atlas, region) {
  const g = atlas.geometry, r = g.hexRadius
  const h = g.shape === 'square' ? 1.06 : .94
  return region ? [region.cx - 1.06*r, region.cy - h*r, r*2.12, 2*h*r] : [-.05*r, -.05*r, g.width+.1*r, g.height+.1*r]
}
export function point(region, obj, r, square = false) { return [region.cx + (obj.x-.5)*2*r, region.cy + (obj.y-.5)*(square ? 2 : Math.sqrt(3))*r] }
export function validPoint(s) { return s && Number.isFinite(s.x) && s.x >= 0 && s.x <= 1 && Number.isFinite(s.y) && s.y >= 0 && s.y <= 1 }
export function readSnapshot(raw) {
  if (raw?.available === false) return null
  if (raw?.schemaVersion !== 1 || raw.shard !== 'Able' || !Number.isInteger(raw.warNumber) || !Number.isFinite(Date.parse(raw.capturedAt)) || !raw.regions || Array.isArray(raw.regions) || typeof raw.regions !== 'object') throw new Error('Unrecognized Able map capture')
  return raw
}
const validCounts = value => [value?.wardens, value?.colonials].every(n => Number.isSafeInteger(n) && n >= 0)

const grouped = new Intl.NumberFormat('en-US')
export const formatMapCount = n => n == null ? '—' : n < 10_000 ? String(n) : grouped.format(n)

export function casualtyLabel(rate, total) {
  const counts = (pair, unit) => validCounts(pair)
    ? `Warden ${formatMapCount(pair.wardens)}, Colonial ${formatMapCount(pair.colonials)} ${unit}`
    : `— ${unit}`
  return `${counts(rate, 'casualties/h')} · ${counts(total, 'total')}`
}

export function captureRate(snapshot, region) {
  const native = snapshot?.regions[region]?.casualtyRate
  const rate = native ?? snapshot?.recentRates?.[region]
  if (!validCounts(rate) || !validCounts(snapshot.regions[region]?.casualties) || snapshot.phase !== 'Conquest' ||
      !Number.isSafeInteger(rate.at) || rate.at <= 0) return
  const captured = Date.parse(snapshot.capturedAt)
  if (!native && rate.source !== 'War API') return
  const elapsed = rate.at - rate.since
  const observed = native ? snapshot.regions[region].casualtiesLastUpdated ?? captured : rate.at
  if (rate.at === observed && rate.at <= captured && captured - rate.at <= 3_600_000 &&
      Number.isSafeInteger(rate.since) && elapsed === rateWindow) return rate
}

function projectRegion(atlas, r, record) {
  const observed = Array.isArray(record?.mapItems)
  const sites = (observed ? record.mapItems : []).filter(validPoint).map((s, i) => {
    const type = atlas.iconTypes?.[s.iconType]?.name ?? `Map icon ${s.iconType}`
    const [px, py] = point(r, s, atlas.geometry.hexRadius)
    return { ...s, i, type, category:category(atlas, s.iconType), px, py }
  })
  const labels = (record?.labels ?? r.labels ?? []).filter(l => validPoint(l) && l.name)
  const counts = { WARDENS:0, COLONIALS:0, NONE:0 }
  for (const s of sites) if (isVictory(s) && !isScorched(s) && Object.hasOwn(counts,s.teamId)) counts[s.teamId]++
  // Color represents victory town(s) only, never ownership of the entire region.
  const owners = Object.keys(counts).filter(t => counts[t])
  return { ...r, observed, sites, labels, counts, owner:owners.length === 1 ? owners[0] : null }
}

// The live API shares unchanged immutable layer arrays. Keep the corresponding
// projected markers stable, but always check the report clock for expired rates.
export function regionsIndex(atlas, snapshot, cache) {
  return atlas.regions.map(r => {
    const record = snapshot?.regions[r.id]
    const { mapItems, labels, casualtiesLastUpdated, lastUpdated } = record ?? {}
    const prior = cache?.get(r)
    const reuse = prior?.atlas === atlas && prior.mapItems === mapItems && prior.labels === labels
    const casualties = validCounts(record?.casualties) ? record.casualties : undefined
    const casualtyRate = captureRate(snapshot, r.id)
    const old = reuse && prior.row
    if (old && old.casualties === casualties && old.casualtyRate === casualtyRate &&
        old.casualtiesLastUpdated === casualtiesLastUpdated && old.lastUpdated === lastUpdated) return old
    const row = { ...(old || projectRegion(atlas, r, record)), casualties, casualtyRate, casualtiesLastUpdated, lastUpdated }
    cache?.set(r, { atlas, mapItems, labels, row })
    return row
  })
}
export const normalizePlace = name => name.normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/’/g, "'").toLowerCase()
export function findPlaces(regions, term, limit = 12) {
  const q = normalizePlace(term.trim())
  if (!q) return []
  const out = []
  for (const r of regions) if (normalizePlace(r.name).includes(q) || r.id.toLowerCase() === q) out.push({ region:r.id, name:r.name })
  for (const r of regions) {
    for (const s of r.sites) if (s.name && normalizePlace(s.name).includes(q)) out.push({ region:r.id, site:s.i, name:`${s.name} · ${r.name}` })
    for (const l of r.labels) if (normalizePlace(l.name).includes(q)) out.push({ region:r.id, label:l, name:`${l.name} · ${r.name}` })
    if (out.length >= limit) break
  }
  return out.slice(0,limit)
}
