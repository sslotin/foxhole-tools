import enums from './overrides/game-enums.json' with { type: 'json' }

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const props = entry => entry?.Properties ?? {}
const objectName = ref => ref?.ObjectName?.split("'")[1]?.split(/[:.]/).at(-1)
const packagePath = ref => ref?.ObjectPath?.split('.')[0]
const nativeRef = ref => ref?.ObjectPath?.startsWith('/Script/')
const code = value => typeof value === 'string' && value && value !== 'None' && value
const nameText = value => value?.SourceString || value?.LocalizedString
const positive = value => Number.isFinite(value) && value > 0
const classOf = data => data.find(e => e.Type === 'BlueprintGeneratedClass' && e.ClassDefaultObject)

// A cooked component override is a delta, not another seat. Struct members can
// also be deltas, but references and arrays replace the inherited value.
function overlay(base, delta) {
  const result = { ...base }
  for (const [key, value] of Object.entries(delta)) {
    const previous = result[key]
    result[key] = isObject(value) && isObject(previous) && !('ObjectPath' in value) && !('ObjectPath' in previous)
      ? overlay(previous, value) : value
  }
  return result
}

function reader(resolveRef) {
  const packages = new Map()
  function pkg(ref, local) {
    const path = packagePath(ref)
    if (!path || nativeRef(ref)) return null
    if (local.some(e => e.Package === path || packagePath(e.Outer) === path)) return local
    if (!packages.has(path)) packages.set(path, resolveRef?.(ref.ObjectPath) ?? null)
    return packages.get(path)
  }
  function deref(ref, local) {
    const data = pkg(ref, local)
    if (!data) return null
    const suffix = ref.ObjectPath.split('.').at(-1)
    const name = objectName(ref) || suffix
    const indexed = /^\d+$/.test(suffix) ? data[Number(suffix)] : null
    const entry = indexed?.Name === name ? indexed : data.find(e => e.Name === name)
    return entry ? { entry, data } : null
  }
  function chain(start, data) {
    const classes = []
    const visited = new Set()
    let bp = start, missingParent = false
    while (bp && !visited.has(bp)) {
      visited.add(bp)
      classes.unshift({ bp, data })
      const ref = bp.SuperStruct ?? bp.Super
      if (!ref?.ObjectPath || nativeRef(ref)) break
      const parent = deref(ref, data)
      if (parent?.entry.Type !== 'BlueprintGeneratedClass' || visited.has(parent.entry)) {
        missingParent = true
        break
      }
      ;({ entry: bp, data } = parent)
    }
    return { classes, missingParent }
  }
  function defaults(bp, data) {
    return props(deref(bp.ClassDefaultObject, data)?.entry ?? data.find(e => e.Name === `Default__${bp.Name}`))
  }
  function componentDetails(ref, local) {
    const found = deref(ref, local)
    if (!found) return { properties: {} }
    if (found.entry.Type !== 'BlueprintGeneratedClass') return { properties: props(found.entry), nativeClass: found.entry.Type }
    const { classes } = chain(found.entry, found.data)
    const base = classes[0]?.bp
    const parent = base?.SuperStruct ?? base?.Super
    return {
      properties: classes.reduce((out, { bp, data }) => overlay(out, defaults(bp, data)), {}),
      nativeClass: nativeRef(parent) ? objectName(parent) : undefined,
    }
  }
  return { deref, chain, defaults, componentDetails }
}

function stationRole(seat, armed) {
  const p = seat.properties
  if (p.bOverrideAsPassenger === true) return 'passenger'
  const operator = /(?:driv(?:er|eseat)|pilot|gunner|commander|engineer|loader|spotter|bomber|sensorop|sonar|div(?:e|ing)officer|ballast|periscope|catapult|crane|manager|fireman)/i
  if (armed || operator.test(seat.name)) return 'crew'
  if (/passenger|rearseat/i.test(seat.name)) return 'passenger'
  if (operator.test(p.TriggerName ?? '')) return 'crew'
  return 'unclassified'
}

function mountStats(row) {
  const result = {}
  for (const [from, to] of [
    ['MaxAmmo', 'magazineSize'], ['ReloadDuration', 'reloadSeconds'], ['FiringDuration', 'firingDurationSeconds'],
    ['MinYaw', 'minYawDegrees'], ['MaxYaw', 'maxYawDegrees'], ['YawOffset', 'yawOffsetDegrees'],
    ['MinPitch', 'minPitchDegrees'], ['MaxPitch', 'maxPitchDegrees'],
    ['MaxHorizontalDeviation', 'maxHorizontalDeviationDegrees'],
  ]) if (Number.isFinite(row[from])) result[to] = row[from]
  // The mount table uses Unreal centimeters; MaxReachability and convergence
  // distance are separate properties, not substitutes for missing limits.
  if (positive(row.MaxDistance)) {
    result.maxRangeMeters = row.MaxDistance / 100
    if (Number.isFinite(row.MinDistance) && row.MinDistance >= 0) result.minRangeMeters = row.MinDistance / 100
  }
  return result
}

function ammoCodes(component) {
  const list = component.MultiAmmo?.CompatibleAmmoNames ?? component.CompatibleAmmoNames
  return [...new Set([...(Array.isArray(list) ? list : []), component.AmmoName, component.AmmoCodeName].filter(code))]
}

function armamentAmmo(component, row) {
  const ammoCodeNames = ammoCodes(component)
  const secondaryAmmoCodeName = code(row.SecondaryAmmoCodeName)
  return {
    ...(ammoCodeNames.length ? { ammoCodeNames } : {}),
    ...(secondaryAmmoCodeName && !ammoCodeNames.includes(secondaryAmmoCodeName) ? { secondaryAmmoCodeName } : {}),
  }
}

function reloadStats(component) {
  const out = {}
  for (const [from, to] of [
    ['bRequiresExternalReload', 'requiresExternalReload'], ['bOnlyExternalReload', 'onlyExternalReload'],
    ['bAllowMultiBarrelReload', 'allowsMultiBarrelReload'],
  ]) if (typeof component[from] === 'boolean') out[to] = component[from]
  if (Number.isInteger(component.AmmoPerReloadOverride) && component.AmmoPerReloadOverride > 0) {
    out.ammoPerReloadOverride = component.AmmoPerReloadOverride
  }
  return out
}

function applyExternalReload(armament, reloaders, complete) {
  if (!armament.requiresExternalReload && !armament.onlyExternalReload) return
  if (Number.isFinite(armament.reloadSeconds)) armament.mountReloadSeconds = armament.reloadSeconds
  delete armament.reloadSeconds
  const matches = complete && Number.isInteger(armament.seatIndex) ? reloaders.filter(reloader =>
    reloader.target === armament.seatIndex && armament.ammoCodeNames?.some(
      ammo => reloader.ammo.has(ammo.toLowerCase()),
    ),
  ) : []
  const duration = matches[0]?.duration
  if (positive(duration) && matches.every(reloader => reloader.duration === duration)) armament.reloadSeconds = duration
  else armament.externalReloadUnresolved = true
}

function mountedSeats(data, { resolveRef, mountData = {} }, seatType) {
  const isSeat = ref => ref?.ObjectName?.includes(`'${seatType}'`) || ref?.ObjectName?.startsWith(`${seatType}'`)
  const root = Array.isArray(data) && (classOf(data) ?? data.find(e => e.Type === 'BlueprintGeneratedClass'))
  if (!root) return null
  const { deref, chain, defaults, componentDetails } = reader(resolveRef)
  const { classes, missingParent } = chain(root, data)
  const mountRows = new Map(Object.entries(mountData).map(([key, row]) => [key.toLowerCase(), row]))
  const lookup = key => key ? mountRows.get(key.toLowerCase()) ?? {} : {}
  const seats = new Map()
  let vehicle = {}, incomplete = missingParent
  for (const { bp, data: pkg } of classes) {
    vehicle = overlay(vehicle, defaults(bp, pkg))
    const add = (key, name, ref) => {
      const found = deref(ref, pkg)
      if (found?.entry.Type !== seatType) {
        incomplete = true
        return
      }
      const prior = seats.get(key)
      seats.set(key, { name, layers: [...(prior?.layers ?? []), found], properties: overlay(prior?.properties, props(found.entry)) })
    }
    const scsRef = props(bp).SimpleConstructionScript
    const scs = deref(scsRef, pkg)?.entry
    if (scsRef?.ObjectPath && !scs) incomplete = true
    for (const ref of props(scs).AllNodes ?? props(scs).RootNodes ?? []) {
      const node = deref(ref, pkg)?.entry
      if (!node) { incomplete = true; continue }
      const { ComponentTemplate, ComponentClass, InternalVariableName, VariableGuid } = props(node)
      if (!isSeat(ComponentClass) && !isSeat(ComponentTemplate)) continue
      const name = InternalVariableName ?? objectName(ComponentTemplate)?.replace(/_GEN_VARIABLE$/, '')
      if (name) add(VariableGuid || `${bp.Name}:${name}`, name, ComponentTemplate)
    }
    const handlerRef = props(bp).InheritableComponentHandler
    const handler = deref(handlerRef, pkg)?.entry
    if (handlerRef?.ObjectPath && !handler) incomplete = true
    for (const record of props(handler).Records ?? []) {
      if (!isSeat(record.ComponentClass) && !isSeat(record.ComponentTemplate)) continue
      const { AssociatedGuid, SCSVariableName, OwnerClass } = record.ComponentKey ?? {}
      if (!SCSVariableName) { incomplete = true; continue }
      const key = AssociatedGuid || `${objectName(OwnerClass)}:${SCSVariableName}`
      if (!seats.has(key)) incomplete = true
      add(key, SCSVariableName, record.ComponentTemplate)
    }
  }
  return { seats, vehicle, incomplete, lookup, componentDetails }
}

// Only a live, armed structure seat establishes a supply link. AI attack
// definitions, inventory filters and auxiliary seats are not ammunition users.
export function structureArmaments(data, dependencies) {
  const mounts = mountedSeats(data, dependencies, 'StructureSeatComponent')
  if (!mounts) return []
  const armaments = []
  for (const seat of mounts.seats.values()) {
    const { MountCodeName, MountComponent, bIsEnabled } = seat.properties
    const row = mounts.lookup(code(MountCodeName))
    if (bIsEnabled === false || !positive(row.MaxAmmo)) continue
    const layer = [...seat.layers].reverse().find(({ entry }) => Object.hasOwn(props(entry), 'MountComponent'))
    const { properties } = mounts.componentDetails(MountComponent, layer?.data ?? data)
    const ammo = armamentAmmo(properties, row)
    if (ammo.ammoCodeNames) armaments.push({ kind: 'mount', station: seat.name, mountCodeName: MountCodeName, ...ammo })
  }
  return armaments
}

/** Extract documented BP stations and their weapons, not runtime crew size or open-deck capacity. */
export function vehicleArmaments(data, dependencies = {}) {
  const mounts = mountedSeats(data, dependencies, 'VehicleSeatComponent')
  if (!mounts) return {}
  const { seats, vehicle, incomplete, lookup, componentDetails } = mounts
  const armaments = [], stations = [], reloaders = []
  const configs = Array.isArray(vehicle.WeaponConfigs) ? vehicle.WeaponConfigs.filter(w => code(w?.WeaponCodeName)) : []
  const payload = code(vehicle.BombProjectileClass?.ObjectPath) && Number.isInteger(vehicle.BomberSeatIndex)
  let payloadLinked = false
  for (const seat of seats.values()) {
    const p = seat.properties
    if (p.bIsEnabled === false) continue
    // Index 0 is the native default (driver); only report it where the seat's
    // role/name establishes the slot. Unknown indices are not filled from order.
    const index = Number.isInteger(p.Index) ? p.Index : /^(?:Driver|DriveSeat)(?:Seat)?0?$/i.test(seat.name) ? 0 : undefined
    const carrier = payload && index === vehicle.BomberSeatIndex
    const refLayer = [...seat.layers].reverse().find(({ entry }) => Object.hasOwn(props(entry), 'MountComponent'))
    const { properties: component, nativeClass } = componentDetails(p.MountComponent, refLayer?.data ?? data)
    // TankEngineerComponent names the seat it reloads independently of its own seat.
    if (nativeClass === 'TankEngineerComponent' && Number.isInteger(component.TargetMountIndex)) {
      const state = enums.ECharacterActivityState.Reloading
      const activity = component[`ActivityStateInfos[${state}]`] ?? component.ActivityStateInfos?.[state]
      reloaders.push({ target: component.TargetMountIndex, duration: activity?.Duration,
        ammo: new Set(ammoCodes(component).map(codeName => codeName.toLowerCase())) })
    }
    const mountCodeName = code(p.MountCodeName) || undefined
    const row = lookup(mountCodeName)
    const ammo = armamentAmmo(component, row)
    const modular = Array.isArray(p.ModularMounts?.Entries) ? p.ModularMounts.Entries : []
    // Loader and engineer components can also declare ammo, but their rows
    // have zero capacity. Pilot umbrella mounts may repeat the gun's capacity:
    // use each explicit WeaponConfig below instead of that duplicate.
    const pilotUmbrella = index === 0 && configs.length
    const armed = !!(carrier || (!pilotUmbrella && nativeClass !== 'TankEngineerComponent' && (positive(row.MaxAmmo) ||
      (row.MaxAmmo === undefined && (ammo.ammoCodeNames || ammo.secondaryAmmoCodeName)))))
    const attribution = { station: seat.name, ...(index !== undefined ? { seatIndex: index } : {}) }
    const stationName = nameText(component.DisplayName)
    if (armed) {
      const stats = mountStats(row)
      if (carrier && positive(vehicle.MaxBombAmmoCount)) delete stats.magazineSize
      if (carrier) payloadLinked = true
      armaments.push({ kind: carrier ? 'payload' : 'mount', ...attribution,
        ...(mountCodeName ? { mountCodeName } : {}), ...(stationName ? { stationName } : {}),
        ...ammo, ...stats, ...reloadStats(component),
        ...(carrier && positive(vehicle.MaxBombAmmoCount) ? { payloadCapacity: vehicle.MaxBombAmmoCount } : {}),
        ...(carrier && positive(vehicle.DriverBombCooldownOverride) ? { releaseCooldownSeconds: vehicle.DriverBombCooldownOverride } : {}),
      })
    }
    for (const option of modular) {
      const itemCodeName = code(option.ItemCodeName), optionCode = code(option.CodeName)
      if (!itemCodeName || !optionCode) continue
      const m = lookup(optionCode)
      const optionsLayer = [...seat.layers].reverse().find(({ entry }) => Object.hasOwn(props(entry), 'ModularMounts'))
      const { properties: optionComponent } = componentDetails(option.Component, optionsLayer?.data ?? data)
      armaments.push({ kind: 'modular', ...attribution, itemCodeName, mountCodeName: optionCode,
        ...armamentAmmo(optionComponent, m), ...mountStats(m), ...reloadStats(optionComponent) })
    }
    stations.push({ ...attribution, role: stationRole(seat, armed || !!modular.length) })
  }
  for (const w of configs) {
    const mountCodeName = w.WeaponCodeName
    const row = lookup(mountCodeName)
    const weaponName = nameText(w.DisplayName)
    armaments.push({ kind: 'fixed', mountCodeName,
      ...(weaponName && !/^TBD\b/i.test(weaponName) ? { weaponName } : {}),
      ...armamentAmmo(w, row), ...mountStats(row), ...reloadStats(w),
      // Aircraft WeaponConfigs.FiringRate is a shot interval, unlike the mount
      // table's FiringDuration (an action time, not an RPM field).
      ...(positive(w.FiringRate) ? { shotIntervalSeconds: w.FiringRate } : {}),
    })
  }
  if (payload && !payloadLinked && (positive(vehicle.MaxBombAmmoCount) || positive(vehicle.DriverBombCooldownOverride))) {
    armaments.push({ kind: 'payload', seatIndex: vehicle.BomberSeatIndex,
      ...(positive(vehicle.MaxBombAmmoCount) ? { payloadCapacity: vehicle.MaxBombAmmoCount } : {}),
      ...(positive(vehicle.DriverBombCooldownOverride) ? { releaseCooldownSeconds: vehicle.DriverBombCooldownOverride } : {}),
    })
  }
  const order = (a, b) => (a.seatIndex ?? Infinity) - (b.seatIndex ?? Infinity) || (a.station ?? '').localeCompare(b.station ?? '')
  for (const armament of armaments) applyExternalReload(armament, reloaders, !incomplete)
  armaments.sort(order)
  stations.sort(order)
  const count = role => stations.filter(s => s.role === role).length
  return {
    ...(armaments.length ? { armaments } : {}),
    ...(stations.length ? { seatData: {
      stations, crewStations: count('crew'), passengerSeats: count('passenger'), unclassifiedSeats: count('unclassified'),
      ...(incomplete ? { incomplete: true } : {}),
    } } : {}),
  }
}
