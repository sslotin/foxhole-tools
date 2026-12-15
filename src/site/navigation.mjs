import { isShareId, isShareMode, SHARE_PATHS } from '../../netlify/functions/_shared/share-id.mjs'

export const pagePath = page => page === 'map' ? '/' : isShareMode(page) ? SHARE_PATHS[page] : `/${page}`
const shareModesByPath = new Map(Object.entries(SHARE_PATHS).map(([mode, path]) => [path.slice(1), mode]))

export const navigation = [
  ['map', '/'], ['frontline', pagePath('frontline')], ['midline', pagePath('midline')],
  ['calculator', pagePath('calc')], ['data', '/data'], ['tips', '/tips'], ['about', '/about'],
]

export function pageAt(pathname) {
  const path = pathname.replace(/\/+$/, '') || '/'
  if (path === '/' || path === '/map') return { page: 'map', path: '/' }
  if (path === '/data' || /^\/data\/(?:category\/)?[^/]+$/.test(path)) return { page: 'data', path }
  if (path === '/calculator') return { page: 'calc', path: '/calc' }
  if (['/tips', '/about', '/tech', '/item-review', '/logo-review'].includes(path)) return { page: path.slice(1), path }
  const [, section, id, extra] = path.split('/')
  const mode = shareModesByPath.get(section) ?? section // Old report paths canonicalize through pagePath.
  if (extra === undefined && isShareMode(mode)) {
    if (id === undefined) return { page: mode, path: pagePath(mode) }
    if (isShareId(id)) return { page: 'share', path: `${pagePath(mode)}/${id}`, mode, id }
  }
  return { page: 'missing', path }
}

export function telemetryPath(page) {
  return isShareMode(page) || ['map', 'data', 'tips', 'about', 'tech'].includes(page) ? pagePath(page) : null
}

export function looksLikeScan(text) {
  // Leave ordinary clipboard text alone. The parser validates the full layout.
  const [header, first = ''] = text.trimStart().split(/\n\s*/, 2)
  return !header.startsWith('{') && header.includes(' - ') && header.includes(',') && first.includes(',')
}
