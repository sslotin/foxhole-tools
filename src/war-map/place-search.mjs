import { normalizePlace } from './model.mjs'

const compact = name => normalizePlace(name).replace(/[^\p{L}\p{N}]/gu, '')

// Rank across the whole footprint before limiting. A settlement label and its
// buildings are separate targets, even if they have the same normalized name.
export function searchPlaces(regions, term, observations) {
  const q = compact(term)
  if (!q) return []
  const matches = []
  for (const r of regions) {
    const add = (name, priority, target, point) => {
      if (!name) return
      const text = compact(name)
      const id = priority === 0 && compact(r.id)
      const exact = text === q || (id && (id === q || id.replace(/hex$/, '') === q))
      if (!exact && !text.includes(q)) return
      const prefix = text.startsWith(q) || (/^the /i.test(name) && text.slice(3).startsWith(q))
      const rank = (exact ? 0 : prefix ? 4 : 8) + priority
      matches.push({ region: r.id, name: priority ? `${name} · ${r.name}` : name, rank, point, ...target })
    }
    add(r.name, 0, { note: r.status === 'disabled' ? 'Disabled' : '' })
    if (r.status === 'disabled') continue
    if (observations) {
      for (const s of observations.get(r.id)?.sites ?? []) {
        add(s.name, 1, { site: s.id, note: s.coordinates ? '' : 'Region only' }, s.coordinates)
      }
    } else {
      for (const label of r.labels) add(label.name, 1, { label }, label)
      for (const s of r.sites) add(s.name, /^(?:Town Base T[123]|Relic Base)$/.test(s.type) ? 2 : 3, { site: s.i }, s)
    }
  }
  matches.sort((a, b) => a.rank - b.rank)
  const results = matches.slice(0, 12)
  for (const hit of results) {
    if (hit.point && matches.some(other => other !== hit && other.region === hit.region && other.name === hit.name)) {
      const { x, y } = hit.point
      hit.note = `x ${(100 * x).toFixed(1)}% · y ${(100 * y).toFixed(1)}%`
    }
  }
  return results
}
