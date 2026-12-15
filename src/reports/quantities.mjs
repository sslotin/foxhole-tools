// A source can hold more than the planner can represent. Keep direct edits,
// shortcuts, restored drafts and shared plans within the same per-line limit.
export const MAX_CRATES = 9999
export const DEFAULT_AUTOFILL = 310
export const clampCrates = count => Math.max(0, Math.min(MAX_CRATES, count))

// Blank means no planned crates, but an automatic target. Explicit zero is
// distinct from auto, and a rejected edit must not leave the DOM out of sync.
export function readCrateInput(input, previous, blank = 0) {
  const value = input.valueAsNumber
  const count = input.value === '' && !input.validity.badInput ? blank
    : Number.isSafeInteger(value) ? clampCrates(value) : previous
  if (value !== count) input.value = count ?? ''
  return count
}

export function planQuantities({ shoppingList, autofillCount }, codes) {
  const list = {}
  for (const code of codes) {
    const count = shoppingList?.[code]
    if (Number.isSafeInteger(count) && count > 0) list[code] = clampCrates(count)
  }
  return {
    shoppingList: list,
    autofillCount: Number.isSafeInteger(autofillCount) && autofillCount >= 0 ? clampCrates(autofillCount) : DEFAULT_AUTOFILL,
  }
}
