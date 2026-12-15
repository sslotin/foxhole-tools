// Build cost of facility buildings (base + modifications) required by a resolved
// plan.
//
// The base comes from the structure table; the modification price is on its
// upgrade-slot blueprint (not its conversion recipe or its repair price).
import { recipes } from '../game-data.mjs'
import { displayName } from './recipes.mjs'

// Build cost of a single (facilityKey, mod) pair, or null if unknown.
export function modBuildCost (facilityKey, mod) {
  return recipes.facilities[facilityKey]?.modifications?.[mod]?.buildCostsByTier?.T1 ?? null
}

// Base build cost of a facility (before any upgrades), or null if unknown.
export function baseBuildCost (facilityKey) {
  const cost = recipes.facilities[facilityKey]?.buildCost
  return cost && Object.keys(cost).length ? cost : null
}

// Aggregate build cost over every modification a plan actually uses.
// A modification is "required" when an active recipe carries that mod; base
// recipes (mod === null) need no upgrade. Multiple recipe rows that share a
// (facilityKey, mod) are counted once (you install one upgrade per facility).
// Returns a Map<resourceCodeName, totalQuantity>, aggregated across mods.
export function requiredModificationCosts (plan) {
  const totals = new Map()
  const seen = new Set()
  for (const p of plan.processes) {
    const fk = p.recipe.facilityKey
    const mod = p.recipe.mod
    if (!mod) continue
    const key = fk + '|' + mod
    if (seen.has(key)) continue
    seen.add(key)
    const cost = modBuildCost(fk, mod)
    if (!cost) continue
    for (const [code, qty] of Object.entries(cost)) {
      totals.set(code, (totals.get(code) || 0) + qty)
    }
  }
  return totals
}

// All U68 multi-mod production buildings have a single UpgradeSlotComponent.
// Distinct modifications need separate bases; base jobs can share one of them.
export function buildingCosts (plan) {
  const totals = requiredModificationCosts(plan)
  for (const [key, processes] of Map.groupBy(plan.processes, p => p.recipe.facilityKey)) {
    const mods = new Set(processes.map(p => p.recipe.mod).filter(Boolean))
    const buildings = Math.max(1, mods.size)
    for (const [code, qty] of Object.entries(baseBuildCost(key) ?? {})) {
      totals.set(code, (totals.get(code) || 0) + buildings * qty)
    }
  }
  return totals
}

// Stable display order: by resource display name.
export function sortedModCostEntries (totals) {
  return [...totals.entries()].sort((a, b) =>
    displayName(a[0]).localeCompare(displayName(b[0])))
}

// Stable display order for the combined (base + mods) building costs.
export function sortedBuildingCostEntries (totals) {
  return sortedModCostEntries(totals)
}