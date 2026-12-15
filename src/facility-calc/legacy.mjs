import { factoryOperations, metadata, mpfPacks, recipes } from '../game-data.mjs'
import { markRaw } from 'vue'
import { crateItems, facilityProduced, isLiquid } from './recipes.mjs'

export const legacyModes = {
  factory: 'Factory',
  mpf: 'Mass Production Factory',
  yard: 'Construction Yard (containers & shippables)',
  refinery: 'Refinery',
  garage: 'Garage',
}
const crateRecipes = recipes.factory.crateRecipes
const mpf = factoryOperations.MassProduction
const positive = value => Number.isFinite(value) && value > 0
const positiveInteger = value => Number.isSafeInteger(value) && value > 0
const sorted = rows => rows.sort((a, b) => a.label.localeCompare(b.label))
const result = (codeName, entry, rest) => ({ id: codeName, codeName, label: entry.displayName, faction: entry.warden, techId: entry.techId, ...rest })
const materials = (inputs, factor) => inputs.map(({ codeName, quantity }) => ({ codeName, quantity: quantity * factor }))
export function vehicleBuildInputs(entry) {
  const cycles = entry.vehicleData?.resourcesPerBuildCycle
  return entry.buildCost?.length && positiveInteger(cycles) ? materials(entry.buildCost, cycles) : null
}
function mpfCosts(perCrate, crates) {
  const { massProductionDiscountPerItem: step, massProductionMaxDiscount: cap } = mpf
  const inputs = materials(perCrate, crates)
  const validRate = value => Number.isFinite(value) && value >= 0 && value <= 1
  if (!validRate(step) || !validRate(cap)) return { inputs, discounted: null }

  // U68 26986104, 0x140c9fa20–0x140c9faae: subtract each crate's discount
  // in float32 and truncate the running material total, not the final sum.
  const f = Math.fround
  const discounted = perCrate.map(({ codeName, quantity }) => {
    let total = quantity * crates
    for (let i = 1; i <= crates; i++) {
      const rate = Math.min(f(i * f(step)), f(cap))
      total = Math.trunc(f(total - f(quantity * rate)))
    }
    return { codeName, quantity: total }
  })
  return { inputs, discounted }
}

const nominalMpfTiming = 'Nominal work, not the queue completion time'
const unknownMpfTiming = 'Nominal work and queue completion time are not verified'

const options = Object.fromEntries(Object.keys(legacyModes).map(k => [k, []]))
for (const [codeName, entry] of Object.entries(metadata)) {
  const crate = crateRecipes[codeName]
  const { factoryQueueType, massProductionQueueType } = entry.productionCategories ?? {}
  const perCrate = crate?.outputs.find(o => o.codeName === codeName)?.quantity
  if (perCrate > 0) {
    if (factoryQueueType) options.factory.push(result(codeName, entry, {
      inputs: crate.inputs, crates: 1, output: perCrate, seconds: positive(crate.duration) ? crate.duration : null,
      timing: positive(crate.duration) ? 'Base production time, before population or queue effects' : 'Base production time is not listed',
      researchLevel: crate.researchLevel,
    }))
    if (massProductionQueueType && mpf?.isMassProductionSupported && positiveInteger(mpf.maxOrderSize)) {
      const crates = mpf.maxOrderSize
      const seconds = positive(crate.duration) && positive(mpf.productionTimeMultiplier)
        ? crate.duration * mpf.productionTimeMultiplier * crates : null
      options.mpf.push(result(codeName, entry, {
        ...mpfCosts(crate.inputs, crates), crates, output: crates * perCrate, researchLevel: crate.researchLevel,
        seconds, timing: seconds == null ? unknownMpfTiming : nominalMpfTiming,
      }))
    }
  }
  const pack = mpfPacks[codeName]
  if (pack && mpf?.isMassProductionSupported) {
    // Plan five shippable packs per order. The authored delivery bonus does not increase pack cost or work.
    const crates = 5
    const seconds = positive(pack.baseWorkSeconds) ? crates * pack.baseWorkSeconds : null
    options.mpf.push(result(codeName, entry, {
      ...mpfCosts(pack.baseInputs, crates), kind: 'shippable', crates,
      output: crates * (pack.basePackSize + (entry.vehiclesPerCrateBonus ?? 0)),
      seconds, timing: seconds == null ? unknownMpfTiming : nominalMpfTiming,
    }))
  }
  if (entry.itemType === 'structure' && entry.buildLocationType === 'ConstructionYard' && entry.buildCost?.length && !entry.upgradeFromCodeName) {
    options.yard.push(result(codeName, entry, { inputs: entry.buildCost, output: 1, timing: 'Manual build; duration not modeled' }))
  }
  if (entry.itemType === 'vehicle' && entry.vehicleBuildType === 'VehicleFactory' && entry.buildCost?.length &&
      !entry.upgradeFromCodeName && !facilityProduced.has(codeName) && !codeName.startsWith('Relic')) {
    options.garage.push(result(codeName, entry, {
      inputs: vehicleBuildInputs(entry),
      output: 1, timing: 'Manual build; duration not modeled',
    }))
  }
}
for (const queue of metadata.Refinery?.refineryQueues ?? []) {
  const { sourceCodeName, outputCodeName } = queue
  const from = metadata[sourceCodeName], to = metadata[outputCodeName]
  if (!from || !to) continue
  options.refinery.push({
    id: `${sourceCodeName}:${outputCodeName}`, codeName: outputCodeName,
    label: `${from.displayName} → ${to.displayName}`, queue,
    timing: 'Refining time is not verified; the speed modifier is not a duration',
  })
}
const index = Object.fromEntries(Object.entries(options).map(([mode, rows]) =>
  [mode, new Map(sorted(rows).map(row => [row.id, row]))]))
export const legacyOptions = mode => Object.hasOwn(options, mode) ? options[mode] : []
export const legacyOption = (mode, id) => Object.hasOwn(index, mode) ? index[mode].get(id) : undefined

export function refineryYield(queue, input) {
  return positive(queue?.yieldModifier) && positiveInteger(input) ? input * queue.yieldModifier : null
}

// Adapt complete orders to the planner's existing output units. A product
// already used by a facility must keep its crate, item or litre channel.
const stations = { factory: 'Factory', yard: 'ConstructionYard', garage: 'Garage', mpf: 'MassProduction', refinery: 'Refinery' }
const byProduct = new Map()
for (const [site, facilityKey] of Object.entries(stations)) {
  for (const row of options[site]) {
    const { codeName, queue } = row
    const inputs = queue ? [{ codeName: queue.sourceCodeName, quantity: 1 }] : row.discounted ?? row.inputs
    const quantity = queue ? refineryYield(queue, 1) * (isLiquid(codeName) ? metadata[codeName].volumeLiters : 1)
      : crateItems.has(codeName) ? row.crates : row.output
    if (!inputs?.length || !positive(quantity)) continue
    if (!byProduct.has(codeName)) byProduct.set(codeName, [])
    byProduct.get(codeName).push(markRaw({
      facilityKey, facility: site === 'yard' ? 'Construction Yard' : legacyModes[site], mod: null,
      primaryOutput: codeName, inputs, outputs: [{ codeName, quantity }],
      duration: row.seconds ?? 0, powerDelta: 0, order: row,
    }))
  }
}
export const stationRecipes = code => byProduct.get(code) ?? []
