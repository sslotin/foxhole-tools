import { describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { combatDefinitions, combatDefinitionDetails } from './combat-definitions.mjs'

const ROOT = 'War/Content/Blueprints/'
const ref = (path, type, name, i = 0) => ({ ObjectPath: `${ROOT}${path}.${i}`, ObjectName: `${type}'${name}'` })
const blueprint = (name, Properties, entries = [], classFields = {}) => [
  { Type: 'BlueprintGeneratedClass', Name: `${name}_C`, ...classFields },
  { Name: `Default__${name}_C`, Type: `${name}_C`, Properties },
  ...entries,
]
const fixture = sources => {
  const resolveRef = p => sources[p.split('.')[0].slice(ROOT.length)]
  return { resolveRef }
}

// Synthetic cooked assets, written only to the project scratch directory.
function withRoot(sources, fn) {
  mkdirSync('tmp', { recursive: true })
  const root = mkdtempSync('tmp/combat-definitions-')
  try {
    for (const [file, contents] of Object.entries(sources)) {
      mkdirSync(join(root, file.split('/').slice(0, -1).join('/')), { recursive: true })
      writeFileSync(join(root, `${file}.json`), JSON.stringify(contents))
    }
    return fn({ blueprintsRoot: root, ...fixture(sources) })
  } finally { rmSync(root, { force: true, recursive: true }) }
}

describe('public combat definitions', () => {
  it('uses the game subsystem names and retains unbound rows, typed zero/false, and missing slots', () => {
    const damage = {
      'DamageTypes/BPAlphaDamageType': blueprint('BPAlphaDamageType', { DisplayName: { SourceString: 'Alpha' },
        Type: 'EDamageType::Alpha', VehicleSubsystemDisableMultipliers: 0, 'VehicleSubsystemDisableMultipliers[2]': 3,
        bApplyDamageFalloff: false, LeakChanceMultiplier: '0.5', Miscellaneous: 'unused' }),
    }
    withRoot(damage, env => {
      const out = combatDefinitions({ ...env,
        ammoData: {
          OnlyInTable: { Damage: 0, DamageType: ref('DamageTypes/BPAlphaDamageType', 'BlueprintGeneratedClass', 'BPAlphaDamageType_C') },
          Native: { Damage: 1, DamageType: { ObjectPath: '/Script/War', ObjectName: "Class'NativeDamageType'" } },
        },
        vehicleData: { Unbound: { MaxHealth: 0, bHasTierUpgrades: false, VehicleSubsystemDisableChances: [0, 0.3],
          'VehicleSubsystemDisableChances[2]': 0.5, 'VehicleSubsystemRepairCost[4]': 10 } },
        mountData: { UnboundMount: { FiringConeInfo: { StabilityFloorFromMovement: 0, BadField: 7 }, MaxAmmo: 0 } },
      })
      expect(out.damageTypes.AlphaDamageType).toEqual({ displayName: 'Alpha', type: 'EDamageType::Alpha', applyDamageFalloff: false,
        subsystemDisableMultipliers: { track: 0, turret: 3 } })
      expect(out.vehicles.Unbound).toEqual({ maxHealth: 0, hasTierUpgrades: false,
        subsystemDisableChances: { track: 0, fuelTank: 0.3, turret: 0.5 }, subsystemRepairCosts: { turret3: 10 } })
      expect(out.ammo.OnlyInTable).toEqual({ damage: 0, damageTypeCodeName: 'AlphaDamageType' })
      expect(out.ammo.Native).toEqual({ damage: 1, nativeDamageType: 'NativeDamageType' })
      expect(out.mountPoints.UnboundMount).toEqual({ maxAmmo: 0, firingCone: { stabilityFloorFromMovement: 0 } })
    })
  })

  it('resolves inherited structure seats by GUID and normalizes owners, base templates, and mount CDOs separately', () => {
    const p = 'Structures/Base', c = 'Structures/Derived', m = 'Structures/Mount'
    const base = blueprint('Base', {}, [
      { Name: 'SCS', Properties: { AllNodes: [ref(p, 'SCS_Node', 'Node', 3)] } },
      { Name: 'Node', Properties: { VariableGuid: 'GUID', InternalVariableName: 'Station', ComponentTemplate: ref(p, 'StructureSeatComponent', 'Seat', 4) } },
      { Type: 'StructureSeatComponent', Name: 'Seat', Properties: { MountCodeName: 'Mortar', bIsWoundable: true, bIsExposed: false,
        Index: 0, MountComponent: ref(m, 'BlueprintGeneratedClass', 'Mount_C') } },
    ], { Properties: { SimpleConstructionScript: ref(p, 'SimpleConstructionScript', 'SCS', 2) } })
    const derived = blueprint('Derived', { CodeName: 'Derived' }, [
      { Name: 'Handler', Properties: { Records: [{ ComponentKey: { AssociatedGuid: 'GUID', SCSVariableName: 'Station' }, ComponentTemplate: ref(c, 'StructureSeatComponent', 'SeatOverride', 3) }] } },
      { Type: 'StructureSeatComponent', Name: 'SeatOverride', Properties: { bIsWoundable: false, bCanFireWeapon: true } },
    ], { SuperStruct: ref(p, 'BlueprintGeneratedClass', 'Base_C'), Properties: { InheritableComponentHandler: ref(c, 'InheritableComponentHandler', 'Handler', 2) } })
    const mount = blueprint('Mount', { DisplayName: { SourceString: 'Mortar station' }, MultiAmmo: { CompatibleAmmoNames: ['AmmoA'], AmmoSlotFilterAmounts: [0] },
      'ActivityStateInfos[3]': { Duration: 0.5, IsLooping: false }, DamageDelay: 0 })
    withRoot({ [p]: base, [c]: derived, [m]: mount }, env => {
      const options = { ...env, mountData: { MORTAR: {} } }
      const global = combatDefinitions(options)
      const key = `${ROOT}${m}#Mount_C`
      const expected = { station: 'Station', mountCodeName: 'Mortar', mountRowCodeName: 'MORTAR', index: 0, canFireWeapon: true,
        isWoundable: false, isExposed: false, mountComponentKey: key }
      expect(global.mountSeats.Derived[c]).toEqual([expected])
      expect(global.mountSeatTemplates[p][0].isWoundable).toBe(true)
      expect(global.mountComponents[key]).toEqual({ componentClass: 'Mount', damageDelay: 0, displayName: 'Mortar station',
        compatibleAmmoNames: ['AmmoA'], ammoSlotFilterAmounts: [0], activities: { firing: { duration: 0.5, isLooping: false } } })
      expect(combatDefinitionDetails(derived, { ...options, codeName: 'Derived', item: { itemType: 'structure' } })).toEqual({ mountSeatDefinitions: [expected] })
    })
  })

  it('joins a grenade through explicit component references and keeps gas, impulse, and projectile fuse separate', () => {
    const p = 'Items/BPProjectile', c = 'Items/BPComponent', e = 'Items/BPForce', g = 'Items/BPVolume'
    const owner = blueprint('Pickup', { ItemComponentClass: ref(c, 'BlueprintGeneratedClass', 'BPComponent_C') })
    const { resolveRef } = fixture({
      [c]: blueprint('BPComponent', { GrenadeClass: ref(p, 'BlueprintGeneratedClass', 'BPProjectile_C'), ThrowingStabilityInfo: { YawPeneltyPct: 0 } }),
      [p]: blueprint('BPProjectile', { ExplosiveCodeName: 'Grenade', FuseTimer: 4, bImpactsWater: false,
        ExplosionTemplate: ref(e, 'BlueprintGeneratedClass', 'BPForce_C'), PainVolumeTemplate: ref(g, 'BlueprintGeneratedClass', 'BPVolume_C'),
        CollisionComp: ref(p, 'SphereComponent', 'Collider', 2) }, [{ Type: 'SphereComponent', Name: 'Collider', Properties: { SphereRadius: 2 } }]),
      [e]: blueprint('BPForce', {}, [{ Type: 'RadialForceComponent', Name: 'Force', Outer: ref(e, 'BlueprintGeneratedClass', 'BPForce_C'),
        Properties: { Radius: 10, ImpulseStrength: 20, ObjectTypesToAffect: ['ObjectTypeQuery4'] } }]),
      [g]: blueprint('BPVolume', { Damage: 2, Radius: 5, InitialLifeSpan: 3 }),
    })
    const out = combatDefinitionDetails(owner, { resolveRef, codeName: 'Grenade', item: { itemType: 'item' }, grenadeData: { Grenade: { GrenadeFuseTimer: 3 } } })
    expect(out.grenadeDefinition).toEqual({ projectile: { projectileClass: 'Projectile', explosiveCodeName: 'Grenade', fuseTimer: 4, impactsWater: false, sphereRadius: 2 },
      gasVolume: { damage: 2, radius: 5, initialLifeSpan: 3 }, explosionForce: { radius: 10, impulseStrength: 20, objectTypesToAffect: ['ObjectTypeQuery4'] },
      throwingStability: { yawPenaltyPct: 0 } })
  })

  it('keeps ship caps and inherited aircraft control fields distinct from table values', () => {
    const ship = blueprint('Ship', { Ballasts: [{ Type: 'EBallastType::Main', FloodRate: 0.05, BlowRateNoElectricity: 0, FloodPercent: 0.1 }],
      bCanMoveUnderBridges: false, MaxCrushDamageInterval: 10, MinCrushDamageInterval: 15 })
    const air = blueprint('Air', { DriverType: 'EAirDriverType::Bomber', bCanFireWithLandingGearDown: false,
      WeaponConfigs: [{ WeaponCodeName: 'Cannon', ConvergenceDistance: 500, MaxDeviation: 0, ProjectileFX: 'not gameplay' }] })
    const env = fixture({})
    expect(combatDefinitionDetails(ship, { ...env, codeName: 'Ship', item: { itemType: 'vehicle' }, shipData: { Ship: {} } }).shipDefinition)
      .toEqual({ ballasts: [{ type: 'EBallastType::Main', floodRate: 0.05, blowRateNoElectricity: 0 }], canMoveUnderBridges: false, minCrushDamageInterval: 15, maxCrushDamageInterval: 10 })
    expect(combatDefinitionDetails(air, { ...env, codeName: 'Air', item: { itemType: 'vehicle' }, airData: { Air: {} } }).aircraftDefinition)
      .toEqual({ driverType: 'EAirDriverType::Bomber', canFireWithLandingGearDown: false, fixedWeapons: [{ weaponCodeName: 'Cannon', convergenceDistance: 500, maxDeviation: 0 }] })
  })
})
