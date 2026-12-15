// Exact CodeName joins from the U68 MediaWiki snapshot (2026-12-08);
// synthetic families are included only when every tier joins the same title.
import titles from './catalog-wiki-titles.json' with { type: 'json' }

export function catalogWikiUrl(codeName) {
  if (!Object.hasOwn(titles, codeName)) return undefined
  return `https://foxhole.wiki.gg/wiki/${encodeURIComponent(titles[codeName].replaceAll(' ', '_'))}`
}
