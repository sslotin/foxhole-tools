import gameEnums from './overrides/game-enums.json' with { type: 'json' };

const AIR_TABLE = 'War/Content/Blueprints/Data/BPAirDynamicData.0';
const positive = n => Number.isFinite(n) && n > 0;
const fraction = n => Number.isFinite(n) && n >= 0 && n <= 1;

function insensitive(obj, name) {
  return obj?.[name] ?? Object.entries(obj ?? {}).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
}

function movementComponent(data, resolveRef) {
  const seen = new Set();
  let nativeClass;
  let componentType;
  const movement = {};
  while (data && !seen.has(data)) {
    seen.add(data);
    const cdo = data.find(e => e.Name?.startsWith('Default__'));
    if (!cdo) break;
    const bp = data.find(e => e.Type === 'BlueprintGeneratedClass' && e.Name === cdo.Type);
    const ref = cdo.Properties?.CharacterMovement?.ObjectPath;
    const [pkg, index] = ref?.split('.') ?? [];
    const owningPackage = bp?.ClassDefaultObject?.ObjectPath?.split('.')[0];
    const componentExports = owningPackage && pkg !== owningPackage && ref ? resolveRef(ref) : data;
    const component = /^\d+$/.test(index) ? componentExports?.[Number(index)] : undefined;
    if (component?.Type?.endsWith('MovementComponent')) {
      // Only inherit matching component classes; each export stores its own overrides.
      if (componentType && component.Type !== componentType) break;
      componentType = component.Type;
      for (const [key, value] of Object.entries(component.Properties ?? {})) {
        movement[key] ??= value;
      }
    }
    const parent = bp?.SuperStruct ?? cdo.SuperStruct;
    if (!parent?.ObjectPath?.startsWith('War/Content/')) {
      nativeClass = /^Class'([^']+)'$/.exec(parent?.ObjectName)?.[1];
      break;
    }
    data = resolveRef(parent.ObjectPath);
  }
  return { movement, componentType, nativeClass };
}

function speeds({ movement, componentType, nativeClass }, row, air) {
  const speed = {};
  const basis = {};
  const result = () => Object.keys(speed).length ? { ...speed, basis } : undefined;
  if (positive(air?.MaxSpeedFromEngine)) {
    speed.air = air.MaxSpeedFromEngine / 100;
    basis.air = { source: 'MaxSpeedFromEngine', scale: 0.01 };
    return result();
  }
  if (componentType === 'RailVehicleMovementComponent') {
    if (positive(movement.MaxRailSpeed)) {
      speed.rail = movement.MaxRailSpeed;
      basis.rail = { source: 'MaxRailSpeed', scale: 1 };
    }
    if (positive(movement.MaxRailSpeedBoosted)) {
      speed.boostedRail = movement.MaxRailSpeedBoosted;
      basis.boostedRail = { source: 'MaxRailSpeedBoosted', scale: 1 };
    }
    return result();
  }
  if (componentType === 'RWDVehicleMovementComponent' && positive(row?.EngineForce) &&
      row.EngineForce === movement.EngineForce && positive(movement.MaxWalkSpeed)) {
    // U68 cross-check: these ground blueprints report nominal road speed at
    // half the serialized cm/s cap. An engine-force override can invalidate it.
    speed.road = movement.MaxWalkSpeed / 200;
    basis.road = { source: 'MaxWalkSpeed', scale: 0.005, estimated: true, assumption: 'No engine-force override' };
  } else if (componentType === 'SimpleVehicleMovementComponent' && nativeClass === 'Bicycle' && positive(movement.MaxWalkSpeed)) {
    speed.road = movement.MaxWalkSpeed / 100;
    basis.road = { source: 'MaxWalkSpeed', scale: 0.01 };
  }
  if (positive(speed.road) && positive(row?.DefaultSurfaceMovementRate)) {
    speed.offRoad = speed.road * row.DefaultSurfaceMovementRate;
    basis.offRoad = { source: 'DefaultSurfaceMovementRate', multiplier: 'road', estimated: true };
  }
  // Propeller-driven craft and other amphibious classes do not generally
  // achieve MaxSwimSpeed; only these native swimming implementations matched it.
  if (['LandingCraft', 'Motorboat'].includes(nativeClass) && positive(movement.MaxSwimSpeed)) {
    speed.water = movement.MaxSwimSpeed / 100;
    basis.water = { source: 'MaxSwimSpeed', scale: 0.01 };
  }
  return result();
}

export function vehicleDetails(data, { resolveRef, collectProperties, codeName, vehicleData, buildCostFromResourceAmounts }) {
  const row = insensitive(vehicleData, codeName);
  const extra = {};
  const upgrade = insensitive(row, 'UpgradeResourceAmounts');
  const tierCost = upgrade && buildCostFromResourceAmounts(upgrade);
  if (tierCost?.length) extra.tierCost = tierCost;

  const chances = {};
  for (const [subsystem, index] of Object.entries(gameEnums.EVehicleSubsystem)) {
    if (index >= gameEnums.EVehicleSubsystem.NumSubsystems) continue;
    const field = 'VehicleSubsystemDisableChances';
    const chance = insensitive(row, `${field}[${index}]`) ?? (index === 0 ? insensitive(row, field) : undefined);
    if (fraction(chance)) chances[subsystem] = chance;
  }
  if (Object.values(chances).some(positive)) extra.subsystemDisableChances = chances;

  if (positive(row?.TankArmour) && fraction(row.MinTankArmourPercent)) {
    // Base chance at minimum remaining armour, before shot-specific modifiers.
    extra.maxPenetrationChance = 1 - row.MinTankArmourPercent;
  }

  const props = collectProperties(data, ['FuelTank', 'BoostGasUsageModifier']);
  const component = movementComponent(data, resolveRef);
  const { movement, componentType, nativeClass } = component;
  const air = insensitive(resolveRef(AIR_TABLE)?.find(e => e.Rows)?.Rows, codeName);
  const speed = speeds(component, row, air);
  if (speed) extra.vehicleSpeed = speed;
  if (componentType) {
    const inputs = { componentType };
    for (const key of ['MaxWalkSpeed', 'MaxSwimSpeed', 'MaxRailSpeed', 'MaxRailSpeedBoosted', 'EngineForce']) {
      if (Number.isFinite(movement[key])) inputs[key] = movement[key];
    }
    if (Number.isFinite(row?.EngineForce)) inputs.dynamicEngineForce = row.EngineForce;
    if (Number.isFinite(row?.DefaultSurfaceMovementRate)) inputs.defaultSurfaceMovementRate = row.DefaultSurfaceMovementRate;
    if (Object.keys(inputs).length > 1) extra.vehicleMovementInputs = inputs;
  }

  if (positive(row?.FuelConsumptionPerSecond)) {
    const rawFuelCode = props.FuelTank?.FuelItemCodeName;
    const fuelCode = rawFuelCode === 'None' ? undefined : rawFuelCode;
    const coal = fuelCode === 'Coal' || (!fuelCode && nativeClass === 'EngineRailVehicle');
    // Locomotives store consumption in hundredths of a Coal item per second.
    const rate = row.FuelConsumptionPerSecond * (coal ? 0.6 : 60);
    const fuel = { perMinute: rate };
    if (coal || fuelCode) fuel.codeName = coal ? 'Coal' : fuelCode;
    if (!coal && props.BoostGasUsageModifier > 1) fuel.boostPerMinute = rate * props.BoostGasUsageModifier;
    if (!coal && row.SwimmingFuelConsumptionModifier > 1) fuel.waterPerMinute = rate * row.SwimmingFuelConsumptionModifier;
    extra.vehicleFuel = fuel;
  }
  return extra;
}
