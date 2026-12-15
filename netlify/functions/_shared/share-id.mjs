// Bitcoin Base58: case-sensitive, without 0, O, I or l.
export const SHARE_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
export const SHARE_ID_LENGTH = 5 // 10,000 live IDs / 58^5 = 1.52e-5 per random guess
const invalid = new RegExp(`[^${SHARE_ALPHABET}]`)
// Keep persisted report modes separate from their public route names.
export const SHARE_PATHS = Object.freeze({ frontline: '/base', midline: '/stock', calc: '/calc' })

export const isShareId = id => typeof id === 'string' && id.length === SHARE_ID_LENGTH && !invalid.test(id)
export const isShareMode = mode => Object.hasOwn(SHARE_PATHS, mode)