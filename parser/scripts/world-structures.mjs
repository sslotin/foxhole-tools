// A dynamic table row alone is not evidence of an intact structure. These
// classes also have an authored identity and a linked destroyed structure.
const mapTextures = {
  AntiAirGun: 'MapIconAAGunAI', CoastalGun: 'MapIconCoastalGun',
  AircraftRunwayT1: 'MapIconAircraftRunwayT1', AircraftRunwayT2: 'MapIconAircraftRunwayT2',
  CoalField: 'MapIconCoal', ComponentField: 'MapIconComponents', OilField: 'MapIconFuel',
  SalvageField: 'SalvageMapIcon', SulfurField: 'MapIconSulfur',
}

function mapIcon(type) {
  const name = mapTextures[type?.split('::').at(-1)]
  if (name) return { icon: `War/Content/Textures/UI/MapIcons/${name}`, nativeSize: true }
}

export function worldStructure(data, props, row) {
  const code = props.CodeName
  if (!row || !(row.MaxHealth > 0) || row.MaxHealth !== props.MaxHealth) return
  const name = props.DisplayName?.SourceString
  const klass = data.find(e => e.Type === 'BlueprintGeneratedClass')
  if (!name || !klass || data.find(e => e.Name === `Default__${klass.Name}`)?.Properties?.CodeName !== code) return
  if (/^PreplacedRailTrackSpline(Biarc|Foundation)$/.test(code)) {
    return { displayName: `Preplaced ${name}` }
  }
  if (!props.BaseStructureClass?.ObjectPath?.startsWith('War/Content/Blueprints/Structures/')) return
  const parent = klass.SuperStruct?.ObjectName
  if (["Class'Bridge'", "Class'Drawbridge'"].includes(parent) && props.Icon?.ObjectPath) {
    // Train and road spans all say “Drawbridge”. Keep their native A/B/C
    // identifiers, not a length, tier or resistance inferred from the name.
    const displayName = code.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/ No Blocker$/, ' (No Blocker)')
    return { displayName, bridge: true }
  }
  if (code === 'VehicleFactory' && props.MapIconType === 'EMapIconType::VehicleFactory') return { icon: { from: 'MapIconVehicle' } }
  if (code === 'Shipyard' && props.MapIconType === 'EMapIconType::Shipyard') return {} // existing UI icon
  // No dedicated inventory or map art. Reuse the crane pictogram only.
  if (code === 'StaticCrane' && parent === "Class'StaticCrane'") return { icon: { from: 'Crane' } }
  if (!['CoastalGun', 'AAGunAI', 'AircraftRunwayT1', 'AircraftRunwayT2'].includes(code)) return
  const icon = mapIcon(props.MapIconType)
  if (icon) return { icon }
}

// ResourceField actors live outside Structures. Use the same class and node
// joins as the gathering panel; INT_MAX is not player-facing durability.
export function addResourceFields(resources, { metadata, iconCoverage, resolveRef }) {
  for (const [code, field] of Object.entries(resources.fields)) {
    const data = resolveRef(field.objectPath)
    const klass = data[Number(field.objectPath.split('.').at(-1))]
    const props = data.find(e => e.Name === `Default__${klass.Name}`)?.Properties
    const icon = mapIcon(props?.MapIconType)
    const primaryMaterial = resources.nodes[field.primaryNodeId].pickup?.codeName
    if (!icon || !metadata[primaryMaterial] || props.CodeName !== code || !props.DisplayName?.SourceString) continue
    if (metadata[code]) throw Error(`Duplicate field identity: ${code}`)
    metadata[code] = {
      displayName: field.displayName, description: props.Description?.SourceString ?? null, itemType: 'structure',
      mapIconType: props.MapIconType.split('::').at(-1), resourceField: { primaryMaterial, ...field.settings },
    }
    iconCoverage.register(code, icon)
  }
}
