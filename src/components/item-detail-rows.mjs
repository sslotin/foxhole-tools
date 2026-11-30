const number = Number.isFinite
const positive = n => number(n) && n > 0
const pretty = n => String(Number(n.toFixed(3)))
const seconds = n => `${pretty(n)} s`
const metres = n => `${pretty(n / 100)} m`
const percent = n => `${pretty(n * 100)}%`
const multiplier = n => `×${pretty(n)}`
const yesNo = v => v ? 'Yes' : 'No'
const words = v => String(v).split('::').at(-1).replace(/([a-z])([A-Z])/g, '$1 $2')
const interval = (a, b, fmt) => a != null && b != null && a !== b ? `${fmt(a)}–${fmt(b)}` : fmt(a ?? b)
const maskText = flags => [
  ...flags.names.map(words),
  flags.unknownMask ? `Unknown bits 0x${flags.unknownMask.toString(16)}` : null,
].filter(Boolean).join(', ') || 'None'

export function itemDetailRows(v, push, rows) {
  if (v.itemType !== 'item') return
  const labels = new Set(rows.map(row => row.label))
  const add = (label, value, path, link) => {
    if (value == null || value === '' || labels.has(label)) return
    push(label, value, path, link)
    labels.add(label)
  }
  const row = (source, key, label, fmt = pretty, test = number) => {
    const value = v[source]?.[key]
    if (test(value)) add(label, fmt(value), `${source}.${key}`)
  }
  if (number(v.encumbrance) && !labels.has('Weight') && !labels.has('Carried encumbrance')) {
    add(number(v.equippedEncumbrance) ? 'Carried encumbrance' : 'Weight', v.encumbrance, 'encumbrance')
  }
  if (number(v.equippedEncumbrance)) add('Equipped encumbrance', v.equippedEncumbrance, 'equippedEncumbrance')
  if (v.itemFlags) add('Item flags', maskText(v.itemFlags), 'itemFlags')

  const ammoCodes = v.itemAmmo ?? (v.itemComponent?.compatibleAmmoCodeName ? [v.itemComponent.compatibleAmmoCodeName] : v.itemComponent?.compatibleAmmoCodeNames)
  if (ammoCodes?.length === 1) add('Ammo', ammoCodes[0], 'itemAmmo', ammoCodes[0])
  else if (ammoCodes?.length > 1) add('Ammo', ammoCodes.join(', '), 'itemAmmo', ammoCodes.map(code => ({ code, name: code })))
  if (v.grenadeAdapterAmmo?.length) add('Grenade adapter ammo', v.grenadeAdapterAmmo.join(', '), 'grenadeAdapterAmmo', v.grenadeAdapterAmmo.map(code => ({ code, name: code })))
  if (v.coverMitigationType && v.coverMitigationType !== 'None') add('Cover mitigation type', words(v.coverMitigationType), 'coverMitigationType')
  const ammoSource = v.ammoData ? 'ammoData' : 'ammoStats'
  const ammo = v[ammoSource]
  const damageMultiplier = v.mountData?.damageMultiplier ?? v.weaponData?.damageMultiplier
  const showBase = ammoCodes?.length === 1 && (!labels.has('Damage') || (number(damageMultiplier) && damageMultiplier !== 1))
  if (number(ammo?.damage) && (showBase || !labels.has('Damage'))) {
    const type = ammo.damageType?.displayName
    add(showBase ? 'Ammo base damage' : 'Damage', `${pretty(ammo.damage)}${type ? ` (${type})` : ''}`, `${ammoSource}.damage`)
  }
  row(ammoSource, 'explosionRadius', 'Explosion radius', metres, positive)
  row(ammoSource, 'damageInnerRadius', 'Inner damage radius', metres, positive)
  row(ammoSource, 'accuracyRadius', 'Ammo accuracy radius', metres, positive)
  row(ammoSource, 'damageFalloff', 'Ammo damage falloff (raw)', pretty, positive)
  row(ammoSource, 'suppression', 'Ammo suppression (raw)', pretty, positive)
  const pen = 'ammoPenetration'
  row(pen, 'tankArmourPenetrationFactor', 'Tank armour penetration factor', multiplier)
  row(pen, 'tankArmourEffectType', 'Tank armour effect', words, v => typeof v === 'string')
  row(pen, 'applyTankArmourMechanics', 'Applies tank armour mechanics', yesNo, v => typeof v === 'boolean')
  row(pen, 'applyTankArmourAngleRangeBonuses', 'Applies penetration angle/range bonuses', yesNo, v => typeof v === 'boolean')
  const projectileRanges = [...new Set(v.itemComponent?.projectileClass?.map(p => p.penetrationBonusMaxRange).filter(positive))]
  if (projectileRanges.length === 1) add('Projectile penetration bonus max range', metres(projectileRanges[0]), 'itemComponent.projectileClass')

  const mounted = v.mountData != null
  const combat = mounted ? 'mountData' : 'weaponData'
  const w = v[combat], u = v.utilityData, t = v.itemTiming
  const reloadFields = [
    ['mountData', 'reloadDuration'], ['mountData', 'reloadTime'], ['itemTiming', 'reloadDuration'], ['itemTiming', 'reloadTime'],
    ['itemComponent', 'reloadTime'], ['weaponData', 'reloadDuration'], ['weaponData', 'reloadTime'], ['itemTiming', 'reloadActivityDuration'],
  ]
  for (const [source, key] of reloadFields) {
    if (positive(v[source]?.[key])) {
      row(source, key, 'Reload', seconds)
      break
    }
  }
  row('itemTiming', 'shotInterval', 'Fire rate', n => `${Number((60 / n).toFixed(1))} rounds/min`, positive)
  if (t?.firingMode) {
    const mode = t.firingMode === 'Burst' && t.totalShotsFired > 1 ? `${t.totalShotsFired}-round burst` : t.firingMode
    add('Firing mode', mode, 'itemTiming.firingMode')
  }
  if (t?.alternateFiringMode) add('Alternate firing mode', t.alternateFiringMode, 'itemTiming.alternateFiringMode')
  if (t?.projectileMode) add('Projectile firing mode', words(t.projectileMode), 'itemTiming.projectileMode')
  row('itemTiming', 'burstFiringRate', 'BurstFiringRate (raw)', pretty, positive)
  row('itemTiming', 'firingPeriod', 'FiringPeriod (raw)', pretty, positive)
  row('itemTiming', 'firingActivityDuration', 'Firing activity duration', seconds, positive)
  row('mountData', 'firingDuration', 'Mounted firing duration', seconds, positive)
  row('itemTiming', 'grenadeReloadDuration', 'Grenade launcher reload', seconds, positive)
  row('itemTiming', 'equipDuration', 'Equip time', seconds)
  row('itemTiming', 'unequipDuration', 'Unequip time', seconds)
  row('itemTiming', 'spoolingDuration', 'Spool time', seconds, positive)
  row(combat, 'maxAmmo', 'Magazine', pretty, positive)
  const nonDefaultMultiplier = n => number(n) && n !== 1
  row(combat, 'damageMultiplier', 'Damage multiplier', multiplier, nonDefaultMultiplier)
  row(combat, 'armourDamageModifier', 'Armour damage modifier', multiplier, nonDefaultMultiplier)
  row(combat, 'suppressionMultiplier', 'Suppression multiplier', multiplier, nonDefaultMultiplier)
  row(combat, 'coverProvided', 'Cover', pretty, positive)
  row(combat, 'stabilityCostPerShot', 'Stability cost per shot (raw)', pretty, positive)
  row(combat, 'stabilityFloorFromMovement', 'Movement stability floor (raw)', pretty, positive)
  row(combat, 'stabilityGainRate', 'Stability gain rate (raw)', pretty, positive)
  row(combat, 'stabilityGainRateFromCover', 'Stability gain from cover (raw)', pretty, nonDefaultMultiplier)
  row(combat, 'targetStabilityReductionPerShot', 'Target stability reduction per shot (raw)', pretty, positive)
  row(combat, 'shoulderingDuration', 'Shouldering time', seconds, positive)
  row(combat, 'artilleryAccuracyMinDist', 'ArtilleryAccuracyMinDist (raw)', pretty, positive)
  row(combat, 'artilleryAccuracyMaxDist', 'ArtilleryAccuracyMaxDist (raw)', pretty, positive)
  if (number(w?.baselineApexHalfAngle) && number(w?.maxApexHalfAngle) && (w.baselineApexHalfAngle || w.maxApexHalfAngle)) {
    add('Accuracy', interval(w.baselineApexHalfAngle, w.maxApexHalfAngle, n => `${pretty(n)}°`), `${combat}.maxApexHalfAngle`)
  }
  if (mounted && positive(w.maxDistance)) {
    add('Range', interval(positive(w.minDistance) ? w.minDistance : undefined, w.maxDistance, metres), 'mountData.maxDistance')
    row('mountData', 'maxReachability', 'Maximum reachability', metres, n => positive(n) && n !== w.maxDistance)
  } else if (positive(u?.maxDistance)) {
    add('Range', interval(positive(u.minDistance) ? u.minDistance : undefined, u.maxDistance, metres), 'utilityData.maxDistance')
  } else if (positive(w?.maximumRange) || positive(w?.maximumReachability)) {
    const range = positive(w.maximumRange) ? `${metres(w.maximumRange)} effective` : null
    const reachability = positive(w.maximumReachability) ? `${metres(w.maximumReachability)} max reachability` : null
    add('Range', [range, reachability].filter(Boolean).join('; '), range ? 'weaponData.maximumRange' : 'weaponData.maximumReachability')
  }

  const us = 'utilityData'
  row(us, 'taskActivityState', 'Task', words, v => typeof v === 'string')
  row(us, 'maxRangeToTarget', 'Tool reach', metres, positive)
  row(us, 'loopDuration', 'Task loop duration', seconds, positive)
  row(us, 'detectionRadius', 'Intel range', metres, positive)
  row(us, 'healAmountPerApplication', 'Healing per application')
  row(us, 'fuelCapacity', 'Fuel capacity (raw)', pretty, positive)
  row(us, 'minDeploymentDepth', 'Minimum deployment depth', metres, positive)
  row(us, 'deployDuration', 'Deploy time', seconds, positive)
  row(us, 'singleShotScopeRange', 'Single-shot scope range', metres, positive)
  row(us, 'shotRadius', 'ShotRadius (raw)', pretty, positive)
  row(us, 'ammoPerReloadOverride', 'Ammo per reload override', pretty, positive)
  if (positive(u?.mortarFlightTime)) add('Mortar flight time', interval(u.mortarMinFlightTime, u.mortarFlightTime, seconds), 'utilityData.mortarFlightTime')
  for (const [key, label] of [
    ['canCook', 'Cookable fuze'], ['canBuild', 'Can build'], ['canFireFromVehicle', 'Can fire from a vehicle'],
    ['isRadio', 'Includes radio'], ['isHeavy', 'Heavy item'], ['isGasMask', 'Gas mask'],
    ['isSingleUse', 'Single use'], ['requiresCoverOrLowStanceToInvoke', 'Requires cover or low stance'],
    ['canBeEquippedWithLargeItem', 'Can equip with a large item'], ['mustBeEmptyToSubmit', 'Must be empty to submit'],
    ['supportsDirectFireMode', 'Supports direct fire'], ['isReservableWhenCrated', 'Reservable when crated'],
    ['canBePrototyped', 'Can be prototyped'],
  ]) row(us, key, label, yesNo, v => typeof v === 'boolean')

  const uniform = v.uniformData
  if (!uniform) return
  const s = 'uniformData'
  row(s, 'itemHolderCapacity', 'Uniform inventory capacity')
  row(s, 'stackSize', 'Uniform stack size')
  row(s, 'stackFilter', 'Uniform stack filter', maskText, Boolean)
  row(s, 'encumbranceModifier', 'Uniform encumbrance modifier', multiplier)
  row(s, 'encumbranceFilter', 'Uniform encumbrance filter', maskText, Boolean)
  row(s, 'detectionChance', 'Uniform detection chance', percent)
  row(s, 'rainStormMitigation', 'Rain storm mitigation', percent)
  row(s, 'snowStormMitigation', 'Snow storm mitigation', percent)
  row(s, 'bleedChanceModifier', 'Bleed chance modifier', multiplier)
  row(s, 'deepWaterSpeedModifier', 'Deep-water speed modifier', multiplier)
  row(s, 'removePartModifier', 'Remove part modifier (raw)')
  row(s, 'damageMitigation', 'Uniform damage mitigation', list => list.map(({ damageType, mitigation }) => `${words(damageType)} ${percent(mitigation)}`).join(', '), Array.isArray)
  for (const [key, label] of [
    ['allowLargeItemUsage', 'Allows using large items'], ['allowPilotingAircraft', 'Allows piloting aircraft'],
    ['allowWalkingInPlane', 'Allows walking in aircraft'], ['allowRegimentFriendlyFire', 'Allows regiment friendly fire'],
  ]) row(s, key, label, yesNo, v => typeof v === 'boolean')
}
