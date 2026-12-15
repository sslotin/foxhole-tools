import { reactive, watch } from 'vue'
import { defaultProduction, toggleRecipe } from './activation.mjs'
import { hydrateCalculatorState, isCalculatorTarget, MAX_TARGET_QTY, serializeState } from './state.mjs'
export { sanitizeCalculatorState } from './state.mjs'

export const calculatorKey = Symbol('calculator state')
export function loadCalculatorPreview(payload) {
  const state = reactive(hydrateCalculatorState(payload))
  watch(() => state.desired.length, length => {
    if (length) return
    state.active = false
    state.selectedRecipes = {}
    state.imported = []
    state.skipAutoImport = []
    state.energyImported = true
  }, { flush: 'sync' })
  return state
}

export const calc = loadCalculatorPreview()
export const serializeCalculatorState = (state = calc) => serializeState(state)

export function addDesired (codeName, qty, state = calc) {
  if (!isCalculatorTarget(codeName)) return
  // Start at a full factory/MPF order; subsequent edits are desired output.
  if (qty === undefined) {
    const recipe = defaultProduction(codeName)
    qty = recipe?.order?.crates ? recipe.outputs[0].quantity : 1
  }
  if (!Number.isSafeInteger(qty) || qty < 1) return
  if (!state.desired.some(d => d.codeName === codeName) && state.desired.length >= 250) return
  const existing = state.desired.find(d => d.codeName === codeName)
  if (existing) existing.qty = Math.min(MAX_TARGET_QTY, existing.qty + qty)
  else state.desired.push({ codeName, qty: Math.min(MAX_TARGET_QTY, qty) })
  state.active = true
}

export function toggleImported (codeName, state = calc) {
  const idx = state.imported.indexOf(codeName)
  if (idx >= 0) state.imported.splice(idx, 1)
  else state.imported.push(codeName)
}

export function toggleSkipAutoImport (codeName, state = calc) {
  const idx = state.skipAutoImport.indexOf(codeName)
  if (idx >= 0) state.skipAutoImport.splice(idx, 1)
  else state.skipAutoImport.push(codeName)
}

// Assign/unassign a facility recipe for an item. For the Energy pseudo-resource,
// assigning a power recipe switches it to PRODUCE mode (an imported pseudo-
// resource can't also run a power plant); unassigning leaves the import flag as-
// is so the resolver falls back to import / default-recipe produce.
export function chooseRecipe (item, recipe, state = calc) {
  const next = toggleRecipe(state.selectedRecipes, item, recipe)
  if (item === 'Energy' && next.Energy) state.energyImported = false
  state.selectedRecipes = next
}

// Toggle Energy between import and produce. Any manually-selected power recipe
// is cleared so the toggle is always authoritative and no stale selection can
// linger while imported (which would make a later re-click unassign instead of
// assign). The resolver additionally treats import mode as authoritative, so a
// selection present alongside imported=true is ignored until cleared here.
export function toggleEnergy (state = calc) {
  state.energyImported = !state.energyImported
  if (state.selectedRecipes.Energy) {
    const next = { ...state.selectedRecipes }
    delete next.Energy
    state.selectedRecipes = next
  }
}
