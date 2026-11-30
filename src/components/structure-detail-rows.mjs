const prettyEnum = name => name.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([a-z])([0-9])/g, '$1 $2')
const value = n => n.toLocaleString('en-US', { maximumFractionDigits: 3 })
const hours = n => `${n.toFixed(1).replace(/\.0$/, '')} h`
const meters = cm => `${value(cm / 100)} m`

/** Rows for supplemental structure metadata; intact health and inventory stay in the main formatter. */
export function structureDetailRows(v, push) {
  const addNumber = (label, n, path, format = value) => {
    if (Number.isFinite(n)) push(label, format(n), path)
  }
  addNumber('Husk HP', v.huskData?.maxHealth, 'huskData.maxHealth')
  if (v.huskData?.armourType) push('Husk armour', prettyEnum(v.huskData.armourType), 'huskData.armourType')
  // Zero on non-decaying world husks is not a decay timer.
  if (v.huskData?.decayStartHours > 0) addNumber('Husk decay starts', v.huskData.decayStartHours, 'huskData.decayStartHours', hours)
  if (v.huskData?.decayDurationHours > 0) addNumber('Husk decay duration', v.huskData.decayDurationHours, 'huskData.decayDurationHours', hours)

  if (v.validBuildTools?.length) push('Build tool flags', v.validBuildTools.map(prettyEnum).join(', '), 'validBuildTools')
  if (v.mapIntelType && v.mapIntelType !== 'None') push('Map intel type', prettyEnum(v.mapIntelType), 'mapIntelType')
  if (v.mapIntelTargets?.length) push('Intel targets', v.mapIntelTargets.map(prettyEnum).join(', '), 'mapIntelTargets')
  addNumber('Detection radius', v.detectionRadius, 'detectionRadius', meters)
  addNumber('Detection arc', v.halfDetectionAngle, 'halfDetectionAngle', n => `${value(n * 2)}°`)
  addNumber('Listening radius', v.listeningRadius, 'listeningRadius', meters)
  addNumber('Min. listening radius', v.listeningRadiusMin, 'listeningRadiusMin', meters)
  addNumber('Max. listening radius', v.listeningRadiusMax, 'listeningRadiusMax', meters)
  addNumber('Base tunnel connection range', v.baseTunnelConnectionRange, 'baseTunnelConnectionRange', meters)
  addNumber('Tunnel connection range', v.tunnelConnectionRange, 'tunnelConnectionRange', meters)

  addNumber('Max. maintenance range', v.maintenance?.maxRange, 'maintenance.maxRange', meters)
  addNumber('Maintenance supply capacity', v.maintenance?.stockpileCapacity, 'maintenance.stockpileCapacity')
  addNumber('Maintenance supply drain', v.maintenance?.decaySupplyDrain, 'maintenance.decaySupplyDrain')
  const delta = v.powerGrid?.powerDeltaKw
  const powerLabel = delta < 0 ? 'Base power draw' : delta > 0 ? 'Base power output' : 'Base power'
  addNumber(powerLabel, delta, 'powerGrid.powerDeltaKw', n => `${value(Math.abs(n) / 1000)} MW`)
  addNumber('Max. power connections', v.powerGrid?.maxConnections, 'powerGrid.maxConnections')
  for (const [i, tank] of (v.liquidStorage ?? []).entries()) {
    const suffix = v.liquidStorage.length > 1 ? ` ${i + 1}` : ''
    push(`Liquid tank${suffix} (${value(tank.capacityLiters)} L)`, tank.codeName, 'liquidStorage', tank.codeName)
  }
}
