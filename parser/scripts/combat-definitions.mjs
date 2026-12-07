const own = (obj, key) => obj != null && Object.hasOwn(obj, key) ? obj[key] : undefined
const code = v => typeof v === 'string' && v && v !== 'None' ? v : undefined
const pkg = ref => typeof ref?.ObjectPath === 'string' ? ref.ObjectPath.split('.')[0] : undefined
const classKey = ref => cooked(ref) ? pkg(ref).split('/').at(-1).replace(/^BP/, '') : undefined
const lower = key => key[0].toLowerCase() + key.slice(1)
const keys = fields => fields.split(/\s+/).filter(Boolean)
const set = (obj, key, value) => { if (value !== undefined) obj[key] = value }
const maybe = obj => Object.keys(obj).length ? obj : undefined
function typed(field, value) {
  if (/^b[A-Z]/.test(field) || ['IsLooping', 'AimOffsetEnabled'].includes(field)) return typeof value === 'boolean'
  if (/(?:Type|CodeName)$/.test(field) || ['VehicleSubsystemOverride', 'AmmoName'].includes(field)) return code(value) !== undefined
  return Number.isFinite(value)
}
const list = (v, valid) => Array.isArray(v) && v.every(valid) ? v : undefined
const strings = v => list(v, x => code(x) !== undefined)
function pick(source, fields) {
  const out = {}
  for (const field of typeof fields === 'string' ? keys(fields) : fields) {
    if (typed(field, own(source, field))) out[lower(field.replace(/^b(?=[A-Z])/, ''))] = source[field]
  }
  return out
}
const nameOf = ref => ref?.ObjectName?.split("'")[1]?.split(/[:.]/).at(-1)
const cooked = ref => pkg(ref)?.startsWith('War/Content/')
const cdo = data => data?.find(e => e.Name?.startsWith('Default__'))
const bpClass = data => data?.find(e => e.Type === 'BlueprintGeneratedClass' && e.Name === cdo(data)?.Type)
function entryOf(ref, local, resolveRef) {
  if (!cooked(ref)) return undefined
  const asset = resolveRef(ref.ObjectPath) ?? (local?.some(e => e.Package === pkg(ref)) ? local : undefined)
  const name = nameOf(ref)
  const index = ref.ObjectPath.split('.').at(-1)
  const indexed = /^\d+$/.test(index) ? asset?.[Number(index)] : undefined
  return indexed?.Name === name ? indexed : asset?.find(e => e.Name === name)
}
function layers(data, resolveRef) {
  const result = []
  const seen = new Set()
  while (cdo(data) && !seen.has(cdo(data).Name)) {
    const def = cdo(data)
    const bp = bpClass(data)
    seen.add(def.Name)
    result.unshift({ data, def, bp })
    const parent = bp?.SuperStruct ?? def.SuperStruct
    data = cooked(parent) ? resolveRef(parent.ObjectPath) : null
  }
  return result
}
// Cooked properties are deltas. Arrays and explicit null references replace rather than merge.
function merge(out, delta) {
  const object = v => v && typeof v === 'object' && !Array.isArray(v) && !Object.hasOwn(v, 'ObjectPath')
  for (const [k, v] of Object.entries(delta ?? {})) {
    out[k] = object(v) && object(own(out, k)) ? merge({ ...out[k] }, v) : v
  }
  return out
}
function selectedProps(chain, fields) {
  const values = {}
  const wanted = typeof fields === 'string' ? keys(fields) : fields
  for (const { def } of chain) {
    merge(values, Object.fromEntries(wanted.flatMap(k => own(def.Properties, k) !== undefined ? [[k, def.Properties[k]]] : [])))
  }
  return values
}
const lookup = (table, name) => {
  if (!code(name)) return undefined
  if (own(table, name) !== undefined) return [name, table[name]]
  const matches = Object.keys(table ?? {}).filter(key => key.toLowerCase() === name.toLowerCase())
  return matches.length === 1 ? [matches[0], table[matches[0]]] : undefined
}

function refProps(ref, resolveRef, fields) {
  return cooked(ref) ? selectedProps(layers(resolveRef(ref.ObjectPath), resolveRef), fields) : {}
}
function projectile(ref, resolveRef) {
  if (!cooked(ref)) return undefined
  const data = resolveRef(ref.ObjectPath)
  if (!data) return undefined
  const chain = layers(data, resolveRef)
  const fields = `ExplosiveCodeName FuseTimer AutoDetonateTime ProjectileDeathDelay PenetrationBonusMaxRange bProjectImpactDownward bImpactsWater
   InitialLifeSpan MaxDropHeight TargetDistance TargetDepth ConeStartRadius ConeEndRadius ConeLength`
  const props = selectedProps(chain, `${fields} MovementComp CollisionComp`)
  const out = { projectileClass: classKey(ref), ...pick(props, fields) }
  const collision = entryOf(props.CollisionComp, data, resolveRef)
  const movement = entryOf(props.MovementComp, data, resolveRef)
  if (collision?.Type === 'SphereComponent') Object.assign(out, pick(collision.Properties, 'SphereRadius'))
  if (['ProjectileMovementComponent', 'TorpedoMovementComponent'].includes(movement?.Type)) Object.assign(out, pick(movement.Properties, 'ProjectileGravityScale'))
  return out
}
function effect(ref, resolveRef) {
  if (!cooked(ref)) return undefined
  // Radial force is a different definition from ammo damage/radius. Only use an unambiguous owning template.
  const layersOfEffect = layers(resolveRef(ref.ObjectPath), resolveRef)
  const reverse = [...layersOfEffect].reverse()
  for (const { data, bp } of reverse) {
    const components = data.filter(e => e.Type === 'RadialForceComponent' && nameOf(e.Outer) === bp?.Name)
    if (components.length > 1) return undefined
    if (components.length === 1) {
      const p = components[0].Properties
      const out = pick(p, 'Radius ImpulseStrength DestructibleDamage')
      set(out, 'objectTypesToAffect', strings(p?.ObjectTypesToAffect))
      return maybe(out)
    }
  }
}
function grenadeExtras(ref, resolveRef) {
  if (!cooked(ref)) return undefined
  const out = { projectile: projectile(ref, resolveRef) }
  const p = refProps(ref, resolveRef, 'ExplosionTemplate PainVolumeTemplate')
  set(out, 'explosionForce', effect(p.ExplosionTemplate, resolveRef))
  const volume = refProps(p.PainVolumeTemplate, resolveRef, 'Damage Radius DamageType InitialLifeSpan')
  const gas = pick(volume, 'Damage Radius InitialLifeSpan')
  set(gas, 'damageTypeCodeName', classKey(volume.DamageType))
  set(out, 'gasVolume', maybe(gas))
  return out.projectile ? out : undefined
}

const seatType = /^(VehicleSeatComponent|StructureSeatComponent)'/
function seatDetails(chain, resolveRef, mountData) {
  const seats = new Map()
  for (const { data, bp } of chain) {
    if (!bp) continue
    const add = (guid, station, ref) => {
      const e = entryOf(ref, data, resolveRef)
      if (!['VehicleSeatComponent', 'StructureSeatComponent'].includes(e?.Type) || !station) return
      const parent = seats.get(guid)
      const fields = keys('Index MountCodeName MountComponent bCanFireWeapon bIsWoundable bIsExposed bIsEnabled')
      const delta = Object.fromEntries(fields.flatMap(k => own(e.Properties, k) !== undefined ? [[k, e.Properties[k]]] : []))
      seats.set(guid, { station, props: { ...parent?.props, ...delta }, data: Object.hasOwn(delta, 'MountComponent') ? data : parent?.data ?? data })
    }
    const script = entryOf(bp.Properties?.SimpleConstructionScript, data, resolveRef)
    for (const ref of script?.Properties?.AllNodes ?? script?.Properties?.RootNodes ?? []) {
      if (nameOf(ref) === undefined) continue
      const p = entryOf(ref, data, resolveRef)?.Properties
      if (!seatType.test(p?.ComponentTemplate?.ObjectName ?? '')) continue
      const station = p.InternalVariableName ?? nameOf(p.ComponentTemplate)?.replace(/_GEN_VARIABLE$/, '')
      add(p.VariableGuid || `${bp.Name}:${station}`, station, p.ComponentTemplate)
    }
    const handler = entryOf(bp.Properties?.InheritableComponentHandler, data, resolveRef)
    for (const record of handler?.Properties?.Records ?? []) {
      const k = record.ComponentKey
      if (!k || !seatType.test(record.ComponentTemplate?.ObjectName ?? '')) continue
      add(k.AssociatedGuid || `${nameOf(k.OwnerClass)}:${k.SCSVariableName}`, k.SCSVariableName, record.ComponentTemplate)
    }
  }
  return [...seats.values()].flatMap(({ station, props, data }) => {
    const mount = code(props.MountCodeName)
    if (!mount) return []
    const out = { station, mountCodeName: mount, ...pick(props, 'Index bCanFireWeapon bIsWoundable bIsExposed bIsEnabled') }
    const mountRowCodeName = lookup(mountData, mount)?.[0]
    if (mountRowCodeName && mountRowCodeName !== mount) out.mountRowCodeName = mountRowCodeName
    const ref = props.MountComponent
    if (cooked(ref) && nameOf(ref)) out.mountComponentKey = `${pkg(ref)}#${nameOf(ref)}`
    return [out]
  })
}

const VEHICLE_EXTRA = 'bLimitInventoryToAmmo'
const MOVE = 'EngineForce MaxWalkSpeed Mass MaxAcceleration BrakingFrictionFactor BrakingFriction MaxEncumbranceMass CenterOfGravityHeight BrakeForce HandbrakeForce AirResistance RollingResistance DepthOffset'
function movementDefinition(chain, resolveRef) {
  const movement = {}
  for (const { data, def } of chain) {
    const ref = def.Properties?.CharacterMovement
    // Native vehicle movement templates often appear as CharMoveComp without a serialized pointer.
    const e = ref ? entryOf(ref, data, resolveRef) : data.find(e => e.Name === 'CharMoveComp' && e.Type?.endsWith('MovementComponent') && nameOf(e.Outer) === def.Name)
    if (e?.Type?.endsWith('MovementComponent')) Object.assign(movement, pick(e.Properties, MOVE))
  }
  return maybe(movement)
}
function shipDefinition(chain, movement) {
  const fields = `SubmergedViewableDistance SubmergedElectricityPerSecond ZeroElectricityEngineThrustMultiplier MinCrushDamageInterval
   MaxCrushDamageInterval CrushDamageIntervalVariance DepthOffset bCanMoveUnderBridges`
  const p = selectedProps(chain, `${fields} Ballasts HatchState AlternateDamageRulesCodeNames SpawnPoints`)
  const out = pick(p, fields)
  if (out.depthOffset === undefined) set(out, 'depthOffset', movement?.depthOffset)
  if (Array.isArray(p.Ballasts)) out.ballasts = p.Ballasts.map(b => pick(b, 'Type FloodRate BlowRate BlowRateNoElectricity BlowElectricityCost FloodedMass'))
  set(out, 'hatchState', maybe(pick(p.HatchState, 'OpenAnimationDuration ClosedAnimationDuration')))
  set(out, 'alternateDamageRulesCodeNames', strings(p.AlternateDamageRulesCodeNames))
  set(out, 'spawnPointCategory', code(p.SpawnPoints?.Category))
  return maybe(out)
}
function aircraftDefinition(chain, resolveRef) {
  const fields = `DriverType bIsUsableFromVehicle bHasBombBayDoors bCanLowerGearWithBombBayDoorsOpen bCanFireWithLandingGearDown bCanFireWithBombBayDoorsClosed`
  const p = selectedProps(chain, `${fields} WeaponConfigs BombProjectileClass`)
  const out = pick(p, fields)
  if (Array.isArray(p.WeaponConfigs)) out.fixedWeapons = p.WeaponConfigs.flatMap(row => code(row?.WeaponCodeName)
    ? [pick(row, 'WeaponCodeName ConvergenceDistance MaxDeviation')] : [])
  set(out, 'payloadProjectile', projectile(p.BombProjectileClass, resolveRef))
  return maybe(out)
}

export function combatDefinitionDetails(data, { item, codeName, resolveRef, ammoData, vehicleData, shipData, airData, weaponData, mountData, grenadeData, meleeData } = {}) {
  const chain = layers(data, resolveRef)
  if (!chain.length) return {}
  const out = {}
  const owner = selectedProps(chain, 'ItemComponentClass')
  if (item?.itemType === 'vehicle') {
    const extra = pick(selectedProps(chain, VEHICLE_EXTRA), VEHICLE_EXTRA)
    const movement = movementDefinition(chain, resolveRef)
    const vehicleRowCodeName = lookup(vehicleData, codeName)?.[0]
    if (vehicleRowCodeName && vehicleRowCodeName !== codeName) extra.vehicleRowCodeName = vehicleRowCodeName
    if (lookup(shipData, codeName)) set(out, 'shipDefinition', shipDefinition(chain, movement))
    if (movement) {
      const { depthOffset, ...blueprintMovement } = movement
      set(extra, 'blueprintMovement', maybe(blueprintMovement))
    }
    set(out, 'vehicleDefinition', maybe(extra))
    if (lookup(airData, codeName)) set(out, 'aircraftDefinition', aircraftDefinition(chain, resolveRef))
  }
  if (item?.itemType !== 'item') {
    const seats = seatDetails(chain, resolveRef, mountData)
    if (seats.length) out.mountSeatDefinitions = seats
  }
  const component = owner.ItemComponentClass
  if (cooked(component)) {
    if (lookup(weaponData, codeName)) {
      const w = refProps(component, resolveRef, 'bRequiresOpenVehiclePlatform ProjectileClasses')
      const weapon = pick(w, 'bRequiresOpenVehiclePlatform')
      if (Array.isArray(w.ProjectileClasses)) {
        const projectiles = w.ProjectileClasses.flatMap((p, index) => {
          const parsed = projectile(p, resolveRef)
          return parsed ? [{ index, ...parsed }] : []
        })
        if (projectiles.length) weapon.projectiles = projectiles
      }
      set(out, 'weaponDefinition', maybe(weapon))
    }
    if (lookup(grenadeData, codeName)) {
      const g = refProps(component, resolveRef, 'GrenadeClass ThrowingStabilityInfo')
      const outG = grenadeExtras(g.GrenadeClass, resolveRef) ?? {}
      const stability = g.ThrowingStabilityInfo
      set(outG, 'throwingStability', maybe(pick({ ...stability, YawPenaltyPct: stability?.YawPeneltyPct,
        DistancePenaltyPct: stability?.DistancePeneltyPct, DistanceForMaxPenalty: stability?.DistanceForMaxPenelty },
      'MaxApexHalfAngle BaselineApexHalfAngle YawSettleTime YawPenaltyPct DistancePenaltyPct DistanceForMaxPenalty')))
      set(out, 'grenadeDefinition', maybe(outG))
    }
    if (lookup(meleeData, codeName)) {
      const fields = 'ChargeUpTime QuickClickTime'
      const types = keys('DefaultImpactEffectClass ChargedImpactEffectClass BlockedImpactEffectClass')
      const p = refProps(component, resolveRef, [...keys(fields), ...types])
      const melee = pick(p, fields)
      for (const key of types) set(melee, lower(key.replace('EffectClass', 'Force')), effect(p[key], resolveRef))
      set(out, 'meleeDefinition', maybe(melee))
    }
  }
  const ammo = lookup(ammoData, codeName)?.[1]
  if (ammo) {
    const extra = refProps(component, resolveRef, 'DeployDuration DeployCodeName')
    const fields = pick(extra, 'DeployDuration DeployCodeName')
    set(fields, 'damageTypeCodeName', classKey(ammo.DamageType))
    set(out, 'ammoDefinition', maybe(fields))
  }
  return out
}
