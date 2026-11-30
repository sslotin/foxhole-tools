import { describe, expect, it } from 'vitest';
import { vehicleDetails } from './vehicle-details.mjs';

const root = 'War/Content/Blueprints';
const cost = block => [block.Resource, ...block.OtherResources]
  .filter(r => r.Quantity > 0)
  .map(({ CodeName, Quantity }) => ({ codeName: CodeName, quantity: Quantity, displayName: CodeName }));
const native = name => ({ ObjectName: `Class'${name}'`, ObjectPath: '/Script/War' });

function bp(name, componentType, movement, parent = native('Vehicle')) {
  const path = `${root}/Vehicles/${name}`;
  const type = `${name}_C`;
  const ref = { ObjectPath: `${path}.0` };
  return { ref, data: [
    { Type: 'BlueprintGeneratedClass', Name: type, SuperStruct: parent },
    { Type: type, Name: `Default__${type}`, Properties: { CharacterMovement: { ObjectPath: `${path}.2` } } },
    { Type: componentType, Name: 'CharMoveComp', Properties: movement },
  ] };
}

function extract(data, row, { air = {}, packages = [], props = {} } = {}) {
  return vehicleDetails(data, {
    resolveRef: ref => ref === `${root}/Data/BPAirDynamicData.0`
      ? [{ Rows: { Vehicle: air } }]
      : packages.find(pkg => pkg.ref.ObjectPath === ref)?.data,
    collectProperties: () => props,
    codeName: 'vehicle', vehicleData: { Vehicle: row }, buildCostFromResourceAmounts: cost,
  });
}

describe('vehicleDetails', () => {
  it('finds the upgrade block case-insensitively and maps native subsystem slots', () => {
    const row = {
      upgraderesourceamounts: { Resource: { CodeName: 'Cloth', Quantity: 12 }, OtherResources: [{ CodeName: 'Part', Quantity: 3 }] },
      VehicleSubsystemDisableChances: 0.31, 'vehiclesubsystemdisablechances[1]': 0,
      'VehicleSubsystemDisableChances[2]': 0.27, 'VehicleSubsystemDisableChances[5]': 0.19,
      'VehicleSubsystemDisableChances[7]': 0.35, 'VehicleSubsystemDisableChances[9]': 0.9,
      TankArmour: 9500, MinTankArmourPercent: 0.15,
    };
    const original = structuredClone(row);
    expect(extract([], row)).toEqual({
      tierCost: [{ codeName: 'Cloth', quantity: 12, displayName: 'Cloth' }, { codeName: 'Part', quantity: 3, displayName: 'Part' }],
      subsystemDisableChances: { Track: 0.31, FuelTank: 0, Turret: 0.27, Turret4: 0.19 },
      maxPenetrationChance: 0.85,
    });
    expect(row).toEqual(original);
  });

  it('does not expose empty upgrade resources, impossible probabilities or armour defaults', () => {
    expect(extract([], {
      UpgradeResourceAmounts: { Resource: { CodeName: 'None', Quantity: 0 }, OtherResources: [] },
      VehicleSubsystemDisableChances: 0, 'VehicleSubsystemDisableChances[1]': -1,
      'VehicleSubsystemDisableChances[2]': 2, 'VehicleSubsystemDisableChances[3]': '0.5',
      TankArmour: 0, MinTankArmourPercent: 0.33,
    })).toEqual({});
  });

  it('inherits the serialized cap but uses the most-derived movement and dynamic force values', () => {
    const base = bp('Base', 'RWDVehicleMovementComponent', { MaxWalkSpeed: 3400, EngineForce: 20000 });
    const variant = bp('Variant', 'RWDVehicleMovementComponent', { EngineForce: 25000 }, base.ref);
    const row = { EngineForce: 25000, DefaultSurfaceMovementRate: 0.2 };
    const options = { packages: [base] };
    const result = extract(variant.data, row, options);
    expect(result.vehicleSpeed).toMatchObject({ road: 17, offRoad: expect.closeTo(3.4), basis: {
      road: { estimated: true, source: 'MaxWalkSpeed', scale: 0.005 },
      offRoad: { estimated: true, source: 'DefaultSurfaceMovementRate', multiplier: 'road' },
    } });
    expect(result.vehicleMovementInputs).toMatchObject({ MaxWalkSpeed: 3400, EngineForce: 25000, dynamicEngineForce: 25000 });
    const mismatch = extract(variant.data, { ...row, EngineForce: 24000 }, options);
    expect(mismatch).not.toHaveProperty('vehicleSpeed');
    expect(mismatch.vehicleMovementInputs).toMatchObject({ MaxWalkSpeed: 3400, EngineForce: 25000, dynamicEngineForce: 24000 });
  });

  it('uses distinct air, rail and simple movement units, not a universal walking-speed formula', () => {
    expect(extract([], {}, { air: { MaxSpeed: 3000, MaxSpeedFromEngine: 2275 } }).vehicleSpeed).toMatchObject({ air: 22.75 });
    const rail = bp('Rail', 'RailVehicleMovementComponent', { MaxRailSpeed: 8, MaxRailSpeedBoosted: 10 }, native('EngineRailVehicle'));
    expect(extract(rail.data, { FuelConsumptionPerSecond: 30 })).toMatchObject({
      vehicleSpeed: { rail: 8, boostedRail: 10 }, vehicleFuel: { codeName: 'Coal', perMinute: 18 },
    });
    const simple = bp('Simple', 'SimpleVehicleMovementComponent', { MaxWalkSpeed: 877.5 }, native('Bicycle'));
    expect(extract(simple.data, {}).vehicleSpeed.road).toBe(8.775);
  });

  it('only treats an established swim implementation as having an operational water speed', () => {
    const craft = bp('Craft', 'RWDVehicleMovementComponent', { MaxSwimSpeed: 600 }, native('LandingCraft'));
    expect(extract(craft.data, {}).vehicleSpeed.water).toBe(6);
    const ship = bp('Ship', 'SimpleVehicleMovementComponent', { MaxSwimSpeed: 750, MaxWalkSpeed: 200 }, native('Barge'));
    const result = extract(ship.data, { FuelConsumptionPerSecond: 0.05, SwimmingFuelConsumptionModifier: 1.5 }, {
      props: { BoostGasUsageModifier: 2, FuelTank: { FuelItemCodeName: 'Oil' } },
    });
    expect(result).not.toHaveProperty('vehicleSpeed');
    expect(result).toMatchObject({ vehicleMovementInputs: { MaxSwimSpeed: 750 }, vehicleFuel: { codeName: 'Oil', perMinute: 3, boostPerMinute: 6, waterPerMinute: 4.5 } });
  });
});
