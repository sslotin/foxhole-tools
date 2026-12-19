import { describe, expect, it } from 'vitest'
import { structureDetails } from './structure-details.mjs'
import { vehicleArmaments } from './vehicle-armaments.mjs'

const root = 'War/Content/Blueprints/Vehicles'
const native = name => ({ ObjectName: `Class'${name}'`, ObjectPath: '/Script/War' })

function blueprint(name, { parent, defaults, seats = [], overrides = [], seatType = 'VehicleSeatComponent' } = {}) {
  const path = `${root}/${name}`
  const entries = []
  function add(type, Name, Properties, outer = '') {
    const ref = { ObjectName: `${type}'${outer}${Name}'`, ObjectPath: `${path}.${entries.length}` }
    entries.push({ Type: type, Name, Package: path, Properties })
    return ref
  }
  const bp = `${name}_C`
  const ref = add('BlueprintGeneratedClass', bp, {})
  const generated = entries[0]
  generated.SuperStruct = parent ?? native('Vehicle')
  generated.ClassDefaultObject = add(bp, `Default__${bp}`, defaults)
  const template = (name, properties) => add(seatType, `${name}_GEN_VARIABLE`, properties, `${bp}:`)
  if (seats.length) {
    const AllNodes = seats.map(([name, guid, properties], i) => add('SCS_Node', `SCS_Node_${i}`, {
      ComponentClass: native(seatType), ComponentTemplate: template(name, properties),
      InternalVariableName: name, VariableGuid: guid,
    }, `${bp}:SimpleConstructionScript_0.`))
    generated.Properties.SimpleConstructionScript = add('SimpleConstructionScript', 'SimpleConstructionScript_0', { AllNodes }, `${bp}:`)
  }
  if (overrides.length) {
    const Records = overrides.map(([name, guid, properties]) => ({
      ComponentClass: native(seatType), ComponentTemplate: template(name, properties),
      ComponentKey: { OwnerClass: parent, SCSVariableName: name, AssociatedGuid: guid },
    }))
    generated.Properties.InheritableComponentHandler = add('InheritableComponentHandler', 'InheritableComponentHandler', { Records }, `${bp}:`)
  }
  return { path, ref, entries }
}

function extract(bp, mountData, ...packages) {
  const resolveRef = ref => packages.find(p => p.path === ref.split('.')[0])?.entries ?? null
  return vehicleArmaments(bp.entries, { resolveRef, mountData })
}

it('uses only enabled, armed structure seats and their linked mount payloads', () => {
  const gun = blueprint('Gun', { defaults: { AmmoName: 'Shell', MultiAmmo: { CompatibleAmmoNames: ['Shell', 'Smoke'] } } })
  const base = blueprint('Battery', { seatType: 'StructureSeatComponent', seats: [
    ['Gunner', 'a', { MountCodeName: 'Gun', MountComponent: gun.ref }],
    ['Rotator', 'b', { MountCodeName: 'Rotate', MountComponent: gun.ref }],
    ['Disabled', 'c', { MountCodeName: 'Gun', MountComponent: gun.ref, bIsEnabled: false }],
    ['Unlinked', 'd', { MountCodeName: 'Gun' }],
  ] })
  const battery = blueprint('BatteryVariant', { parent: base.ref })
  const resolveRef = path => [base, gun].find(bp => bp.path === path.split('.')[0])?.entries
  const mountData = { Gun: { MaxAmmo: 1 }, Rotate: { MaxAmmo: 0 } }
  expect(structureDetails(battery.entries, { resolveRef, mountData, collectProperties: () => ({}) })).toEqual({
    armaments: [{ kind: 'mount', station: 'Gunner', mountCodeName: 'Gun', ammoCodeNames: ['Shell', 'Smoke'] }],
  })
  expect(vehicleArmaments(battery.entries, { resolveRef, mountData })).toEqual({})
})

describe('vehicleArmaments', () => {
  it('resolves class and component overrides without renumbering or conflating guns', () => {
    const topBase = blueprint('TopBase', { defaults: { MultiAmmo: { CompatibleAmmoNames: ['LightTankAmmo'] } } })
    const top = blueprint('Top', { parent: topBase.ref, defaults: { MultiAmmo: { AmmoSlotFilterAmounts: [35] } } })
    const hull = blueprint('Hull', { defaults: { AmmoName: 'ATAmmo' } })
    const loader = blueprint('Loader', { defaults: { AmmoName: 'ATAmmo' } })
    const tank = blueprint('TankBase', { defaults: { ItemHolderCapacity: 99 }, seats: [
      ['DriverSeat0', 'driver', {}], ['GunnerSeat1', 'top', { Index: 1 }],
      ['GunnerSeat2', 'hull', { Index: 2, MountCodeName: 'Hull', MountComponent: hull.ref }],
      ['LoaderSeat3', 'loader', { Index: 3, MountCodeName: 'Loader', MountComponent: loader.ref }],
      ['PassengerSeat4', 'spare', { Index: 4 }],
    ] })
    const child = blueprint('Tank', { parent: tank.ref, overrides: [
      ['GunnerSeat1', 'top', { MountCodeName: 'Top', MountComponent: top.ref }],
      ['PassengerSeat4', 'spare', { bIsEnabled: false }],
    ] })
    const result = extract(child, {
      top: { MaxAmmo: 1, MinDistance: 250, MaxDistance: 4000, MaxReachability: 9000, ReloadDuration: 5.5,
        FiringDuration: 2, MinYaw: -180, MaxYaw: 180, MaxHorizontalDeviation: 30 },
      Hull: { MaxAmmo: 2, MaxDistance: 3500, ReloadDuration: 5, FiringDuration: 1.5,
        MinYaw: -20, MaxYaw: 20, SecondaryAmmoCodeName: 'OtherAmmo' },
      Loader: { MaxAmmo: 0, ReloadDuration: 3 },
    }, topBase, top, hull, loader, tank)
    expect(result.armaments).toMatchObject([
      { station: 'GunnerSeat1', seatIndex: 1, ammoCodeNames: ['LightTankAmmo'], magazineSize: 1,
        reloadSeconds: 5.5, firingDurationSeconds: 2, minRangeMeters: 2.5, maxRangeMeters: 40,
        minYawDegrees: -180, maxYawDegrees: 180, maxHorizontalDeviationDegrees: 30 },
      { station: 'GunnerSeat2', seatIndex: 2, ammoCodeNames: ['ATAmmo'], secondaryAmmoCodeName: 'OtherAmmo',
        magazineSize: 2, reloadSeconds: 5, firingDurationSeconds: 1.5, maxRangeMeters: 35, minYawDegrees: -20, maxYawDegrees: 20 },
    ])
    expect(result.armaments[0]).not.toHaveProperty('shotIntervalSeconds')
    expect(result.seatData.stations.map(s => s.station)).toEqual(['DriverSeat0', 'GunnerSeat1', 'GunnerSeat2', 'LoaderSeat3'])
    expect(result.seatData).toMatchObject({ crewStations: 4, passengerSeats: 0 })
  })

  it('reports only documented seats if an ancestor is unavailable', () => {
    const missing = blueprint('Missing')
    const boat = blueprint('Boat', { parent: missing.ref, defaults: { ItemHolderCapacity: 23, PassengerArea: {} }, seats: [
      ['DriverSeat0', 'driver', {}], ['PassengerSeat1', 'pass', { Index: 1 }], ['CenterSeat', 'unknown', { Index: 2 }],
      ['GunnerSeat3', 'override', { Index: 3, bOverrideAsPassenger: true }],
    ] })
    const result = extract(boat, {})
    expect(result).not.toHaveProperty('armaments')
    expect(result).not.toHaveProperty('crew')
    expect(result).not.toHaveProperty('passengers')
    expect(result.seatData).toMatchObject({ crewStations: 1, passengerSeats: 2, unclassifiedSeats: 1, incomplete: true })
    expect(result.seatData.stations).toHaveLength(4)
    expect(extract(blueprint('Unseated', { defaults: { ItemHolderCapacity: 23 } }), {})).toEqual({})
  })

  it('reports modular alternatives individually rather than as integrated guns', () => {
    const tripodMount = blueprint('Tripod', { defaults: { MultiAmmo: { CompatibleAmmoNames: ['HEAmmo', 'SmokeAmmo'] } } })
    const modular = blueprint('HalfTrack', { seats: [['GunnerSeat2', 'modular', { Index: 2, ModularMounts: { Entries: [
      { ItemCodeName: 'Launcher', CodeName: 'LauncherMount', Component: tripodMount.ref },
      { ItemCodeName: 'Other', CodeName: 'OtherMount' },
    ] } }]] })
    const result = extract(modular, { LauncherMount: { MaxAmmo: 4, ReloadDuration: 3 }, OtherMount: { MaxAmmo: 10 } }, tripodMount)
    expect(result.armaments).toEqual([
      { kind: 'modular', station: 'GunnerSeat2', seatIndex: 2, itemCodeName: 'Launcher', mountCodeName: 'LauncherMount',
        ammoCodeNames: ['HEAmmo', 'SmokeAmmo'], magazineSize: 4, reloadSeconds: 3 },
      { kind: 'modular', station: 'GunnerSeat2', seatIndex: 2, itemCodeName: 'Other', mountCodeName: 'OtherMount', magazineSize: 10 },
    ])
    expect(result.seatData.crewStations).toBe(1)
  })

  it('joins explicit aircraft weapon configs but does not duplicate the pilot umbrella mount', () => {
    const fighter = blueprint('Fighter', {
      defaults: { WeaponConfigs: [
        { WeaponCodeName: 'HMG', AmmoCodeName: 'AircraftAmmo', DisplayName: { SourceString: 'Machine Gun' }, FiringRate: 0.2, ConvergenceDistance: 7500 },
        { WeaponCodeName: 'Cannon', AmmoCodeName: 'ATRifleAmmo', FiringRate: 0.8, ConvergenceDistance: 8000 },
      ] },
      seats: [['DriverSeat0', 'pilot', { MountCodeName: 'Pilot' }]],
    })
    const result = extract(fighter, { Pilot: { MaxAmmo: 50 }, HMG: { MaxAmmo: 50, MaxDistance: 5000, ReloadDuration: 5 }, Cannon: { MaxAmmo: 20 } })
    expect(result.armaments).toMatchObject([
      { kind: 'fixed', mountCodeName: 'HMG', weaponName: 'Machine Gun', ammoCodeNames: ['AircraftAmmo'], shotIntervalSeconds: 0.2, maxRangeMeters: 50, magazineSize: 50, reloadSeconds: 5 },
      { kind: 'fixed', mountCodeName: 'Cannon', ammoCodeNames: ['ATRifleAmmo'], shotIntervalSeconds: 0.8, magazineSize: 20 },
    ])
    expect(result.armaments[1]).not.toHaveProperty('maxRangeMeters')
  })

  it('resolves external reload by the enabled engineer’s target index and ammo, not by mount or firing duration', () => {
    const mountBase = blueprint('ExternalGunner', { defaults: { bRequiresExternalReload: true, AmmoName: 'HeavyAmmo' } })
    const mount = blueprint('RocketGunner', { parent: mountBase.ref, defaults: { AmmoPerReloadOverride: 4, bAllowMultiBarrelReload: false } })
    const engineer = blueprint('Engineer', { parent: native('TankEngineerComponent'), defaults: {
      TargetMountIndex: 2, CompatibleAmmoNames: ['heavyammo'], 'ActivityStateInfos[4]': { Duration: 6 },
    } })
    const distractor = blueprint('OtherEngineer', { parent: native('TankEngineerComponent'), defaults: {
      TargetMountIndex: 2, CompatibleAmmoNames: ['OtherAmmo'], 'ActivityStateInfos[4]': { Duration: 99 },
    } })
    const tank = blueprint('TankWithEngineer', { seats: [
      ['GunnerSeat2', 'gun', { Index: 2, MountCodeName: 'Rocket', MountComponent: mount.ref }],
      ['EngineerSeat3', 'loader', { Index: 3, MountComponent: engineer.ref }],
      ['EngineerSeat4', 'spare', { Index: 4, MountComponent: engineer.ref, bIsEnabled: false }],
      ['EngineerSeat5', 'other', { Index: 5, MountComponent: distractor.ref }],
    ] })
    const stats = { Rocket: { MaxAmmo: 4, ReloadDuration: 5.5, FiringDuration: 2 } }
    const result = extract(tank, stats, mount, mountBase, engineer, distractor)
    expect(result.armaments).toHaveLength(1)
    expect(result.armaments[0]).toMatchObject({ requiresExternalReload: true, ammoPerReloadOverride: 4,
      allowsMultiBarrelReload: false, reloadSeconds: 6, mountReloadSeconds: 5.5, firingDurationSeconds: 2 })
    expect(result.armaments[0]).not.toHaveProperty('externalReloadUnresolved')
    const twoLoaders = blueprint('TwoLoaders', { parent: tank.ref, overrides: [
      ['EngineerSeat4', 'spare', { bIsEnabled: true }],
    ] })
    expect(extract(twoLoaders, stats, tank, mount, mountBase, engineer, distractor).armaments[0].reloadSeconds).toBe(6)
    const otherTiming = blueprint('DifferentEngineer', { parent: engineer.ref, defaults: {
      'ActivityStateInfos[4]': { Duration: 8 },
    } })
    const ambiguous = blueprint('DifferentLoaders', { parent: twoLoaders.ref, overrides: [
      ['EngineerSeat4', 'spare', { MountComponent: otherTiming.ref }],
    ] })
    const unresolved = extract(ambiguous, stats, twoLoaders, tank, mount, mountBase, engineer, distractor, otherTiming).armaments[0]
    expect(unresolved).toMatchObject({ externalReloadUnresolved: true, mountReloadSeconds: 5.5 })
    expect(unresolved).not.toHaveProperty('reloadSeconds')
  })

  it('does not present a mount row, montage or repair activity as an external reload duration', () => {
    const mount = blueprint('ExternalOnly', { defaults: { bOnlyExternalReload: true, AmmoName: 'Ammo' } })
    const engineer = blueprint('Engineer', { parent: native('TankEngineerComponent'), defaults: {
      TargetMountIndex: 1, CompatibleAmmoNames: ['Ammo'],
      'ActivityStateInfos[4]': { ActivityMontage: { ObjectPath: 'ReloadMontage.0' } },
      'ActivityStateInfos[49]': { Duration: 3 },
    } })
    const boat = blueprint('Boat', { seats: [
      ['GunnerSeat1', 'gun', { Index: 1, MountCodeName: 'Gun', MountComponent: mount.ref }],
      ['EngineerSeat2', 'reload', { Index: 2, MountCodeName: 'Engineer', MountComponent: engineer.ref }],
    ] })
    const result = extract(boat, { Gun: { MaxAmmo: 2, ReloadDuration: 13 }, Engineer: { MaxAmmo: 0, ReloadDuration: 6 } }, mount, engineer)
    expect(result.armaments[0]).toMatchObject({ onlyExternalReload: true, externalReloadUnresolved: true, mountReloadSeconds: 13 })
    expect(result.armaments[0]).not.toHaveProperty('reloadSeconds')
  })

  it('associates explicit payload capacity and release cooldown with the actual station', () => {
    const release = blueprint('Release', { defaults: { AmmoName: 'TorpedoAmmo' } })
    const plane = blueprint('Torpedo', { defaults: {
      BombProjectileClass: { ObjectPath: `${root}/TorpedoProjectile.0` }, BomberSeatIndex: 0,
      MaxBombAmmoCount: 2, DriverBombCooldownOverride: 8,
    }, seats: [
      ['DriverSeat0', 'driver', { MountCodeName: 'DriverMount', MountComponent: release.ref }],
      ['PassengerSeat1', 'other', { Index: 1 }],
    ] })
    const result = extract(plane, { DriverMount: { MaxAmmo: 0, ReloadDuration: 6 } }, release)
    expect(result.armaments).toEqual([{
      kind: 'payload', station: 'DriverSeat0', seatIndex: 0, mountCodeName: 'DriverMount',
      ammoCodeNames: ['TorpedoAmmo'], payloadCapacity: 2, releaseCooldownSeconds: 8, reloadSeconds: 6,
    }])
  })
})
