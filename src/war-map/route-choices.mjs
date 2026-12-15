import { vehicleOptions } from './routing-profiles.mjs'

export function routeChoices(team, mode, waterLogi) {
  const options = vehicleOptions(team, mode)
  if (!waterLogi) return options
  // Shipload estimates use the same faction-default truck as ordinary routing.
  return mode === 'land' ? options.slice(0, 1) : options.filter(o => o.id === 'freighter' || o.id === 'barge')
}

export const activeVehicle = (options, selected) => options.find(o => o.id === selected && !o.disabled) ?? options[0]
