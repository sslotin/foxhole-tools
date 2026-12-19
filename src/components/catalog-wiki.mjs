// Exact CodeName joins from U68 MediaWiki records, including world structures;
// synthetic families are included only when every tier joins the same title.
import titles from './catalog-wiki-titles.json' with { type: 'json' }

export function catalogWikiUrl(codeName) {
  if (!Object.hasOwn(titles, codeName)) return undefined
  return `https://foxhole.wiki.gg/wiki/${encodeURIComponent(titles[codeName].replaceAll(' ', '_'))}`
}
