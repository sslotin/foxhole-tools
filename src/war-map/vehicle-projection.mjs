const codes = ['TruckW', 'FlatbedTruck', 'TrainEngine', 'SmallTrainEngine', 'Motorboat', 'Barge', 'Freighter']

// The roster shares these source names rather than shipping a basis object per speed.
export const speedSources = { road:'MaxWalkSpeed', offRoad:'DefaultSurfaceMovementRate', water:'MaxSwimSpeed' }
function speed(value, kind) {
  return value?.basis?.[kind]?.source === speedSources[kind] && Number.isFinite(value[kind]) && value[kind] > 0
    ? value[kind] : null
}

export function routingVehicles(catalog) {
  const vehicles = Object.fromEntries(codes.map(code => {
    const { displayName, warden, vehicleSpeed, vehicleData:{ reverseSpeedModifier, itemHolderCapacity } } = catalog[code]
    return [code, { displayName, warden, vehicleSpeed, reverseSpeedModifier, itemHolderCapacity }]
  }))
  // Compact rows for the extra choices. Raw swim inputs establish a water
  // option, NOT a speed: only vehicleSpeed contains qualified movement data.
  const roster = []
  for (const [code, { displayName, warden, vehicleSpeed, vehicleMovementProfileType, vehicleMovementInputs:inputs }] of Object.entries(catalog)) {
    // The Relic family includes the five RelicMaterials builds and the retired
    // RelicAPC. The two Mech walkers are specific to the undead event.
    if (codes.includes(code) || code.startsWith('Relic') || vehicleMovementProfileType === 'Mech') continue
    const road = speed(vehicleSpeed, 'road')
    const water = speed(vehicleSpeed, 'water')
    const vessel = inputs?.componentType === 'ShipMovementComponent' || inputs?.MaxSwimSpeed > 0
    if (!road && !water && !vessel) continue
    roster.push([code, displayName, warden ?? null, road, speed(vehicleSpeed, 'offRoad'), water ?? (vessel ? false : null)])
  }
  return { ...vehicles, roster }
}
