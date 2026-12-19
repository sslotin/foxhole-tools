// The wiki's item sidebars start with type/equipment; its vehicle articles use
// Crew → Armament & Inventory → Engine & Mobility → Health & Armor. Buildings
// instead start with Construction and describe what the building does under Use.
// Choose the layout from cooked capabilities, not localized names or URL codes.
const ammoProfiles = new Set(['LightAmmo', 'HeavyAmmo', 'TorpedoAmmo', 'LiquidAmmo', 'LargeItemAmmo'])
export function articleType(v, facility) {
  if (v.frameOf) return 'Aircraft frame'
  // Large aircraft parts share TorpedoAmmo's stockpile profile, not its purpose.
  if (v.itemCategory === 'Parts') return 'Aircraft part'
  if (ammoProfiles.has(v.itemProfileType)) return 'Ammunition'
  if (v.itemType === 'vehicle') {
    if (v.airData) return 'Aircraft' // amphibious aircraft can have both data rows
    if (v.shipData) return 'Ship'
    if (['Rail', 'RailCar'].includes(v.vehicleProfileType)) return 'Rail vehicle'
    if (v.vehicleProfileType === 'FieldWeapon') return 'Field weapon'
    return 'Land vehicle'
  }
  if (v.itemType === 'structure') {
    if (v.resourceField) return 'Resource field'
    if (v.bridge) return 'Bridge'
    if (v.worldStructure) return 'World structure'
    if (/^(TownBase\d*|RelicBase\d*|BorderBase)$/.test(v.mapIconType)) return 'World base'
    if (facility || v.chassisName === 'Facility Structure') return 'Facility'
    if (v.chassisName === 'Logistics Structure') return 'Logistics structure'
    if (v.buildCategory === 'EBuildCategoryBunker') return 'Bunker or trench'
    if (v.buildCategory === 'EBuildCategoryDefense') return 'Defensive structure'
    if (v.buildCategory === 'EBuildCategoryShippables') return 'Shippable structure'
    return 'Structure'
  }
  if (v.uniformData || v.itemCategory === 'Uniforms') return 'Uniform'
  if (v.meleeData) return 'Melee weapon'
  if (['Supplies', 'Utility', 'Medical'].includes(v.itemCategory)) {
    return { Supplies: 'Material or supply', Utility: 'Equipment', Medical: 'Medical equipment' }[v.itemCategory]
  }
  if (v.itemProfileType === 'Throwable') return 'Thrown weapon'
  if (v.itemComponent?.deployCodeName && ['SmallArms', 'HeavyArms'].includes(v.itemCategory)) return 'Deployable weapon'
  if (v.grenadeData || v.weaponData || ['SmallArms', 'HeavyArms'].includes(v.itemCategory)) return 'Weapon'
  return 'Item'
}

const paths = {
  information: 'warden equipmentSlot itemCategory frameOf',
  usage: 'utilityData', uniform: 'uniformData',
  handling: 'itemTiming encumbrance equippedEncumbrance',
  performance: 'weaponData grenadeData meleeData mountData ammoData ammoStats ammoPenetration itemAmmo grenadeAdapterAmmo itemComponent projectileClass coverMitigationType',
  crew: 'seatData', armament: 'armaments', inventory: 'cargoSlotFilters stockpileComponents vehicleData.itemHolderCapacity structureData.storedItemCapacity liquidStorage',
  mobility: 'vehicleSpeed vehicleFuel vehicleData.fuelCapacity',
  protection: 'vehicleData.repairCost vehicleProfile maxPenetrationChance vehicleData.tankArmourMinPenetrationChance vehicleData.maxHealth vehicleData.tankArmour vehicleData.minorDamagePercent structureData.maxHealth subsystemDisableChances',
  construction: 'validBuildTools upgradeFromCodeName tierCost structureData.repairCost', modifications: 'modificationCosts',
  maintenance: 'maintenance huskData structureData.decayStartHours structureData.decayDurationHours',
  intelligence: 'mapIntelType mapIntelTargets detectionRadius halfDetectionAngle listeningRadius listeningRadiusMin listeningRadiusMax intelTransmitPeriodSeconds',
  operation: 'baseTunnelConnectionRange tunnelConnectionRange powerGrid',
  storage: 'vehicleStockpile cratePacking shippableType volumeLiters palletAmount quantityPerCrate crateProductionTime singleRetrieveTime crateRetrieveTime',
  technical: 'techId itemFlags itemProfileType vehicleProfileType vehicleMovementProfileType profileType buildCategory',
}
const sectionForPath = new Map(Object.entries(paths).flatMap(([section, list]) => list.split(' ').map(key => [key, section])))
const titles = {
  information: 'Information', usage: 'Usage', uniform: 'Uniform effects', performance: 'Weapon performance', handling: 'Handling',
  crew: 'Crew', armament: 'Armament', inventory: 'Inventory', mobility: 'Engine & mobility', protection: 'Health & armor',
  construction: 'Construction & upgrades', modifications: 'Modifications', maintenance: 'Maintenance & decay', intelligence: 'Intelligence', operation: 'Operation',
  storage: 'Storage & transport', manufacture: 'Manufacturing', technical: 'Technical data',
}
const firingOrder = ['Slot', 'Ammo', 'Damage', 'Nominal damage', 'Flat payload impact', 'Fire rate', 'Firing mode', 'Range', 'Magazine', 'Reload', 'Accuracy']
const rank = label => { const i = firingOrder.indexOf(label); return i === -1 ? Infinity : i }

export function detailLayout(v, type, rows, extras = {}) {
  const vehicle = v.itemType === 'vehicle' && type !== 'Ammunition' && !v.frameOf
  const structure = v.itemType === 'structure'
  const material = type === 'Material or supply'
  const groups = new Map()
  for (const r of rows) {
    let id = sectionForPath.get(r.path) ?? sectionForPath.get(r.path?.split('.')[0])
    if (r.section) id = r.section
    if (!id || r.label.includes('(raw)')) id = 'technical'
    else if (['Fire rate', 'Firing mode', 'Alternate firing mode', 'Reload', 'Range'].includes(r.label)) id = 'performance'
    else if (r.path?.startsWith('utilityData.') && ['mustBeEmptyToSubmit', 'isReservableWhenCrated'].includes(r.path.split('.')[1])) id = 'storage'
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(r)
  }
  groups.get('performance')?.sort((a, b) => rank(a.label) - rank(b.label)) // stable within an arm or stat family
  const sections = vehicle
    ? ['information','crew','armament','vehicleComponents','inventory','mobility','intelligence','protection','construction','production','storage']
    : structure
      ? ['information','gathering','construction','production','modifications','operation','refining','buildingRecipes','inventory','intelligence','maintenance','protection','storage']
      : material ? ['information','gathering','refining','production','usage','handling','storage']
      : ['information','uniform','usage','performance','handling','refining','production','storage']
  // Rows about storage and acquisition don't bury the purpose of gear or
  // the source of a raw material. Absent sections don't leave empty boxes.
  const result = []
  const ordered = new Set([...sections, ...groups.keys()])
  ordered.delete('technical')
  for (const id of [...ordered, 'technical', 'resistances']) {
    if (!groups.has(id) && !extras[id]) continue
    let title = titles[id]
    if (id === 'performance' && type === 'Ammunition') title = 'Ammunition characteristics'
    if (id === 'usage' && material) title = 'Uses'
    if (id === 'production') title = structure ? 'Build cost' : material ? 'Acquisition' : 'Production'
    result.push({ id, title, rows: groups.get(id) ?? [] })
  }
  return { sections: result }
}

// A single compatibility graph for Data and both directions of the hover card.
// A payload can occur at multiple stations. Prefer built-in over optional use.
export function ammoRelations(metadata) {
  const loads = new Map(), users = new Map()
  for (const [code, v] of Object.entries(metadata)) {
    const seen = new Set()
    function link(ammo, kind) {
      if (!ammo || ammo === code || seen.has(ammo) || !Object.hasOwn(metadata, ammo)) return
      seen.add(ammo)
      if (!loads.has(code)) loads.set(code, [])
      if (!users.has(ammo)) users.set(ammo, [])
      loads.get(code).push({ code: ammo, name: metadata[ammo].displayName ?? ammo, kind })
      users.get(ammo).push({ code, name: v.displayName ?? code, kind })
    }
    const c = v.itemComponent
    // itemAmmo resolves native aliases (e.g. RPGAmmo → RpgAmmo).
    for (const ammo of v.itemAmmo ?? [c?.compatibleAmmoCodeName, ...(c?.compatibleAmmoCodeNames ?? [])]) link(ammo, 'direct')
    for (const optional of [false, true]) {
      for (const arm of v.armaments ?? []) {
        if ((arm.kind === 'modular') !== optional) continue
        for (const ammo of arm.ammoCodeNames ?? []) link(ammo, arm.kind)
        link(arm.secondaryAmmoCodeName, arm.kind)
      }
    }
    for (const ammo of v.grenadeAdapterAmmo ?? []) link(ammo, 'adapter')
  }
  for (const items of users.values()) items.sort((a,b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code))
  return { loads, users }
}

export function ammoUsers(metadata) {
  return ammoRelations(metadata).users
}

// Unlike a facility recipe, a Factory input, repair material or installed
// aircraft part needn't be usable by the facility planner. Keep the relations
// distinct and only link known catalog objects.
export function otherUses(metadata, factory) {
  const uses = new Map()
  function link(key, label, owner) {
    if (!metadata[key] || !metadata[owner]) return
    if (!uses.has(key)) uses.set(key, new Map())
    const groups = uses.get(key)
    if (!groups.has(label)) groups.set(label, new Set())
    groups.get(label).add(owner)
  }
  for (const [owner, recipe] of Object.entries(factory.crateRecipes)) {
    if (!metadata[owner]?.productionCategories?.factoryQueueType) continue
    for (const { codeName } of recipe.inputs) link(codeName, 'Factory production', owner)
  }
  for (const [owner, v] of Object.entries(metadata)) {
    if (v.isFamily) continue
    for (const slot of v.aircraftComponents?.slots ?? []) {
      link(slot.basePartCodeName, 'Fitted to aircraft', owner)
      link(slot.wreckedPartCodeName, 'Damaged part on aircraft', owner)
    }
    for (const { codeName } of v.buildCost ?? []) link(codeName, 'Build cost ingredient for', owner)
  }
  return new Map([...uses].map(([key, groups]) => [key, [...groups].map(([label, owners]) => ({
    section: 'usage', label, items: [...owners].map(code => ({ code, name: metadata[code].displayName })).sort((a,b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code)),
  }))]))
}
