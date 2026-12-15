// Current Able markup only; see replay-generate.py map_rows for the archive
// dialects. Resolve labels through this page's live links and native region IDs.
const link = /<a class="mapLink" href="\.\/\?map=(\w{1,64})&days=999">([^<]{1,128})<\/a>/g
const event = /<li data-iconType='(45|56|57|58)' class='[^']{0,80}' title='\[(\d{1,15})\]'><span class='(WARDENS|COLONIALS)'><img src='images\/MapIcons\/cache\/MapIcon(\w{1,48})\.png' *\/>([^<]{1,320})<\/span><span class='\3'>\s*Game Day (\d{1,5}),\s*<span style='font-weight:normal;' class='time'>(\d{1,12})<\/span>\s*<\/span><\/li>/g
const bases = {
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
    const action = /^(.+?) - (.+) was (Taken|Lost|Nuked|Upgraded to T[23]) by (Wardens|Colonials)$/.exec(clean(text))
    if (!action) continue
    const [, label, place, verb, actor] = action
    const area = labels.get(label.toLowerCase())
    const [kind, suffix, base] = bases[code]
    if (verb.startsWith('Upgraded') && !suffix.endsWith(verb.slice(-2))) continue
    const owner = verb === 'Taken' || verb.startsWith('Upgraded') ? team : null
    const lostBy = verb === 'Lost' ? team : null
    if (!area || team !== actor.toUpperCase() || icon !== base + (owner ? actor.slice(0, -1) : '') ||
        !place.endsWith(' ' + suffix)) continue
    const name = place.slice(0, -suffix.length - 1)
    if (!name) continue
    const key = `${area.id}:${kind}:${name}`
    const prior = events.get(id)
    if (prior && (prior.key !== key || prior.t !== t || prior.owner !== owner || prior.lostBy !== lostBy)) return
    events.set(id, { id, t, key, area, name, kind, owner, lostBy })
  }
  if (!events.size) return

  const regions = [], sites = [], regionIndex = new Map(), siteIndex = new Map(), rows = new Map()
  // Feed IDs order simultaneous changes. Keep only the final observation per
  // site at that second, never interpolating an ownership or a timestamp.
  for (const { t, key, area, name, kind, owner, lostBy } of [...events.values()].sort((a, b) => a.t - b.t || a.id - b.id)) {
    if (!regionIndex.has(area.id)) regionIndex.set(area.id, regions.push(area) - 1)
    if (!siteIndex.has(key)) siteIndex.set(key, sites.push({ region: regionIndex.get(area.id), name, kind }) - 1)
    const index = siteIndex.get(key)
    rows.set(`${t}:${index}`, [t, index, owner, lostBy])
  }
  const map = []
  for (const [t, index, owner, lostBy] of rows.values()) {
    if (lostBy) (sites[index].lostBy ??= {})[t] = lostBy
    map.push([t, index, owner])
  }
  return { regions, sites, map }
}
