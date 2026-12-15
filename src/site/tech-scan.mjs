import { metadata } from '../game-data.mjs'

export const TECH_HISTORY_KEY = 'foxhole.tech-pastes.v1'
export const maxImageBytes = 4 * 1024 * 1024
const normalized = text => ' ' + text.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' '
const known = Object.values(metadata).filter(item => item.techId && item.displayName && item.displayName.length >= 7)
  .map(item => [normalized(item.displayName), item.displayName])

export function recognizeLabels(text) {
  const words = normalized(text)
  const labels = [...new Set(known.filter(([needle]) => words.includes(needle)).map(([, name]) => name))]
  return labels.length >= 2 ? labels.sort() : []
}

export function rememberTechScan(storage, scan) {
  try {
    const prior = JSON.parse(storage.getItem(TECH_HISTORY_KEY) || '[]')
    const next = [scan, ...(Array.isArray(prior) ? prior.slice(0, 1) : [])]
    while (next.length && JSON.stringify(next).length > 2_500_000) next.pop()
    if (!next.length) return 'recognized, but the original image is too large to save to browser history.'
    storage.setItem(TECH_HISTORY_KEY, JSON.stringify(next))
    return ''
  } catch { return 'recognized, but browser history is unavailable.' }
}

export function asDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}
