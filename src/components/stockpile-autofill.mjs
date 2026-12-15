import { MAX_CRATES } from '../reports/quantities.mjs'

export function planCrateAutofill(rows, requested, hasSources) {
  const candidates = []
  let sourceLimit = 0
  for (const { name, target, onHand, inSource } of rows) {
    if (!(target > 0) || (hasSources && !inSource)) continue
    sourceLimit += inSource
    candidates.push({ name, target, onHand, remaining: hasSources ? inSource : Infinity, ratio: onHand / target, added: 0 })
  }

  const count = Math.max(0, Math.min(Math.floor(requested) || 0, MAX_CRATES, hasSources ? sourceLimit : Infinity))
  const planned = []
  // Fill the lowest projected target ratio, even above 100%, breaking ties by code name.
  for (let i = 0; i < count && candidates.length; i++) {
    let bestIndex = 0
    for (let j = 1; j < candidates.length; j++) {
      const a = candidates[j], b = candidates[bestIndex]
      if (a.ratio < b.ratio || (a.ratio === b.ratio && a.name < b.name)) bestIndex = j
    }
    const best = candidates[bestIndex]
    if (++best.added === 1) planned.push(best)
    if (--best.remaining === 0) {
      const last = candidates.pop()
      if (bestIndex < candidates.length) candidates[bestIndex] = last
    } else {
      best.ratio = (best.onHand + best.added) / best.target
    }
  }
  return { count, plan: new Map(planned.map(({ name, added }) => [name, added])) }
}
