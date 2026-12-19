import { applyCasualtyRates, historyWindow } from '../war-map/casualty-rates.mjs'
import { matchSubregion, nativeSites } from '../war-map/subregions.mjs'
import { baseKind, baseOwner } from '../war-map/territory.mjs'
import { sameConquest } from './model.mjs'
import storagePositions from './sampled-storage.json' with { type:'json' }

const seconds = ms => Math.floor(ms / 1000)
const faction = team => team === 'WARDENS' || team === 'COLONIALS'

function regionState({ id }, index) {
  const bases = nativeSites(id).map(site => ({ site, assets:[] }))
  const assets = []
  for (const [icon, x, y, name] of storagePositions[id] ?? []) {
    const base = bases.find(b => b.site.name === name && b.site.kind === (icon === 88 ? 'relic' : 'town'))
    if (!base) continue
    const asset = { icon, x, y }
    base.assets.push(asset)
    assets.push(asset)
  }
  return { id, index, bases, assets }
}

// A frozen event may be an upgrade. Retain the start of the uninterrupted
// hold, including any completion already recorded under that site index.
function restore(world, regions) {
  const byIndex = world.sites.map(({ region, kind, name }, index) => {
    const area = regions[region]
    const match = matchSubregion(area.id, kind, name)
    const base = area.bases.find(b => b.site === match)
    if (!base) return
    if (base.index != null) base.ambiguous = true
    base.index = index
    return base
  })
  const unlinked = new Set()
  for (const [t, index, owner] of world.map) {
    const base = byIndex[index]
    if (!base || base.ambiguous) {
      unlinked.add(index)
      continue
    }
    if (owner !== base.owner) base.since = t
    base.owner = owner
    if (owner || faction(world.sites[index].lostBy?.[t])) base.evidence = true
  }
  for (const [, index, icon, owner, since] of world.storage) {
    const base = byIndex[index]
    if (!base || base.owner !== owner || base.since !== since) continue
    const asset = base.assets.find(a => a.icon === icon)
    if (asset) asset.seen = true
  }
  return unlinked
}

// undefined = unavailable, null = explicitly unheld. A gap breaks evidence
// for a takeover, whereas a construction or neutral marker does not.
function observe(world, area, base, t) {
  const { site, current:owner } = base
  if (base.ambiguous) return
  const changed = owner !== base.owner
  if (owner === undefined) {
    if (changed) world.map.push([t, base.index, null, 'gap'])
    base.evidence = false
  } else {
    if (base.index == null) {
      base.index = world.sites.push({ region:area.index, name:site.name, kind:site.kind, ...site.coordinates }) - 1
    }
    const index = base.index, record = world.sites[index]
    const scorched = base.scorched && record.scorchedAt == null
    if (scorched) world.sites[index] = { ...record, scorchedAt:t }
    if (changed || scorched) {
      world.map.push(base.evidence ? [t,index,owner] : [t,index,owner,'baseline'])
    }
    if (owner) base.evidence = true
  }
  if (changed) base.since = t
  base.owner = owner
  for (const asset of base.assets) {
    if (changed) asset.seen = false
    if (owner && asset.current === owner) {
      // Neither the first sighting nor a working asset at capture dates a
      // build. Require an observed transition within this same hold.
      if (!changed && !asset.seen && asset.previous !== undefined && asset.previous !== owner) {
        world.storage.push([t,base.index,asset.icon,owner,base.since])
      }
      asset.seen = true
    }
    asset.previous = asset.current
  }
}

function markerCounts(area, markers, world, t) {
  // Decoded regions share unchanged marker arrays. Revisit at the handoff
  // even if the last pre-handoff sample contained exactly the same markers.
  if (area.counts && area.markers === markers && area.published === !!world) return area.counts
  area.markers = markers
  area.published = !!world
  for (const base of area.bases) {
    base.present = base.scorched = false
    base.current = undefined
  }
  for (const asset of area.assets) {
    asset.present = false
    asset.current = undefined
  }
  let w = 0, c = 0, complete = true, any = false
  for (const [x,y,icon,teamId,flags] of markers ?? []) {
    const kind = baseKind(icon)
    const target = kind
      ? area.bases.find(({ site }) => site.kind === kind && site.coordinates.x === x && site.coordinates.y === y)
      : area.assets.find(a => a.icon === icon && a.x === x && a.y === y)
    if (!target) {
      if (kind) complete = false
      continue
    }
    const owner = baseOwner({ teamId, flags })
    target.current = target.present ? undefined : faction(owner) ? owner : null
    target.present = true
    if (kind) target.scorched = !!(flags & 16)
  }
  for (const base of area.bases) {
    if (base.current === undefined) {
      if (base.present || (world && base.owner !== undefined)) base.observed = true
      if (base.observed) complete = false
    } else {
      base.observed = any = true
      if (base.current === 'WARDENS') w++
      if (base.current === 'COLONIALS') c++
    }
    if (world) observe(world, area, base, t)
  }
  area.counts = complete && any ? [w,c] : [null,null]
  return area.counts
}

// Closed partitions keep their decoded sample identities across refreshes.
// A repaired gap breaks the prefix, as does a different frozen handoff. Keep
// the final shared sample out: a newer report in the same second supersedes it.
function reusablePrefix(previous, identity, frozen, samples, areas) {
  if (!sameConquest(previous?.war, identity) || previous.frozen !== frozen ||
      areas.some(({ id }) => !Object.hasOwn(previous.graphs, id))) return 0
  let n = 0
  while (n < samples.length && samples[n] === previous.samples[n]) n++
  return Math.max(0, n - 1)
}

export function sampledHistory(identity, samples, frozen, previous) {
  const { warId, warNumber, anchorMs } = identity
  const start = Math.ceil(anchorMs / 1000)
  if (frozen && (!sameConquest(frozen, identity) || frozen.shard !== 'Able' || frozen.start !== start)) {
    throw Error('Mismatched history prefix')
  }
  const world = { source:'War API', warId, warNumber, anchorMs, shard:'Able', start,
    capturedAt:new Date(samples.at(-1).at).toISOString(), graph:[...frozen?.graph ?? []], regions:[...frozen?.regions ?? []],
    sites:[...frozen?.sites ?? []], map:[...frozen?.map ?? []], storage:[...frozen?.storage ?? []] }
  const ids = new Set(world.regions.map(r => r.id))
  for (const { regions } of samples) for (const id of Object.keys(regions)) {
    if (!ids.has(id)) {
      ids.add(id)
      world.regions.push({ id })
    }
  }
  const areas = world.regions.map(regionState)
  const unlinked = restore(world, areas)
  const graphs = {}, rates = { regions:{} }, recent = []
  for (const { id } of areas) {
    graphs[id] = []
    rates.regions[id] = { casualties:{} }
  }
  const cutoff = frozen ? seconds(Date.parse(frozen.capturedAt)) : 0
  const reuse = reusablePrefix(previous, identity, frozen, samples, areas)
  for (let n = 0; n < samples.length; n++) {
    const sample = samples[n], t = seconds(sample.at)
    if (t < start || t === seconds(samples[n+1]?.at)) continue
    if (sample.markers && t > cutoff && unlinked.size) {
      for (const index of unlinked) world.map.push([t,index,null,'gap'])
      unlinked.clear()
    }
    while (recent.length && sample.at - recent[0].at > historyWindow) recent.shift()
    recent.push(sample)
    if (n >= reuse) {
      for (const { id } of areas) {
        const row = rates.regions[id], pair = sample.regions[id]
        row.casualties.wardens = pair?.[0]
        row.casualties.colonials = pair?.[1]
        row.casualtyRate = null
      }
      applyCasualtyRates(rates, recent)
    }
    const total = [t,0,0,0,0,0,0]
    for (const area of areas) {
      const id = area.id, pair = sample.regions[id]
      // A failed map poll says nothing about individual markers. Do not
      // advance the ownership/hold state or erase the last observation.
      const [w,c] = sample.markers == null ? [null,null]
        : markerCounts(area, sample.markers[id], t > cutoff ? world : null, t)
      // Ownership still replays from the beginning to preserve hold evidence;
      // only immutable chart rows and their weighted rates can be shared.
      const rate = pair && rates.regions[id].casualtyRate
      const row = n < reuse ? previous.graphs[id][graphs[id].length]
        : [t,w,c,rate?.wardens ?? null,rate?.colonials ?? null,pair?.[0] ?? null,pair?.[1] ?? null]
      graphs[id].push(row)
      for (let i = 1; i < row.length; i++) {
        if (row[i] == null) total[i] = null
        else if (total[i] != null) total[i] += row[i]
      }
    }
    if (t > (world.graph.at(-1)?.[0] ?? 0)) world.graph.push(total)
  }
  return { world, graphs, samples, war:identity, frozen }
}
