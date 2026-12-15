import vehicles from './routing-vehicles.mjs'
import { vehicleRoster } from './vehicle-roster.mjs'

export const modes = {
  land: { label: 'land', kinds: ['road', 'terrain'] },
  rail: { label: 'rail', kinds: ['rail'] },
  water: { label: 'water', kinds: ['water'] },
}

const audit = 'U68 native movement audit (26986104): sprint-club.md'
const speeds = (mps, kinds, source, quality) => Object.fromEntries(kinds.map(kind => [kind, { mps, source, quality }]))
function catalogSpeed(code, kind, field, quality) {
  const value = vehicles[code]?.vehicleSpeed
  if (!(value?.[field] > 0) || !value.basis?.[field]) return {}
  return speeds(value[field], [kind], `U68 ${code}: ${value.basis[field].source}`, quality)
}
const ground = code => ({ ...catalogSpeed(code, 'road', 'road', 'estimate'), ...catalogSpeed(code, 'terrain', 'offRoad', 'estimate') })
const rail = code => catalogSpeed(code, 'rail', 'rail', 'cap')
// Reverse means pushing the consist, not traveling west or following an edge backward.
const pushing = code => speeds(vehicles[code].vehicleSpeed.rail * vehicles[code].reverseSpeedModifier,
  ['rail'], `U68 ${code}: MaxRailSpeed × ReverseSpeedModifier`, 'cap')

export const routeProfiles = [
  // Retained for old graphs; not selectable in the map.
  { id: 'truck-loaded', mode: 'land', label: 'loaded truck', speed: speeds(14.22, ['road'], 'Dunne Transport at 100% encumbrance, Foxhole Wiki rev 138672', 'estimate'), note: 'nominal 100%-encumbered Dunne; terrain speed supplied by the travel pilot' },
  { id: 'truck-empty', mode: 'land', label: vehicles.TruckW.displayName, speed: ground('TruckW'), note: 'nominal Dunne Transport speed, cargo effects not modeled' },
  { id: 'flatbed', mode: 'land', label: 'flatbed', speed: ground('FlatbedTruck'), note: 'nominal Packmule, cargo effects not modeled' },
  { id: 'walk', mode: 'land', label: 'infantry walking', speed: speeds(5, modes.land.kinds, audit, 'cap'), note: 'upright, not overencumbered; ordinary ground' },
  { id: 'sprint', mode: 'land', label: 'infantry sprinting', speed: speeds(7.25, modes.land.kinds, audit, 'cap'), note: 'full stamina held constant; ordinary ground' },
  { id: 'small-train-forward', mode: 'rail', label: 'small train forward', speed: rail('SmallTrainEngine'), note: 'Mineseeker movement cap, acceleration not modeled' },
  { id: 'small-train-reverse', mode: 'rail', label: 'small train backward', speed: pushing('SmallTrainEngine'), note: 'Mineseeker pushing the consist, acceleration not modeled' },
  { id: 'big-train-forward', mode: 'rail', label: 'big train forward', speed: rail('TrainEngine'), note: 'Black Bolt movement cap, no boost or acceleration' },
  { id: 'freighter', mode: 'water', label: 'freighter', missing: 'no sourced operational water speed' },
  { id: 'barge', mode: 'water', label: 'barge', missing: 'no sourced operational water speed' },
  { id: 'motorboat', mode: 'water', label: 'motorboat', speed: catalogSpeed('Motorboat', 'water', 'water', 'cap'),
    note: 'BMS - Grouper native swim cap, acceleration and maneuvering not modeled' },
]

export const { vehicleOptions, vehicleProfile } = vehicleRoster(routeProfiles)
