import { recipesFor, recipesWithInput, modLabel, prettifyMod, canonicalRecipeCode } from '../facility-calc/recipes.mjs'
import { legacyModes, legacyOption, legacyOptions, vehicleBuildInputs } from '../facility-calc/legacy.mjs'
import { metadata, recipes as recipesData } from '../game-data.mjs'

const stations = { factory: 'Factory', mpf: 'MassProduction', yard: 'ConstructionYard', garage: 'MapIconVehicle' }
const world = { iconKey: 'Hammer', label: 'World' }
const garage = { iconKey: stations.garage, label: legacyModes.garage }
const yard = { iconKey: stations.yard, label: 'Construction Yard' }
const shipyard = { iconKey: 'Shipyard', label: 'Shipyard' }
const dryDock = { iconKey: 'FacilityVehicleFactory3', label: 'Dry Dock' }
const hangar = { iconKey: 'AircraftFactory', label: 'Aircraft Hangar' }

const craneTrack = { iconKey: 'CraneRailTrackSpline', label: metadata.CraneRailTrackSpline.displayName }
const vehicleSites = { BuildableAnywhere: world, VehicleFactory: garage, Shipyard: shipyard, LargeShip: dryDock, AircraftFactory: hangar, RailTrackCrane: craneTrack }
const structureSites = { Anywhere: world, Facility: world, ConstructionYard: yard }
const toIn = (edges = []) => edges.map(({ codeName, quantity, channel }) => ({
  codeName: canonicalRecipeCode(codeName), quantity, ...(channel ? { channel } : {}),
}))

function facilityRecipe(r, kind, facilityKey, label) {
  return { kind, iconKey: facilityKey, facilityKey, label, inputs: toIn(r.inputs),
    outputs: toIn(r.outputs).filter(o => o.codeName !== 'Energy'), powerDelta: r.powerDelta,
    duration: r.duration, timing: r.duration > 0 ? 'Base cycle time' : 'Timing unavailable' }
}

function legacyRecipe(mode, row) {
  const kind = mode === 'factory' ? 'factory' : mode === 'mpf' ? (row.kind === 'shippable' ? 'mpf-veh' : 'mpf-item') : 'build'
  return { kind, iconKey: stations[mode], label: mode === 'yard' ? yard.label : legacyModes[mode], crates: row.crates,
    inputs: toIn(row.discounted ?? row.inputs ?? []),
    outputs: [{ codeName: row.codeName, quantity: row.output, ...(row.crates ? { disp: `${row.crates}c` } : {}) }],
    baseInputs: row.discounted ? toIn(row.inputs) : undefined,
    duration: row.seconds, timing: row.timing }
}

export function productionRecipes(codeName, entry, { includeUses = true } = {}) {
  const produced = recipesFor(codeName)
  const rows = produced.map(r => facilityRecipe(r, 'facility-out', r.facilityKey, modLabel(r)))
  if (includeUses) {
    for (const r of recipesWithInput(codeName)) rows.push(facilityRecipe(r, 'facility-in', r.facilityKey, modLabel(r)))
  }
  const directAllowed = !produced.length || (entry.itemType === 'structure' && entry.buildLocationType === 'ConstructionYard')
  if (directAllowed && entry.buildCost?.length && (entry.itemType === 'vehicle' || !entry.upgradeFromCodeName)) {
    const vehicle = entry.itemType === 'vehicle'
    // A preplaced track can have a resource row but no rebuildable husk.
    const site = vehicle ? vehicleSites[entry.vehicleBuildType]
      : entry.worldStructure && entry.huskData ? { label: 'World structure' } : structureSites[entry.buildLocationType]
    const inputs = toIn(vehicle ? vehicleBuildInputs(entry) ?? [] : entry.buildCost)
    if (site) {
      rows.push({ kind: 'build', ...site, inputs, outputs: [{ codeName, quantity: 1 }], timing: 'Manual build; duration not modeled' })
      // The crane and CV also have legacy field assembly behavior.
      if (site === garage && (codeName === 'Crane' || codeName === 'Construction')) rows.push({ ...rows.at(-1), ...world })
    }
  }
  for (const mode of ['factory', 'mpf']) {
    const row = legacyOption(mode, codeName)
    if (row) rows.push(legacyRecipe(mode, row))
  }
  return rows
}

const buildingModes = { Factory: 'factory', MassProduction: 'mpf', ConstructionYard: 'yard' }

export function buildingRecipes(codeName) {
  const fac = recipesData.facilities[codeName]
  if (fac) {
    const rows = []
    const add = (label, recipes) => {
      for (const recipe of recipes) {
        const row = facilityRecipe(recipe, 'facility-out', codeName, label)
        if (row.outputs.length || row.powerDelta > 0) rows.push(row)
      }
    }
    add(fac.displayName, fac.baseRecipes)
    for (const [modKey, mod] of Object.entries(fac.modifications ?? {})) {
      add(mod.displayName || prettifyMod(modKey), mod.recipes)
    }
    return rows
  }
  if (codeName === craneTrack.iconKey) return productionRecipes('LargeCrane', metadata.LargeCrane).filter(r => r.iconKey === codeName)
  if (codeName === 'VehicleFactory' || codeName === 'Shipyard') {
    // Reuse only actual direct build rows; a VehicleBuildType alone can
    // also occur on variants assembled exclusively at a facility.
    return Object.entries(metadata).filter(([, v]) => v.vehicleBuildType === codeName)
      .flatMap(([code, v]) => productionRecipes(code, v, { includeUses: false }))
      .filter(row => row.kind === 'build' && row.iconKey === vehicleSites[codeName].iconKey)
  }
  const mode = buildingModes[codeName]
  return legacyOptions(mode).map(row => legacyRecipe(mode, row))
}
