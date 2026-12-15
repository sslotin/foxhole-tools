// Fold typography, not numbers. Preserve decimal points and keep units and
// dimensions attached, so a search for 8 mm can't pick 68mm.
function normalize(text = '') {
  return text.normalize('NFKD').toLowerCase().replace(/[\p{M}'‘’]/gu, '')
    .replace(/(\d)[.,](?=\d)|[.,]/g, (_, digit) => digit ? `${digit}.` : ' ')
    .replaceAll('×', 'x').replace(/(\p{L})(?=\d)/gu, '$1 ')
    .replace(/[^\p{L}\d.]+/gu, ' ').trim()
    .replace(/(\d) mm\b/g, '$1mm').replace(/(\d) ?x ?(?=\d)/g, '$1x')
}

// Model identifiers may omit separators, but don't join distinct numbers.
const compact = text => text.replace(/(\D) | (?!\d)/g, '$1')
const hasPrefixes = (words, terms) => terms.length <= words.length && terms.every(term =>
  words.some(word => word === term || ((terms.length === 1 || term.length > 1) && word.startsWith(term))))

function rank(entry, text, joined, terms) {
  const { name, code, words, tags } = entry
  if (name === text || code === joined) return 0
  const allWords = terms.length > 1 && terms.every(term => words.includes(term))
  if (entry.joined === joined || name === `${text}mm` || (allWords && terms.length === words.length)) return 1
  if (entry.category === text || entry.type === text) return 2
  if (entry.pair === joined || name.startsWith(`${text} `)) return 3
  if (` ${name} `.includes(` ${text} `) || words.includes(joined) || entry.suffix === joined) return 4
  if (allWords || entry.chassis === text) return 5
  if (name.startsWith(text) || entry.joined.startsWith(joined)) return 6
  if (name.includes(` ${text}`)) return 7
  if (terms.length > 1 && hasPrefixes(words, terms)) return 8
  if (code.startsWith(joined) || tags.includes(joined) || hasPrefixes(tags, terms) || entry.category.startsWith(text)) return 9
  if (terms.length > 1 && terms.every(term => words.includes(term) || tags.includes(term))) return 10
  // Avoid incidental matches inside unrelated words for short terms and numbers.
  if (joined.length < 3) return
  if (!/\d/.test(text) && (name.includes(text) || code.includes(text))) return 11
  if (entry.description.includes(` ${text}`)) return 12
}

// Index only the current site's selectable rows. Legacy rows may have a queue
// label and ID distinct from the output item's name and code.
export function createCatalogSearch(rows, categories) {
  const byCode = new Map()
  for (const { label, entries } of categories) {
    for (const entry of entries) byCode.set(entry.codeName, { label, entry })
  }
  const codes = new Set(rows.map(row => row.codeName))
  const index = rows.map(row => {
    const { entry = row, label = '' } = byCode.get(row.codeName) ?? {}
    const display = row.label ?? row.displayName
    const name = normalize(display), type = normalize(entry.pageType), chassis = normalize(entry.chassisName)
    const id = row.id ?? row.codeName
    // Only strip a faction suffix when both selectable IDs exist. For
    // “truck”, TruckC/W should come before the Flame Truck or a flatbed.
    const stem = row.codeName.replace(/[CW]$/, '')
    const pair = stem !== row.codeName && codes.has(`${stem}C`) && codes.has(`${stem}W`) ? compact(normalize(stem)) : ''
    // Preserve short terms at real code boundaries instead of arbitrary infixes.
    const parts = id.replace(/([a-z\d])(?=[A-Z])/g, '$1 ').toLowerCase().split(/[ :]/).filter(s => s.length > 1)
    for (const token of display.match(/\S+[-./]\S+/g) ?? []) parts.push(compact(normalize(token)))
    return {
      row, display, name, pair, joined: compact(name), words: name.split(' '),
      code: compact(normalize(id)), suffix: name.match(/\d(mm|x\d+)\b/)?.[1],
      category: normalize(label), chassis, type, tags: `${chassis} ${type}`.split(' ').concat(parts),
      description: ` ${normalize(row.description ?? '')}`,
    }
  })
  return query => {
    if (!query.trim()) return rows
    const text = normalize(query).replace(/\bb ?mats\b/g, 'basic materials').replace(/\bc ?mats\b/g, 'construction materials')
    if (!text) return []
    const joined = compact(text), terms = [...new Set(text.split(' '))]
    const matches = []
    for (const entry of index) {
      const score = rank(entry, text, joined, terms)
      if (score === undefined) continue
      // For a multi-word search prefer the less qualified name (e.g. not a
      // damaged part). Browsing a complete category stays alphabetical.
      const size = terms.length > 1 && entry.category !== text && entry.type !== text ? entry.words.length : 0
      matches.push({ entry, score, size })
    }
    matches.sort((a, b) => a.score - b.score || a.size - b.size || a.entry.display.localeCompare(b.entry.display))
    return matches.map(match => match.entry.row)
  }
}
