import { MAX_CRATES } from '../reports/quantities.mjs'

// Fill the lowest projected target ratio, even above 100%, breaking ties by code name.
const before = (a, b) => a.ratio < b.ratio || (a.ratio === b.ratio && a.name < b.name)

function siftDown(heap, index) {
  const row = heap[index]
  while (2 * index + 1 < heap.length) {
    let child = 2 * index + 1
    if (child + 1 < heap.length && before(heap[child + 1], heap[child])) child++
    if (!before(heap[child], row)) break
    heap[index] = heap[child]
    index = child
  }
  heap[index] = row
}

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
  // Only the winner changes after each crate. Restore the minimum along one heap path.
  for (let i = Math.floor(candidates.length / 2) - 1; i >= 0; i--) siftDown(candidates, i)
  for (let i = 0; i < count && candidates.length; i++) {
    const best = candidates[0]
    if (++best.added === 1) planned.push(best)
    if (--best.remaining === 0) {
      const last = candidates.pop()
      if (!candidates.length) break
      candidates[0] = last
    } else {
      best.ratio = (best.onHand + best.added) / best.target
    }
    siftDown(candidates, 0)
  }
  return { count, plan: new Map(planned.map(({ name, added }) => [name, added])) }
}
