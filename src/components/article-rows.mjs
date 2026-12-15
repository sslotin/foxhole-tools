// Player-facing facts from authored fields. Raw movement/ballistics tuning and
// native enum values stay available under Technical data, not presented as measured performance.
export function articleRows(v) {
  const rows = []
  const add = (section, label, value, extra) => { if (value != null && value !== '') rows.push({ section, label, value, ...extra }) }
  const num = (section, label, n, unit, scale = 1) => {
    if (Number.isFinite(n)) add(section, label, `${Number((n * scale).toFixed(3))}${unit}`)
  }
  const flag = (section, label, value) => { if (typeof value === 'boolean') add(section, label, value ? 'Yes' : 'No') }
  const link = (section, label, code) => { if (code) add(section, label, code, { code }) }
  const vd = v.vehicleData, sd = v.structureData
  num('protection', 'Health', vd?.maxHealth ?? sd?.maxHealth ?? v.maxHealth, ' HP')
  if (vd?.tankArmour > 0) num('protection', 'Armor durability', vd.tankArmour, ' HP')
  if (vd?.minorDamagePercent > 0 && vd.minorDamagePercent < 1) num('protection', 'Hull disable threshold', 1 - vd.minorDamagePercent, '% HP remaining', 100)
  if (v.itemType === 'vehicle') {
    num('intelligence', 'Detection radius', v.detectionRadius, ' m', 0.01)
    num('intelligence', 'Intel transmission interval', v.intelTransmitPeriodSeconds, ' s')
    if (v.mapIntelTargets?.length) add('intelligence', 'Intel targets', v.mapIntelTargets.join(', '))
  }
  const build = v.structureBuild
  link('construction', 'Upgrades to', build?.upgradeStructureCodeName)
  num('construction', 'Concrete settling time', build?.concreteSettleDurationMins, ' h', 1/60)
  if (build?.alternateBuildCost?.length) add('construction', 'Alternate build cost', true, { items: build.alternateBuildCost.map(x => ({ code: x.codeName, qty: x.quantity })) })
  const tank = v.structureOperating?.waterTank
  if (tank) num('inventory', 'Water tank capacity', tank.capacityLiters, ' L')
  flag('construction', 'Requires shovel', build?.requiresShovelToBuild)
  num('operation', 'Minimum deployment depth', v.structureOperating?.minDeploymentDepth, ' m', 0.01)
  num('operation', 'Maximum deployment depth', v.structureOperating?.maxDeploymentDepth, ' m', 0.01)
  const ship = v.shipDefinition
  flag('mobility', 'Can pass under bridges', ship?.canMoveUnderBridges)
  num('mobility', 'Submerged visibility distance', ship?.submergedViewableDistance, ' m', 0.01)
  num('mobility', 'Time to maximum RPM', v.shipData?.SecondsToMaxRPM, ' s')
  num('mobility', 'Maximum propeller RPM', v.shipData?.MaxPropellerRPM, ' rpm')
  num('mobility', 'Maximum engine RPM', v.airData?.MaxEngineRPM, ' rpm')
  flag('armament', 'Has bomb bay doors', v.aircraftDefinition?.hasBombBayDoors)
  flag('armament', 'Can fire with landing gear down', v.aircraftDefinition?.canFireWithLandingGearDown)
  flag('armament', 'Can fire with bomb bay doors closed', v.aircraftDefinition?.canFireWithBombBayDoorsClosed)
  num('handling', 'Charge time', v.meleeDefinition?.chargeUpTime, ' s')
  flag('handling', 'Requires open vehicle platform', v.weaponDefinition?.requiresOpenVehiclePlatform)
  return rows
}
