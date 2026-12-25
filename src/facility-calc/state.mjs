import { metadata } from '../game-data.mjs'
import { unitsPerCrate } from '../components/crate-size.mjs'
import { crateItems } from './recipes.mjs'
import { recipeOptions } from './activation.mjs'
import { resolvePlan } from './resolver.mjs'

export const DEFAULT_IMPORTED = ['Metal', 'Coal', 'Sulfur', 'Components', 'Oil']
export const MAX_TARGET_QTY = 1_000_000
const MAX_ITEMS = 250
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const isCatalogCode = code => typeof code === 'string' && Object.hasOwn(metadata, code)
export const isCalculatorTarget = code => isCatalogCode(code) && recipeOptions(code).length > 0
export function targetCrateSize(code) {
  const size = metadata[code]?.itemType === 'item' && unitsPerCrate(code)
  return size > 1 ? size : null
}
const knownRecipeOutput = code => (code === 'Energy' || isCatalogCode(code)) && recipeOptions(code).length > 0
const validInteger = (value, limit) => Number.isSafeInteger(value) && value >= 1 && value <= limit
const codeList = (raw, allowed) => Array.isArray(raw) ? [...new Set(raw.slice(0, MAX_ITEMS).filter(allowed))] : []

// Keep refs tied to the producer + variant, not the global ordering of recipes.
function recipeId(code, recipe) {
  const peers = recipeOptions(code).filter(r => r.facilityKey === recipe.facilityKey && r.mod === recipe.mod)
  return `${recipe.facilityKey}:${recipe.mod ?? ''}:${peers.indexOf(recipe)}`
}
function recipeFromId(code, id) {
  if (!knownRecipeOutput(code) || typeof id !== 'string' || id.length > 128) return
  return recipeOptions(code).find(recipe => recipeId(code, recipe) === id)
}

export function sanitizeCalculatorState(raw) {
  if (!isRecord(raw) || raw.version !== 1) return null
  const desired = []
  const seen = new Set()
  if (Array.isArray(raw.desired)) {
    for (const target of raw.desired.slice(0, MAX_ITEMS)) {
      if (!isRecord(target) || !isCalculatorTarget(target.codeName) || !validInteger(target.qty, MAX_TARGET_QTY) || seen.has(target.codeName)) continue
      seen.add(target.codeName)
      const { codeName, qty, inCrates } = target
      const switchable = typeof inCrates === 'boolean' && targetCrateSize(codeName)
      desired.push(switchable ? { codeName, qty, inCrates } : { codeName, qty })
    }
  }
  const energyImported = !desired.length || raw.energyImported !== false
  const selectedRecipes = {}
  if (desired.length && isRecord(raw.selectedRecipes)) {
    for (const [code, id] of Object.entries(raw.selectedRecipes).slice(0, MAX_ITEMS)) {
      if (code === 'Energy' && energyImported) continue
      if (recipeFromId(code, id)) selectedRecipes[code] = id
    }
  }
  return {
    version: 1, desired, selectedRecipes,
    imported: desired.length ? codeList(raw.imported, isCatalogCode) : [],
    skipAutoImport: desired.length ? codeList(raw.skipAutoImport, code => DEFAULT_IMPORTED.includes(code)) : [],
    energyImported,
  }
}

export function resolveCalculator(state) {
  const imports = new Set(state.imported)
  for (const code of DEFAULT_IMPORTED) {
    if (!state.skipAutoImport?.includes(code)) imports.add(code)
  }
  // The field and shared plan keep the entered count. Convert only for recipes
  // whose unit differs from the toggle. Legacy plans already use recipe units.
  // Read each reactive field once, then give the planner plain targets.
  const targets = state.desired.map(({ codeName, qty, inCrates }) => {
    if (inCrates !== undefined && inCrates !== crateItems.has(codeName)) {
      const size = targetCrateSize(codeName)
      if (size) qty = inCrates ? qty * size : qty / size
    }
    return { codeName, qty }
  })
  return resolvePlan(targets, state.selectedRecipes, imports, { energyImported: state.energyImported })
}

export function serializeState(state) {
  // The editor remembers choices for removed products; a recipient should
  // only receive choices participating in the current production chain.
  const plan = resolveCalculator(state)
  const selectedRecipes = {}
  // A reachable recipe can affect ordering even if another job covers its
  // entire demand. Dropping that choice can change which jobs run on reopen.
  const used = new Set(Object.keys(plan.assigned))
  for (const item of used) {
    const recipe = state.selectedRecipes[item]
    if (recipe && recipe === plan.assigned[item]) selectedRecipes[item] = recipeId(item, recipe)
  }
  return sanitizeCalculatorState({
    version: 1, desired: state.desired, selectedRecipes,
    imported: state.imported?.filter(code => used.has(code)),
    skipAutoImport: state.skipAutoImport?.filter(code => used.has(code)),
    energyImported: !plan.assigned.Energy,
  })
}

export function hydrateCalculatorState(payload) {
  const state = sanitizeCalculatorState(payload) ?? sanitizeCalculatorState({ version: 1 })
  const { version, selectedRecipes, ...rest } = state
  return {
    ...rest, active: state.desired.length > 0,
    selectedRecipes: Object.fromEntries(Object.entries(selectedRecipes).map(([code, id]) => [code, recipeFromId(code, id)])),
  }
}
