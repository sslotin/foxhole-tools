// Per-building power aggregation for the Facilities panel + Peak power.
// Pure: input is a resolved plan, output is a list of facility rows. Kept
// separate from the Vue component so the "producers last" + "producers don't
// count toward peak" invariants are unit-testable (see power.test.mjs).
import { effectivePower } from './recipes.mjs'

// Per (facility, modification) power + active time, for the Facilities list.
// A building used for its base recipes and for one or more modifications is
// shown as SEPARATE rows — one per modification it actually uses (plus a base
// row when base recipes are active) — NOT merged into a single row. Each row is
// labelled by the modification name (or the base facility name when it's the
// un-modded building).
//
// consumptionKw = max power drawn (kW) across that row's active recipes (red,
// counted in Peak power). productionKw = max power produced (kW) across its
// recipes (green, NOT counted in Peak power). A facility runs one recipe at a
// time, so its instantaneous draw is bounded by its peak recipe. timeActive =
// sum of run times of the row's recipes (continuous production). Power-neutral
// buildings (pads, mines) have both 0 and show just their time.
//
// Power-producing buildings (productionKw > 0) are sorted LAST — they supply
// power, they don't compete for it, so they sit below the consumers they feed.
export function powerByFacility (plan) {
  const map = new Map()
  for (const p of plan.processes) {
    const mod = p.recipe.mod || null
    const key = `${p.recipe.facilityKey}|${mod || ''}`
    let e = map.get(key)
    if (!e) {
      e = {
        facilityKey: p.recipe.facilityKey,
        facility: p.recipe.facility,
        mod, // null for the base (un-modded) row
        label: mod ? (p.recipe.modName || mod) : p.recipe.facility,
        consumptionKw: 0,
        productionKw: 0,
        timeActive: 0,
        timingIncomplete: false,
        secondsByKw: new Map(), // Mixed recipes need their own MW × time terms, not peak × total time.
      }
      map.set(key, e)
    }
    const eff = effectivePower(p.recipe)
    const reqKw = Math.max(0, -eff)
    const prodKw = Math.max(0, eff)
    if (reqKw > e.consumptionKw) e.consumptionKw = reqKw
    if (prodKw > e.productionKw) e.productionKw = prodKw
    if (Number.isFinite(p.time) && p.time > 0) {
      e.timeActive += p.time
      e.secondsByKw.set(eff, (e.secondsByKw.get(eff) || 0) + p.time)
    } else {
      e.timingIncomplete = true
    }
  }
  const arr = [...map.values()]
  arr.sort((a, b) => {
    // Power producers sink to the bottom of the list.
    const pa = a.productionKw > 0 ? 1 : 0
    const pb = b.productionKw > 0 ? 1 : 0
    if (pa !== pb) return pa - pb
    return (b.consumptionKw + b.productionKw) - (a.consumptionKw + a.productionKw)
      || a.label.localeCompare(b.label)
  })
  return arr
}

// Each distinct upgrade needs its own single-slot building. For peak draw,
// the shared base job can run on the least-loaded one; production never offsets demand.
export function peakPowerMW (facilities) {
  let sum = 0
  for (const rows of Map.groupBy(facilities, f => f.facilityKey).values()) {
    const base = rows.find(f => !f.mod)?.consumptionKw ?? 0
    const mods = rows.filter(f => f.mod).map(f => f.consumptionKw)
    if (!mods.length) sum += base
    else sum += mods.reduce((total, kw) => total + kw, 0) + Math.max(0, base - Math.min(...mods))
  }
  return sum / 1000
}