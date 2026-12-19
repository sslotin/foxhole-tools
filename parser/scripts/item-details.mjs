import enums from './overrides/game-enums.json' with { type: 'json' }

const validNumber = Number.isFinite
const lowerFirst = key => key[0].toLowerCase() + key.slice(1)
const select = (source, keys) => Object.fromEntries(keys.flatMap(key => {
  const value = source?.[key]
  return validNumber(value) || typeof value === 'boolean' || (typeof value === 'string' && value !== '')
    ? [[lowerFirst(key.replace(/^b(?=[A-Z])/, '')), value]] : []
}))
const member = (value, family) => typeof value === 'string' && value.startsWith(`${family}::`)
  ? value.slice(family.length + 2) : null
const enumValue = (family, value) => {
  const key = member(value, family)
  const values = enums[family]
  return key && values && Object.hasOwn(values, key) ? values[key] : undefined
}

function itemMask(value) {
  if (!Number.isInteger(value) || value < -0x80000000 || value > 0xffffffff) return
  const mask = value >>> 0
  let unknownMask = mask
  const names = []
  for (const [name, flag] of Object.entries(enums.EItemFlags ?? {})) {
    if (flag > 0 && (flag & (flag - 1)) === 0 && (mask & flag) !== 0) {
      names.push(name)
      unknownMask &= ~flag
    }
  }
  return { mask, names, unknownMask: unknownMask >>> 0 }
}

const PICKUP_FIELDS = [
  'ItemComponentClass', 'ItemFlagsMask', 'EquippedEncumbrance', 'UniformType',
  'bIsGasMask', 'bIsRadio', 'bIsHeavy', 'bCanBeEquippedWithLargeItem', 'bMustBeEmptyToSubmit',
  'bSupportsDirectFireMode', 'bIsReservableWhenCrated', 'bCanBePrototyped',
]
const UTILITY_FIELDS = [
  'TaskActivityState', 'MaxRangeToTarget', 'LoopDuration', 'DetectionRadius', 'HealAmountPerApplication',
  'FuelCapacity', 'MinDistance', 'MaxDistance', 'MortarFlightTime', 'MortarMinFlightTime',
  'MinDeploymentDepth', 'DeployDuration', 'SingleShotScopeRange', 'ShotRadius', 'AmmoPerReloadOverride',
  'bCanCook', 'bCanBuild', 'bCanFireFromVehicle', 'bIsSingleUse', 'bRequiresCoverOrLowStanceToInvoke',
]
const UNIFORM_FIELDS = [
  'ItemHolderCapacity', 'StackSize', 'EncumbranceModifier', 'DetectionChance', 'SnowStormMitigation',
  'RainStormMitigation', 'BleedChanceModifier', 'DeepWaterSpeedModifier', 'RemovePartModifier',
  'bAllowRegimentFriendlyFire', 'bAllowPilotingAircraft', 'bAllowWalkingInPlane', 'bAllowLargeItemUsage',
]
const PENETRATION_FIELDS = [
  'TankArmourPenetrationFactor', 'TankArmourEffectType', 'bApplyTankArmourMechanics', 'bApplyTankArmourAngleRangeBonuses',
]
const cdoProps = asset => asset?.find(e => e.Name?.startsWith('Default__'))?.Properties
const uniformTables = new WeakMap()

function uniformDetails(uniformType, resolveRef) {
  const index = enumValue('EUniformType', uniformType)
  if (index == null || member(uniformType, 'EUniformType') === 'MAX') return
  if (!uniformTables.has(resolveRef)) {
    uniformTables.set(resolveRef, cdoProps(resolveRef('War/Content/Blueprints/Character/BPUniforms')))
  }
  const props = uniformTables.get(resolveRef)
  const row = props?.[`Data[${index}]`] ?? props?.Data?.[index]
  const result = { type: member(uniformType, 'EUniformType'), ...select(row, UNIFORM_FIELDS) }
  for (const key of ['StackFilter', 'EncumbranceFilter']) {
    const decoded = itemMask(row?.[key])
    if (decoded) result[lowerFirst(key)] = decoded
  }
  if (Array.isArray(row?.DamageMitigation)) {
    const mitigation = row.DamageMitigation.flatMap(({ Key, Value }) => {
      const damageType = member(Key, 'EDamageType')
      return damageType && validNumber(Value?.Mitigation) ? [{ damageType, mitigation: Value.Mitigation }] : []
    })
    if (mitigation.length) result.damageMitigation = mitigation
  }
  return result
}

function componentDetails(cp, weaponTable) {
  const timing = {}
  // ActivityStateInfos is an indexed FCharacterActivityStateInfo field, not the montage length.
  const activity = state => {
    const index = enums.ECharacterActivityState?.[state]
    return index == null ? null : cp[`ActivityStateInfos[${index}]`] ?? cp.ActivityStateInfos?.[index]
  }
  for (const [state, key] of [['Equipping', 'equipDuration'], ['UnEquipping', 'unequipDuration'], ['Reloading', 'reloadActivityDuration'], ['Firing', 'firingActivityDuration']]) {
    const entry = activity(state)
    if (validNumber(entry?.Duration)) timing[key] = entry.Duration
  }
  Object.assign(timing, select(cp, [
    'ReloadDuration', 'ReloadTime', 'FiringPeriod', 'SpoolingDuration', 'TotalShotsFired',
  ]))
  // FiringRate is seconds between shots (e.g. BP intervals 0.2, 0.35, 0.45 = 300, 171, 133 rpm).
  // A firing activity or mounted FiringDuration is not necessarily a shot interval.
  if (validNumber(cp.FiringRate)) timing.shotInterval = cp.FiringRate
  if (validNumber(cp.BurstFiringRate)) timing.burstFiringRate = cp.BurstFiringRate
  const projectileMode = member(cp.FiringMode, 'EProjectileFiringMode')
  if (projectileMode && enumValue('EProjectileFiringMode', cp.FiringMode) != null) timing.projectileMode = projectileMode
  if (cp.bIsAutomaticFire === true) timing.firingMode = 'Automatic'
  else if (cp.bFireAsBurst === true || (Number.isInteger(cp.TotalShotsFired) && cp.TotalShotsFired > 1)) timing.firingMode = 'Burst'
  // Native-backed Blueprints with an explicit repeating shot interval and looping firing state.
  else if (cp.bIsAutomaticFire == null && cp.FiringRate > 0 && activity('Firing')?.IsLooping === true) timing.firingMode = 'Automatic'
  // Alternate fire mode is verified only when the component links a separate weapon-table row.
  if (cp.SingleShotCodeName && cp.SingleShotCodeName !== 'None') {
    timing.singleShotCodeName = cp.SingleShotCodeName
    if (weaponTable?.[cp.SingleShotCodeName]) timing.alternateFiringMode = 'Single shot'
  }
  if (validNumber(cp.GrenadeReloadActivityStateInfo?.Duration)) timing.grenadeReloadDuration = cp.GrenadeReloadActivityStateInfo.Duration
  return timing
}

function canonicalAmmoCode(code, ammoData) {
  if (typeof code !== 'string' || !ammoData || Object.hasOwn(ammoData, code)) return code
  const matches = Object.keys(ammoData).filter(key => key.toLowerCase() === code.toLowerCase())
  return matches.length === 1 ? matches[0] : code
}

export function itemDetails(data, { resolveRef, collectProperties, codeName, item, weaponData, ammoData }) {
  if (item?.itemType !== 'item') return {}
  const result = {}
  const pickup = collectProperties(data, PICKUP_FIELDS)
  if (validNumber(pickup.EquippedEncumbrance)) result.equippedEncumbrance = pickup.EquippedEncumbrance
  const flags = itemMask(pickup.ItemFlagsMask)
  if (flags) result.itemFlags = flags
  const uniform = pickup.UniformType && uniformDetails(pickup.UniformType, resolveRef)
  if (uniform) result.uniformData = uniform

  const componentPath = pickup.ItemComponentClass?.ObjectPath
  const component = componentPath && resolveRef(componentPath)
  const timingKeys = ['Equipping', 'UnEquipping', 'Reloading', 'Firing'].flatMap(state => {
    const index = enums.ECharacterActivityState?.[state]
    return index == null ? [] : [`ActivityStateInfos[${index}]`]
  })
  const componentProps = component ? collectProperties(component, [
    ...UTILITY_FIELDS, ...timingKeys, 'ActivityStateInfos', 'ReloadDuration', 'ReloadTime', 'FiringRate',
    'BurstFiringRate', 'FiringMode', 'FiringPeriod', 'SpoolingDuration', 'TotalShotsFired', 'bIsAutomaticFire',
    'bFireAsBurst', 'SingleShotCodeName', 'GrenadeReloadActivityStateInfo', 'GrenadeMultiAmmo', 'MitigationType', 'BackpackCodeName',
  ]) : {}
  const grenades = componentProps.GrenadeMultiAmmo?.CompatibleAmmoNames
  if (Array.isArray(grenades)) result.grenadeAdapterAmmo = [...new Set(grenades.filter(code => typeof code === 'string' && code && code !== 'None'))]
  if (componentProps.MitigationType?.startsWith('ECoverMitigationType::')) result.coverMitigationType = componentProps.MitigationType.split('::')[1]
  const timing = componentDetails(componentProps, weaponData)
  if (Object.keys(timing).length) result.itemTiming = timing

  const utility = {
    ...select(pickup, PICKUP_FIELDS.filter(key => key.startsWith('b'))),
    ...select(componentProps, UTILITY_FIELDS),
  }
  if (Object.keys(utility).length) result.utilityData = utility

  const comp = item.itemComponent
  const codes = [comp?.compatibleAmmoCodeName || item.compatibleAmmoCodeName, ...(comp?.compatibleAmmoCodeNames ?? []), ...(item.deployedMount?.ammoCodeNames ?? [])]
    .filter(code => typeof code === 'string' && code !== '' && code !== 'None')
    .map(code => canonicalAmmoCode(code, ammoData))
  const payloads = [...new Set(codes)]
  if (payloads.length) result.itemAmmo = payloads
  // A shared internal payload is not the carried supply. Verify the named
  // backpack against its pickup and provider, but keep damage on the payload.
  const backpack = componentProps.BackpackCodeName
  if (payloads.length === 1 && backpack && backpack !== 'None') {
    const pack = resolveRef(`War/Content/Blueprints/ItemPickups/BP${backpack}Pickup.0`)
    const pickupProps = pack && collectProperties(pack, ['CodeName', 'ItemComponentClass'])
    const path = pickupProps?.CodeName === backpack && pickupProps.ItemComponentClass?.ObjectPath
    const provider = path && resolveRef(path)
    if (provider && collectProperties(provider, ['ProvidedAmmoName']).ProvidedAmmoName === payloads[0]) {
      result.itemAmmo = [backpack]
    }
  }
  // For multi-ammo launchers retain the links, not an arbitrary ammo stat block.
  const rows = ammoData ?? {}
  const compatible = payloads.length === 1 && payloads[0]
  const ammoCode = compatible && Object.hasOwn(rows, compatible) ? compatible : canonicalAmmoCode(codeName, rows)
  const ammo = Object.hasOwn(rows, ammoCode) ? rows[ammoCode] : null
  const damageTypePath = ammo?.DamageType?.ObjectPath
  const damageType = damageTypePath && resolveRef(damageTypePath)
  if (damageType) {
    const penetration = select(collectProperties(damageType, PENETRATION_FIELDS), PENETRATION_FIELDS)
    if (Object.keys(penetration).length) result.ammoPenetration = penetration
  }
  // The original exact-case join can miss Blueprint references such as RPGAmmo.
  if (ammo && !item.ammoData) {
    const stats = select(ammo, ['Damage', 'ExplosionRadius', 'DamageInnerRadius', 'AccuracyRadius', 'DamageFalloff', 'Suppression'])
    const text = damageType && collectProperties(damageType, ['DisplayName']).DisplayName?.SourceString
    if (text) stats.damageType = { displayName: text }
    if (Object.keys(stats).length) result.ammoStats = stats
  }
  return result
}
