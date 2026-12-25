// Current Able markup only; see replay-generate.py map_rows for the archive
// dialects. Resolve labels through this page's live links and native region IDs.
const link = /<a class="mapLink" href="\.\/\?map=(\w{1,64})&days=999">([^<]{1,128})<\/a>/g
const event = /<li data-iconType='(17|33|45|52|56|57|58|88)' class='[^']{0,80}' title='\[(\d{1,15})\]'><span class='(WARDENS|COLONIALS|SOMEONE)'><img src='images\/MapIcons\/cache\/MapIcon(\w{1,48})\.png' *\/>([^<]{1,320})<\/span><span class='\3'>\s*Game Day (\d{1,5}),\s*<span style='font-weight:normal;' class='time'>(\d{1,12})<\/span>\s*<\/span><\/li>/g
const types = {
  17: ['town', 'Refinery', 'Manufacturing', 17],
  33: ['town', 'Storage Facility', 'StorageFacility', 33],
  52: ['town', 'Seaport', 'Seaport', 52],
  88: ['relic', 'Aircraft Depot', 'AircraftDepot', 88],
  45: ['relic', 'Relic Base', 'RelicBase'],
  56: ['town', 'Town Base T1', 'TownBaseTier1'],
  57: ['town', 'Town Base T2', 'TownBaseTier2'],
  58: ['town', 'Town Base T3', 'TownBaseTier3'],
}
const clean = text => text.replace(/&(?:apos|#0*39|#x27);/gi, "'").replace(/&amp;/g, '&').trim().replace(/\s+/g, ' ')

export function liveEvents(page, nativeRegions, anchorMs, endMs) {
  if (!nativeRegions) return
  const labels = new Map()
  for (const [, id, label] of page.matchAll(link)) {
    if (!Object.hasOwn(nativeRegions, id)) continue
    const name = clean(label), key = name.toLowerCase()
    if (labels.has(key) && labels.get(key).id !== id) return
    labels.set(key, { id, name })
  }
  const events = new Map()
  for (const [, code, serial, team, icon, text, day, stamp] of page.matchAll(event)) {
    const t = Number(stamp), id = Number(serial)
    // One game day per real hour, numbered from the exact conquest start.
    if (!id || t * 1000 < anchorMs || t * 1000 > endMs ||
        Number(day) !== 1 + Math.floor((t * 1000 - anchorMs) / 3_600_000)) continue
    const action = /^(.+?) - (.+) was (Taken|Lost|Nuked|Upgraded to T[23]) by (Wardens|Colonials|Someone)$/.exec(clean(text))
    if (!action) continue
    const [, label, place, verb, actor] = action
    const scorched = verb === 'Nuked'
    if (actor === 'Someone' && !scorched) continue
    const area = labels.get(label.toLowerCase())
    const [kind, suffix, base, asset] = types[code]
    if (verb.startsWith('Upgraded') && !suffix.endsWith(verb.slice(-2))) continue
    const owner = verb === 'Taken' || verb.startsWith('Upgraded') ? team : null
    const lostBy = verb === 'Lost' ? team : null
    if (!area || team !== actor.toUpperCase() || icon !== base + (owner ? actor.slice(0, -1) : '') ||
        !place.endsWith(' ' + suffix)) continue
    const name = place.slice(0, -suffix.length - 1)
    if (!name) continue
    const key = `${area.id}:${kind}:${name}`
    const prior = events.get(id)
    if (prior && (prior.key !== key || prior.t !== t || prior.owner !== owner || prior.lostBy !== lostBy || prior.code !== code || prior.scorched !== scorched)) return
    events.set(id, { id, t, key, area, name, kind, owner, lostBy, asset, code, scorched, taken:verb === 'Taken' })
  }
  if (!events.size) return

  const regions = [], sites = [], regionIndex = new Map(), siteIndex = new Map(), rows = new Map()
  // Feed IDs order simultaneous changes. Keep only the final observation per
  // site at that second, never interpolating an ownership or a timestamp.
  const ordered = [...events.values()].sort((a, b) => a.t - b.t || a.id - b.id)
  for (const row of ordered) {
    const { t, key, area, name, kind, asset } = row
    if (!asset) {
      if (!regionIndex.has(area.id)) regionIndex.set(area.id, regions.push(area) - 1)
      if (!siteIndex.has(key)) siteIndex.set(key, sites.push({ region: regionIndex.get(area.id), name, kind }) - 1)
    }
    const stamp = `${t}:${asset ?? 0}:${key}`
    const prior = rows.get(stamp)
    if (!prior || prior.owner !== row.owner || (!asset && !prior.taken)) rows.set(stamp, row)
  }
  if (!sites.length) return
  const map = [], storage = [], holds = new Map(), operating = new Map()
  // As in replay-storage.py: a working asset is reported once per base hold,
  // never from a construction attempt, a tier upgrade or a same-second echo.
  const final = new Set(rows.values())
  for (const row of ordered) {
    const { t, key, asset, owner, lostBy, taken } = row
    const index = siteIndex.get(key)
    if (index == null || !final.has(row)) continue
    const hold = holds.get(index)
    if (asset) {
      if (!operating.has(index)) operating.set(index, new Map())
      operating.get(index).set(asset, owner)
      if (owner && owner === hold?.owner && hold.at && !hold.seen.has(asset)) {
        storage.push([t, index, asset, owner, hold.at])
        hold.seen.add(asset)
      }
      continue
    }
    // A neutral observation alone cannot distinguish a destroyed victory town from an ordinary loss.
    if (row.scorched) sites[index].scorchedAt ??= t
    if (lostBy) (sites[index].lostBy ??= {})[t] = lostBy
    map.push([t, index, owner])
    if (!owner) holds.delete(index)
    else if (owner !== hold?.owner) {
      const seen = new Set()
      for (const [code, side] of operating.get(index) ?? []) if (side === owner) seen.add(code)
      holds.set(index, { owner, at:taken ? t : null, seen })
    }
  }
  return { regions, sites, map, storage }
}
