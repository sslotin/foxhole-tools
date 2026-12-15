import { gameIconUrl } from '../game-icon.mjs'
import { speedSources } from './vehicle-projection.mjs'
import vehicles from './routing-vehicles.mjs'

// Preserve the original IDs for graph-specific overrides.
const legacy = [
  ['truck-empty', 'TruckW'],
  ['flatbed', 'FlatbedTruck'],
  // Infantry profiles stay neutral; icon pairs are Warden (default), then Colonial.
  ['walk', ['OfficerUniformW', 'OfficerUniformC'], 'Walking'],
  ['sprint', ['SoldierUniformW', 'SoldierUniformC'], 'Sprinting'],
  ['big-train-forward', 'TrainEngine'], ['small-train-forward', 'SmallTrainEngine'],
  ['freighter', 'Freighter'], ['barge', 'Barge'], ['motorboat', 'Motorboat'],
]

function rate(code, kind, mps, quality) {
  return { mps, source:`U68 ${code}: ${speedSources[kind]}`, quality }
}

export function vehicleRoster(routeProfiles) {
  const options = []
  const extra = new Map()
  function add(id, code, label, mode, warden, speed) {
    const [defaultCode, colonialCode] = Array.isArray(code) ? code : [code]
    const option = { id, label, mode, icon:gameIconUrl(defaultCode) }
    if (speed === false) option.disabled = true
    const colonialOption = colonialCode && { ...option, icon:gameIconUrl(colonialCode) }
    options.push({ option, warden, colonialOption })
    if (speed) extra.set(id, { id, label, mode, speed })
  }
  for (const [id, code, infantryLabel] of legacy) {
    const profile = routeProfiles.find(p => p.id === id)
    const vehicle = Array.isArray(code) ? undefined : vehicles[code]
    add(id, code, infantryLabel ?? vehicle.displayName, profile.mode, vehicle?.warden)
  }
  for (const [code, name, warden, road, terrain, water] of vehicles.roster) {
    if (road) {
      const speed = { road:rate(code, 'road', road, code === 'Bicycle' ? 'cap' : 'estimate') }
      if (terrain) speed.terrain = rate(code, 'offRoad', terrain, 'estimate')
      add(`land:${code}`, code, name, 'land', warden, speed)
    }
    if (water !== null) add(`water:${code}`, code, name, 'water', warden, water && { water:rate(code, 'water', water, 'cap') })
  }
  // Pin both basic trucks ahead of the other familiar options, then sort
  // the wider catalog by displayed name with unavailable vessels last.
  const priority = new Map(legacy.map(([id], index) => [id, index]))
  priority.set('truck-empty', -2)
  priority.set('land:TruckC', -1)
  const rank = ({ id, disabled }) => priority.get(id) ?? (disabled ? legacy.length + 1 : legacy.length)
  options.sort(({ option:a }, { option:b }) => rank(a) - rank(b) || a.label.localeCompare(b.label, 'en'))

  function vehicleOptions(team, mode) {
    return options.filter(({ option, warden }) =>
      (option.mode === mode || mode === 'land' && option.mode === 'rail') &&
      (team == null || warden == null || warden === (team === 'WARDENS'))
    ).map(({ option, colonialOption }) => team === 'COLONIALS' && colonialOption ? colonialOption : option)
  }
  function vehicleProfile(graph, id) {
    const profiles = graph?.profiles ?? []
    const profile = profiles.find(p => p.id === id)
    if (profile) return Object.values(profile.speed ?? {}).some(s => s.mps > 0) ? profile : undefined
    const selected = extra.get(id)
    if (selected && profiles.some(p => p.mode === selected.mode)) return selected
  }
  return { vehicleOptions, vehicleProfile }
}
