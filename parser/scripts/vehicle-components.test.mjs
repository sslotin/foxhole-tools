import { describe, expect, it } from 'vitest';
import { extractAircraftParts, extractVehicleComponents, vehicleComponentProfiles } from './vehicle-components.mjs';

const component = (Type, Name, Properties) => ({ Type, Name, Properties });
const cdo = (codeName, props = {}) => component(`${codeName}_C`, `Default__${codeName}_C`, { CodeName: codeName, ...props });
const slot = (name, props = {}, type = 'AircraftPartSlotComponent') => component(type, name, props);
const room = (name, props, type = 'RoomComponent') => component(type, name, props);

const curve = 'War/Content/Blueprints/Vehicles/Aircraft/TestCurve.0';
const ctx = {
  roomRows: {
    UniformProfile: { RepairCost: 0, LargeRepairCost: 35, LeakChance: 0.5, FloodedMass: 165000 },
    Unbound: { RepairCost: 50 },
  },
  aircraftPartRows: {
    Slot: { Health: 500, DamagedThreshold: 0.6, RepairCost: 50, CollisionSpeedDamageCurve: { ObjectPath: curve }, bDestructionDestroysAircraft: false },
    Installed: { Health: 900 },
  },
  airSurfaceRows: { Wing: { PositiveStallAngle: 25, ZeroLiftAngleOfAttack: 0 }, RefWing: { LiftCurveSlope: 5 } },
};

describe('public vehicle components', () => {
  it('joins owned room templates (including ramps) without guessing from table names', () => {
    const { shipRooms, aircraftComponents } = extractVehicleComponents([
      cdo('Ship'),
      room('EngineRoom', { CodeName: 'UniformProfile', Index: 0, MinLeakRadius: 65 }),
      room('LoadingRoom', { CodeName: 'UniformProfile', Index: 1, HullThickness: 60 }, 'RampRoomComponent'),
    ], ctx);
    expect(aircraftComponents).toBeUndefined();
    expect(shipRooms).toEqual([
      { componentName: 'EngineRoom', componentType: 'RoomComponent', codeName: 'UniformProfile', index: 0,
        dynamic: { repairCost: 0, largeRepairCost: 35, leakChance: 0.5, floodedMass: 165000 }, geometry: { minLeakRadius: 65 } },
      { componentName: 'LoadingRoom', componentType: 'RampRoomComponent', codeName: 'UniformProfile', index: 1,
        dynamic: { repairCost: 0, largeRepairCost: 35, leakChance: 0.5, floodedMass: 165000 }, geometry: { hullThickness: 60 } },
    ]);
    expect(vehicleComponentProfiles(ctx).shipRooms.Unbound).toEqual({ repairCost: 50 });
  });

  it('preserves physical slots, uses the slot code for damage and distinguishes table vs serialized surface params', () => {
    const data = [
      cdo('Variant', { Surfaces: [
        { SurfaceParamsRow: 'Wing', Params: { PositiveStallAngle: 20, ZeroLiftAngleOfAttack: 0 } },
        { SurfaceParamsRow: 'MissingTableRow', Params: { SkinFriction: 0.02 } },
      ] }),
      slot('Left', { SlotCodeName: 'Slot', BasePartCodeName: 'Installed', WreckedPartCodeName: 'Wrecked',
        LinkedSurfaceIndices: 0, 'LinkedSurfaceIndices[1]': 1, LinkedEngineIndex: 0,
        Type: 'EAircraftPartType::Wing', DisplayName: { SourceString: 'Left wing' } }),
      slot('Right', { SlotCodeName: 'Slot', BasePartCodeName: 'Installed' }, 'AircraftRoofPartSlotComponent'),
    ];
    const { slots, surfaces } = extractVehicleComponents(data, ctx).aircraftComponents;
    expect(slots).toHaveLength(2);
    expect(slots[0]).toMatchObject({ componentName: 'Left', slotCodeName: 'Slot', basePartCodeName: 'Installed',
      wreckedPartCodeName: 'Wrecked', displayName: 'Left wing', partType: 'Wing', linkedSurfaceIndices: [0, 1], linkedEngineIndex: 0,
      dynamic: { health: 500, damagedThreshold: 0.6, repairCost: 50, destructionDestroysAircraft: false, collisionSpeedDamageCurve: curve } });
    expect(slots[1].componentType).toBe('AircraftRoofPartSlotComponent');
    expect(surfaces).toMatchObject([
      { index: 0, profileCodeName: 'Wing', profile: { positiveStallAngle: 25, zeroLiftAngleOfAttack: 0 },
        serializedParams: { positiveStallAngle: 20, zeroLiftAngleOfAttack: 0 } },
      { index: 1, profileCodeName: 'MissingTableRow', serializedParams: { skinFriction: 0.02 } },
    ]);
    expect(surfaces[1].profile).toBeUndefined();
    expect(vehicleComponentProfiles(ctx).airSurfaces.RefWing).toEqual({ liftCurveSlope: 5 });
    expect(extractAircraftParts(data)).toEqual([['Installed', 2]]);
  });

  it('walks actual blueprint parents for surfaces, respects a leaf override, and guards against cycles', () => {
    const parentRef = { ObjectPath: 'War/Content/Base.0' };
    const inherited = [cdo('Base', { Surfaces: [{ SurfaceParamsRow: 'Wing' }] })];
    const childClass = { Type: 'BlueprintGeneratedClass', Name: 'Scout_C', SuperStruct: parentRef };
    const data = [cdo('Scout'), childClass];
    expect(extractVehicleComponents(data, { ...ctx, resolveRef: () => inherited }).aircraftComponents)
      .toMatchObject({ slots: [], surfaces: [{ index: 0, profileCodeName: 'Wing' }] });
    expect(extractVehicleComponents([cdo('Scout', { Surfaces: [] }), childClass], { ...ctx, resolveRef: () => inherited })).toEqual({});
    expect(extractVehicleComponents(data, { ...ctx, resolveRef: () => data })).toEqual({});
  });

  it('does not replace a missing slot profile or produce a partial assembly BOM', () => {
    const data = [cdo('Aircraft'), slot('Complete', { BasePartCodeName: 'Installed' }), slot('Incomplete', { BasePartCodeName: 'None' })];
    expect(extractVehicleComponents(data, ctx).aircraftComponents.slots[0].dynamic).toBeUndefined();
    expect(extractAircraftParts(data)).toBeNull();
    expect(extractAircraftParts([])).toBeNull();
  });
});
