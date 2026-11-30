const positive = x => Number.isFinite(x) && x > 0
const number = x => Number(x.toFixed(2))
const percent = x => `${number(x * 100)}%`
const subsystemLabels = { Track: 'Tracks', FuelTank: 'Fuel tank', Turret: 'Turret', Turret2: 'Turret 2', Turret3: 'Turret 3', Turret4: 'Turret 4', Turret5: 'Turret 5' }
const speedLabels = { road: 'Road speed', offRoad: 'Off-road Speed', rail: 'Rail speed', boostedRail: 'Boosted rail speed', air: 'Air Speed', water: 'Water Speed' }

export function vehicleDetailRows(v, push) {
  const vd = v.vehicleData
  if (positive(vd?.tankArmour)) {
    const min = vd.tankArmourMinPenetrationChance
    const max = v.maxPenetrationChance
    if (Number.isFinite(min) && Number.isFinite(max)) {
      push('Min/Max Pen Chance', `${percent(min)} / ${percent(max)}`, 'maxPenetrationChance')
    } else if (Number.isFinite(min)) {
      push('Min pen chance', percent(min), 'vehicleData.tankArmourMinPenetrationChance')
    } else if (Number.isFinite(max)) {
      push('Max pen chance', percent(max), 'maxPenetrationChance')
    }
  }
  if (positive(vd?.itemHolderCapacity)) push('Inventory', vd.itemHolderCapacity, 'vehicleData.itemHolderCapacity')
  if (v.shippableType) push('Shippable size', v.shippableType, 'shippableType')

  const fuel = v.vehicleFuel
  if (positive(fuel?.perMinute)) {
    const capacity = vd?.fuelCapacity
    const coal = fuel.codeName === 'Coal'
    if (positive(capacity)) {
      if (coal) {
        const items = [{ qty: capacity, code: 'Coal', name: 'Coal' }]
        push('Coal capacity', items, 'vehicleData.fuelCapacity', items)
      } else {
        push('Fuel capacity', `${number(capacity)} L (${Math.floor(capacity / fuel.perMinute)} min at base rate)`, 'vehicleData.fuelCapacity')
      }
    }
    if (fuel.codeName && !coal) push('Fuel type', fuel.codeName, 'vehicleFuel.codeName', fuel.codeName)
    const unit = coal ? 'Coal/min' : 'L/min'
    push('Base fuel use', `${number(fuel.perMinute)} ${unit}`, 'vehicleFuel.perMinute')
    if (positive(fuel.boostPerMinute)) push('Fuel use (boosting)', `${number(fuel.boostPerMinute)} ${unit}`, 'vehicleFuel.boostPerMinute')
    if (positive(fuel.waterPerMinute)) push('Fuel use (in water)', `${number(fuel.waterPerMinute)} ${unit}`, 'vehicleFuel.waterPerMinute')
  } else if (positive(vd?.fuelCapacity) && positive(vd?.fuelConsumptionPerSecond)) {
    push('Fuel capacity', `${number(vd.fuelCapacity)} L`, 'vehicleData.fuelCapacity')
  }

  const profile = v.vehicleProfile
  if (profile) {
    const mineFlags = [[profile.canTriggerMine, 'Anti-tank'], [profile.canTriggerInfantryMine, 'Infantry'], [profile.canTriggerWaterMine, 'Water']]
    if (mineFlags.some(([flag]) => typeof flag === 'boolean')) {
      push('Trigger Mines', mineFlags.filter(([flag]) => flag === true).map(([, label]) => label).join(', ') || 'None', 'vehicleProfile')
    }
  }
  for (const [key, label] of Object.entries(speedLabels)) {
    const speed = v.vehicleSpeed?.[key]
    if (!positive(speed)) continue
    const basis = v.vehicleSpeed.basis?.[key]
    const inferred = basis?.estimated
    const source = inferred ? (key === 'offRoad' ? 'road × surface factor' : 'half the movement cap; base engine force') : null
    push(label, `${inferred ? '≈' : ''}${speed.toFixed(2)} m/s${source ? ` (nominal; ${source})` : ''}`, `vehicleSpeed.${key}`)
  }
  for (const [key, label] of Object.entries(subsystemLabels)) {
    const chance = v.subsystemDisableChances?.[key]
    if (positive(chance)) push(`${label} disable chance`, percent(chance), `subsystemDisableChances.${key}`)
  }
  if (v.tierCost?.length) {
    const items = v.tierCost.map(({ codeName, quantity, displayName }) => ({ code: codeName, qty: quantity, name: displayName }))
    push('Tier upgrade cost', items, 'tierCost', items)
  }
}
