const ROOM_TYPES = new Set(['RoomComponent', 'RampRoomComponent']);
const SLOT_TYPES = new Set(['AircraftPartSlotComponent', 'AircraftRoofPartSlotComponent']);
const gameKey = value => typeof value === 'string' && value !== 'None' && value !== '' ? value : undefined;

// Keep serialized zeros and false separate from omitted (often native-default) fields.
function pick(row, fields) {
  const pairs = Object.entries(fields).filter(([, key]) => row?.[key] != null);
  return pairs.length ? Object.fromEntries(pairs.map(([name, key]) => [name, row[key]])) : undefined;
}

const roomDynamic = row => pick(row, {
  repairCost: 'RepairCost', largeRepairCost: 'LargeRepairCost', leakChance: 'LeakChance', floodedMass: 'FloodedMass',
});
const roomGeometry = row => pick(row, {
  maxLeakZ: 'MaxLeakZ', minLeakZ: 'MinLeakZ', maxLeakRadius: 'MaxLeakRadius', minLeakRadius: 'MinLeakRadius',
  hullThickness: 'HullThickness',
});
const partDynamic = row => {
  if (!row) return undefined;
  const params = pick(row, {
    health: 'Health', damagedThreshold: 'DamagedThreshold', repairCost: 'RepairCost',
    destructionDestroysAircraft: 'bDestructionDestroysAircraft',
  });
  const path = gameKey(row.CollisionSpeedDamageCurve?.ObjectPath);
  return path ? { ...params, collisionSpeedDamageCurve: path } : params;
};
const airParams = row => pick(row, {
  liftCurveSlope: 'LiftCurveSlope', zeroLiftAngleOfAttack: 'ZeroLiftAngleOfAttack',
  positiveStallAngle: 'PositiveStallAngle', negativeStallAngle: 'NegativeStallAngle', skinFriction: 'SkinFriction',
});

// Keep unreferenced cooked rows accessible, without inferring vehicle ownership from key prefixes.
export function vehicleComponentProfiles({ roomRows, aircraftPartRows, airSurfaceRows }) {
  const project = (rows, normalize) => Object.fromEntries(Object.entries(rows ?? {}).map(([key, row]) => [key, normalize(row) ?? {}]));
  return {
    shipRooms: project(roomRows, roomDynamic),
    aircraftParts: project(aircraftPartRows, partDynamic),
    airSurfaces: project(airSurfaceRows, airParams),
  };
}

function rowFor(rows, key) {
  if (key !== undefined && rows && Object.hasOwn(rows, key)) return rows[key];
}

function entriesOfType(data, types) {
  return data.filter(e => types.has(e.Type));
}

function identifyComponent(entry) {
  return { componentName: entry.Name, componentType: entry.Type };
}

// FModel may serialize a UE fixed array as separate indexed properties; index 0
// can be written as the bare name. Never fill gaps with an assumed zero.
function fixedIndices(properties, field) {
  const indexed = new Map();
  const base = properties[field];
  if (Array.isArray(base)) base.forEach((value, i) => indexed.set(i, value));
  else if (base != null) indexed.set(0, base);
  const pattern = new RegExp(`^${field}\\[(\\d+)\\]$`);
  for (const [key, value] of Object.entries(properties)) {
    const offset = pattern.exec(key)?.[1];
    if (offset !== undefined) indexed.set(Number(offset), value);
  }
  if (indexed.size) return [...indexed].sort(([a], [b]) => a - b).map(([, value]) => value);
}

function aircraftSlot(entry, rows) {
  const props = entry.Properties ?? {};
  const slotCodeName = gameKey(props.SlotCodeName);
  return {
    ...identifyComponent(entry),
    slotCodeName,
    displayName: props.DisplayName?.SourceString,
    partType: props.Type?.split('::').at(-1),
    basePartCodeName: gameKey(props.BasePartCodeName),
    wreckedPartCodeName: gameKey(props.WreckedPartCodeName),
    ...pick(props, { linkedEngineIndex: 'LinkedEngineIndex', linkedSeatIndices: 'LinkedSeatIndices' }),
    linkedSurfaceIndices: fixedIndices(props, 'LinkedSurfaceIndices'),
    dynamic: partDynamic(rowFor(rows, slotCodeName)),
  };
}

function cookedSurfaces(data, resolveRef) {
  const seen = new Set();
  while (data) {
    const cdo = data.find(e => e.Name?.startsWith('Default__'));
    if (!cdo) break;
    // The entire array belongs to the nearest blueprint serializing it, even when empty.
    if (Array.isArray(cdo.Properties?.Surfaces)) return cdo.Properties.Surfaces;
    const type = data.find(e => e.Type === 'BlueprintGeneratedClass' && e.Name === cdo.Type);
    const parent = (type?.SuperStruct ?? cdo.SuperStruct)?.ObjectPath;
    if (!parent?.startsWith('War/Content/') || seen.has(parent)) break;
    seen.add(parent);
    data = resolveRef?.(parent);
  }
  return [];
}

/** Vehicle-local component instances. All gameplay values are raw cooked parameters, not estimates. */
export function extractVehicleComponents(data, { roomRows, aircraftPartRows, airSurfaceRows, resolveRef }) {
  const shipRooms = entriesOfType(data, ROOM_TYPES).map(entry => {
    const props = entry.Properties ?? {};
    const codeName = gameKey(props.CodeName);
    return {
      ...identifyComponent(entry),
      codeName,
      index: props.Index,
      dynamic: roomDynamic(rowFor(roomRows, codeName)),
      geometry: roomGeometry(props),
    };
  });
  const slots = entriesOfType(data, SLOT_TYPES).map(entry => aircraftSlot(entry, aircraftPartRows));
  const surfaces = cookedSurfaces(data, resolveRef).map((surface, index) => {
    const profileCodeName = gameKey(surface?.SurfaceParamsRow);
    return {
      index,
      profileCodeName,
      profile: airParams(rowFor(airSurfaceRows, profileCodeName)),
      serializedParams: airParams(surface?.Params),
    };
  });
  return {
    ...(shipRooms.length ? { shipRooms } : {}),
    ...(slots.length || surfaces.length ? { aircraftComponents: { slots, surfaces } } : {}),
  };
}

/** Aircraft Depot assembly BOM: reject partial exports instead of returning partial ingredients. */
export function extractAircraftParts(data) {
  const slots = entriesOfType(data, SLOT_TYPES);
  if (!slots.length) return null;
  const counts = new Map();
  for (const slot of slots) {
    const part = gameKey(slot.Properties?.BasePartCodeName);
    if (!part) return null;
    counts.set(part, (counts.get(part) || 0) + 1);
  }
  return [...counts];
}
