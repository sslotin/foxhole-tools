// Pure power-display formatting shared by the Facility Cost Calculator and the
// metadata Production / Used-in panels (both render <PowerChip>, which uses
// this). Kept framework-free so it is trivially unit-testable.
import { modeledOrders } from '../facility-calc/recipes.mjs'

// Up to one decimal place; hide a trailing ".0" (e.g. 4 -> "4", 0.8 -> "0.8",
// -0.8 -> "-0.8", 2.5 -> "2.5"). No thousands separators — matches FacItem's
// plain resource quantities. Rounds to 1 dp first to avoid float dust.
export function fmtMW (mw) {
  const v = Math.round(mw * 10) / 10
  return Number.isInteger(v) ? String(v) : v.toFixed(1)
}

// Pick the unit before rounding; even a tiny prorated run has nonzero workload.
export function fmtDuration (s) {
  if (!s || s <= 0) return ''
  if (s < 0.01) return '<0.01s'
  const [value, unit] = s >= 3600 ? [s / 3600, 'h'] : s >= 60 ? [s / 60, 'm'] : [s, 's']
  return Math.round(value * 100) / 100 + unit
}

// "<mag>MW × <duration>" — mag is the facility's raw power (powerDelta, in kW)
// divided by 1000 -> MW, shown as a magnitude (NO +/- sign; the direction is
// conveyed by color in <PowerChip>: red = consumed/in, green = produced/out).
// A " (/5)" suffix marks multi-order facilities: those that are NOT power
// producers and NOT vehicle/structure assembly pads (which run a single
// order).
export function formatPower (recipe) {
  const mag = fmtMW(Math.abs(recipe.powerDelta) / 1000)
  const show5 = modeledOrders(recipe) === 5
  const cycle = fmtDuration(recipe.duration)
  return cycle ? `${mag}MW × ${cycle}${show5 ? ' (/5)' : ''}` : `${mag}MW · timing unavailable`
}

export function recipeTimingHelp (recipe) {
  const cycle = fmtDuration(recipe.duration)
  const mw = fmtMW(Math.abs(recipe.powerDelta) / 1000)
  if (!cycle) return 'no base cycle duration is available'
  if (!recipe.powerDelta) return `base cycle takes ${cycle}`
  return `one cycle ${recipe.powerDelta > 0 ? 'generates' : 'consumes'} ${mw}MW for ${cycle}${modeledOrders(recipe) === 5 ? ' (workload model assumes 5 simultaneous orders)' : ''}`
}

export function facilityTimingHelp (f) {
  if (f.timingIncomplete) return f.timeActive
    ? 'only known workload is shown; at least one active recipe has no verified duration'
    : 'no verified duration for the active recipes'
  if (!f.timeActive) return ''
  if (f.secondsByKw.size === 1 && f.secondsByKw.has(0)) return `${fmtDuration(f.timeActive)} modeled workload`
  const terms = []
  let mwh = 0
  for (const [kw, seconds] of f.secondsByKw) {
    mwh += Math.abs(kw) * seconds / 3_600_000
    const fullQueues = modeledOrders({ facilityKey: f.facilityKey, powerDelta: kw }) === 5
    terms.push(`${fmtMW(Math.abs(kw) / 1000)}MW for ${fmtDuration(seconds)}${fullQueues ? ' at 5/5 orders' : ''}`)
  }
  const amount = Number(mwh.toPrecision(4))
  return `this building needs to ${f.productionKw ? 'generate' : 'consume'} ${amount}MWh of energy to complete the batch (${terms.join(' + ')})`
}