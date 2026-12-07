import enums from './overrides/game-enums.json' with { type: 'json' }

const packagePath = ref => ref?.ObjectPath?.split('.')[0]

export function wikiGapVehicleIntel(data, { resolveRef }) {
  const provider = {}
  const visited = new Set()
  let expectedClass
  while (Array.isArray(data)) {
    const bp = data.find(e => e.Type === 'BlueprintGeneratedClass' && e.ClassDefaultObject &&
      (!expectedClass || e.Name === expectedClass))
    const path = packagePath(bp?.ClassDefaultObject)
    const identity = `${path}:${bp?.Name}`
    if (!path || visited.has(identity)) break
    visited.add(identity)
    const cdo = data.find(e => e.Name === `Default__${bp.Name}`)
    if (!cdo) break
    const delta = cdo.Properties?.VehicleMapIntelligenceProvider
    // Cooked UStructs can contain only the fields changed by the subclass.
    for (const key of ['DetectionRadius', 'ContainerFlags', 'TransmitPeriodSeconds']) {
      if (delta && Object.hasOwn(delta, key) && !Object.hasOwn(provider, key)) provider[key] = delta[key]
    }
    const parent = bp.SuperStruct ?? bp.Super
    const parentPath = packagePath(parent)
    expectedClass = parent?.ObjectName?.match(/^BlueprintGeneratedClass'([^']+)'$/)?.[1]?.split('.').at(-1)
    if (!parentPath?.startsWith('War/Content/') || !expectedClass) break
    data = parentPath === path ? data : resolveRef(parent.ObjectPath)
  }

  const out = {}
  const { DetectionRadius, ContainerFlags, TransmitPeriodSeconds } = provider
  if (Number.isFinite(DetectionRadius) && DetectionRadius >= 0) out.detectionRadius = DetectionRadius
  if (Number.isFinite(TransmitPeriodSeconds) && TransmitPeriodSeconds > 0) out.intelTransmitPeriodSeconds = TransmitPeriodSeconds
  if (Number.isInteger(ContainerFlags) && ContainerFlags >= 0 && ContainerFlags <= 0xffffffff) {
    out.mapIntelContainerFlags = ContainerFlags
    const flags = Object.entries(enums.EMapIntelContainerFlag).filter(([, bit]) => bit > 0 && (bit & (bit - 1)) === 0)
    const knownMask = flags.reduce((mask, [, bit]) => mask | bit, 0)
    if ((ContainerFlags & knownMask) === ContainerFlags) {
      out.mapIntelTargets = flags.filter(([, bit]) => (ContainerFlags & bit) === bit).map(([name]) => name)
    }
  }
  return out
}
