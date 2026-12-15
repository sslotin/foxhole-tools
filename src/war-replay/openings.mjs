import { normalizePlace, validPoint } from '../war-map/model.mjs'

const owners = ['WARDENS', 'COLONIALS', 'NONE']
export const siteIdentity = s => JSON.stringify([s.region, s.kind, normalizePlace(s.name.trim())])

export function readOpening(raw, war, regions) {
  if (raw?.schemaVersion !== 1 || raw.warId !== war.id || !['configured', 'observed'].includes(raw.kind)
      || !(raw.kind === 'configured' && raw.at === null || Number.isSafeInteger(raw.at) && raw.at > 0 && raw.at <= war.endAt)
      || !Array.isArray(raw.sites)) throw new Error('Invalid opening layout')
  const known = new Set(regions.map(r => r.id))
  const sites = raw.sites.filter(s => known.has(s?.region) && ['town', 'relic'].includes(s.kind)
    && typeof s.name === 'string' && s.name.trim() && validPoint(s) && (owners.includes(s.owner) || s.owner === null))
  const counts = new Map()
  for (const site of sites) counts.set(siteIdentity(site), (counts.get(siteIdentity(site)) ?? 0) + 1)
  const clean = sites.filter(s => counts.get(siteIdentity(s)) === 1).map((s, i) => ({
    id: `opening-${i}`, region: s.region, kind: s.kind, name: s.name, owner: s.owner,
    coordinates: { x: s.x, y: s.y },
  }))
  const sources = Array.isArray(raw.sources) ? raw.sources.filter(s => typeof s?.label === 'string' && /^https:\/\//.test(s.url)) : []
  const basis = ['area', 'image'].includes(raw.basis) ? raw.basis : 'sites'
  const note = typeof raw.note === 'string' ? raw.note.slice(0, 1000) : ''
  if (basis === 'image') {
    if (raw.kind !== 'configured' || raw.at !== null || !safeImage(raw.image)) throw new Error('Invalid opening image')
    return { kind: raw.kind, basis, at: null, sites: [], sources, note, image: raw.image }
  }
  return { kind: raw.kind, basis, at: basis === 'area' ? null : raw.at, sites: clean, sources, note }
}

function safeImage(raw) {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return false
    if (url.hostname === 'web.archive.org') {
      return !url.search && !url.hash && /^\/web\/\d{14}id_\/https:\/\/(?:media\.discordapp\.net\/attachments\/\d+\/\d+\/[\w.-]+|i\.redd\.it\/[a-z0-9]+)\.(?:png|jpe?g|webp)$/i.test(url.pathname)
    }
    return /^(?:foxhole\.wiki\.gg|static\.wikitide\.net|cdn\.wiki\.gg|images\.squarespace-cdn\.com|static\.wixstatic\.com|i\.redd\.it)$/.test(url.hostname)
      && /\.(?:png|jpe?g|webp)$/i.test(url.pathname)
  } catch { return false }
}

// A configured layout without a verified effective time gets a standalone view.
// A dated baseline enters playback only once reached. Later events can clear it.
export function replaySites(sites, opening) {
  if (!opening) return sites
  const matches = new Map(opening.sites.map(s => [siteIdentity(s), s]))
  const counts = new Map()
  for (const site of sites) counts.set(siteIdentity(site), (counts.get(siteIdentity(site)) ?? 0) + 1)
  const joined = sites.map(site => {
    const id = siteIdentity(site), seed = matches.get(id)
    if (!seed) return site
    matches.delete(id)
    if (counts.get(id) !== 1) return site
    return { ...site, coordinates: site.coordinates ?? seed.coordinates,
      observations: baseline(seed, opening.at, site.observations) }
  })
  if (opening.at != null) for (const site of matches.values()) joined.push({ ...site, observations: baseline(site, opening.at) })
  return joined
}

function baseline(site, at, events = []) {
  if (at == null || site.owner === null) return events
  const later = events.filter(row => row[0] >= at)
  // Preserve earlier observations. A same-second event comes after the baseline.
  return [...events.slice(0, events.length - later.length), [at, site.owner, 'opening'], ...later]
}

export function openingSites(opening) {
  return opening?.sites.map(site => ({ ...site, observations: [[opening.at ?? 0, site.owner, 'opening']] })) ?? []
}
