const BLUEPRINTS = 'War/Content/Blueprints/'
const DEPOT_PACKAGES = {
  StorageFacility: 'Structures/BPStorageFacility',
  Seaport: 'Structures/BPSeaport',
  AircraftDepot: 'Structures/Air/BPAircraftDepot',
}
const properties = e => e?.Properties ?? {}
const localPackage = path => path?.split('.')[0]
const enumValue = name => typeof name === 'string' ? name.split('::').at(-1) : undefined
const code = name => typeof name === 'string' && name !== '' && name !== 'None'
const positive = n => Number.isFinite(n) && n > 0
const classDefault = data => data?.find(e => e.Name?.startsWith('Default__'))
const isStockpile = e => typeof e?.Type === 'string' && e.Type.endsWith('StockpileComponent')

/** resolveRef(ObjectPath) returns a cooked package's export array (as in process-game-data.js).
 * Call the returned lookup as stockpileDetails(data, {codeName, itemType}) and merge the result.
 * Depot destinations are static public-depot compatibility for uncrated vehicles, not transaction or reserve eligibility.
 */
export function makeStockpileLookup({ resolveRef }) {
  const packageData = relative => resolveRef(`${BLUEPRINTS}${relative}.0`)
  function object(ref, local) {
    if (!ref?.ObjectPath?.startsWith('War/Content/')) return undefined
    const data = local.some(e => e.Package === localPackage(ref.ObjectPath)) ? local : resolveRef(ref.ObjectPath)
    if (!data) return undefined
    const suffix = ref.ObjectPath.split('.').at(-1)
    const name = ref.ObjectName?.split("'")[1]?.split(/[:.]/).at(-1) ?? suffix
    const indexed = /^\d+$/.test(suffix) ? data[Number(suffix)] : undefined
    return indexed?.Name === name ? indexed : data.find(e => e.Name === name)
  }
  function lineage(data) {
    const visited = new Set()
    const chain = []
    while (Array.isArray(data) && !visited.has(data)) {
      visited.add(data)
      const cdo = classDefault(data)
      if (!cdo) break
      chain.push({ data, props: properties(cdo) })
      const bp = data.find(e => e.Type === 'BlueprintGeneratedClass' && e.Name === cdo.Type)
      const parent = bp?.SuperStruct ?? cdo.SuperStruct
      if (parent?.ObjectPath?.startsWith('/Script/')) return { chain, complete: true }
      data = parent?.ObjectPath && resolveRef(parent.ObjectPath)
    }
    return { chain, complete: false }
  }
  const inherited = (chain, key) => chain.find(layer => Object.hasOwn(layer.props, key))?.props[key]
  function components(chain) {
    const result = []
    const seen = new Set()
    for (const { props, data } of chain) {
      for (const [key, ref] of Object.entries(props)) {
        if (!key.includes('StockpileComponent') || seen.has(key)) continue
        seen.add(key)
        const entry = object(ref, data)
        if (!isStockpile(entry)) continue
        const raw = properties(entry)
        const configs = (Array.isArray(raw.Configs) ? raw.Configs : []).map(config => ({
          type: enumValue(config.Type),
          ...(config.ListType && enumValue(config.ListType) !== 'None' ? { listType: enumValue(config.ListType) } : {}),
          ...(positive(config.ItemCategoryFilter) ? { itemCategoryFilter: config.ItemCategoryFilter } : {}),
          ...(positive(config.QuantityLimit) ? { perEntryLimit: config.QuantityLimit } : {}),
          ...(positive(config.TotalQuantityLimit) ? { totalLimit: config.TotalQuantityLimit } : {}),
          ...(config.ValidEntriesOverride?.length ? { validEntries: config.ValidEntriesOverride } : {}),
          ...(config.QuantityOverrides?.length ? { perEntryOverrides: config.QuantityOverrides } : {}),
          ...(config.TotalQuantityOverrides?.length ? { totalOverrides: config.TotalQuantityOverrides } : {}),
        })).filter(config => config.type)
        if (!configs.length && entry.Type !== 'ReserveStockpileComponent') continue
        result.push({
          name: key,
          type: entry.Type,
          ...(configs.length ? { configs } : {}),
          ...(typeof raw.bAllowAirVehicles === 'boolean' ? { allowAirVehicles: raw.bAllowAirVehicles } : {}),
          ...(typeof raw.bAllowWaterVehicles === 'boolean' ? { allowWaterVehicles: raw.bAllowWaterVehicles } : {}),
          ...(typeof raw.bAreCratesDisassembled === 'boolean' ? { disassembledCrates: raw.bAreCratesDisassembled } : {}),
        })
      }
    }
    return result
  }
  function table(name) {
    const rows = packageData(`Data/${name}`)?.find(e => e.Rows)?.Rows ?? {}
    return new Map(Object.entries(rows).map(([key, row]) => [key.toLowerCase(), row]))
  }
  const depotConfigs = Object.entries(DEPOT_PACKAGES).map(([key, path]) => [key,
    components(lineage(packageData(path)).chain).find(c => c.name === 'GenericStockpileComponent'),
  ])
  const vehicles = table('BPVehicleDynamicData')
  const aircraft = table('BPAirDynamicData')
  const ships = table('BPShipDynamicData')
  const profiles = new Map((properties(classDefault(packageData('Data/BPItemProfileTable'))).ItemProfileTable ?? [])
    .map(({ Key, Value }) => [enumValue(Key), Value]))

  return function stockpileDetails(data, { codeName, itemType } = {}) {
    const { chain, complete } = lineage(data)
    if (!chain.length || !code(codeName)) return {}
    const detail = {}
    const lower = codeName.toLowerCase()
    if (itemType === 'item') {
      const profile = profiles.get(enumValue(inherited(chain, 'ItemProfileType')))
      if (typeof profile?.bIsConvertibleToCrate === 'boolean') {
        const convertible = profile.bIsConvertibleToCrate
        const reserveFlag = inherited(chain, 'bIsReservableWhenCrated')
        detail.cratePacking = { convertible,
          ...(convertible && (complete || typeof reserveFlag === 'boolean') ? { reservableWhenPacked: reserveFlag === true } : {}),
        }
      }
      return detail
    }
    if (itemType !== 'vehicle' && itemType !== 'structure') return detail
    const holds = components(chain)
    if (holds.length) detail.stockpileComponents = holds
    if (itemType === 'structure') return detail

    const row = vehicles.get(lower)
    const filters = (row?.ItemSlotFilters ?? []).flatMap((filter, slot) => {
      const allowedItems = [filter.CodeName, ...(filter.ExtraCodeNames ?? [])].filter(code)
      return allowedItems.length ? [{ slot: slot + 1, allowedItems,
        ...(positive(filter.StackLimit) ? { stackLimit: filter.StackLimit } : {}),
      }] : []
    })
    if (filters.length) detail.cargoSlotFilters = filters

    const notStockpilable = inherited(chain, 'bIsStockpilable') === false
    const reserveFlag = inherited(chain, 'bIsReserveStockpiled')
    const result = {}
    if (notStockpilable) result.publicDepots = []
    else if (complete && row && aircraft.size && ships.size && depotConfigs.every(([, config]) => config?.configs)) {
      const move = chain.find(layer => Object.hasOwn(layer.props, 'CharacterMovement'))
      const movement = properties(move && object(move.props.CharacterMovement, move.data))
      // Water-only simple movement covers Barge, which lacks a propeller ship-table row.
      const water = ships.has(lower) || (movement.MaxWalkSpeed === 0 && positive(movement.MaxSwimSpeed))
      const medium = aircraft.has(lower) ? 'air' : water ? 'water' : 'land'
      result.medium = medium
      const compatible = depotConfigs.filter(([, depot]) => depot.configs.some(config =>
        config.type === 'Vehicles' && !config.listType && !config.itemCategoryFilter &&
        (!config.validEntries || config.validEntries.some(key => typeof key === 'string' && key.toLowerCase() === lower))
      ) && (medium === 'land' || (medium === 'water' ? depot.allowWaterVehicles : depot.allowAirVehicles) === true)).map(([key]) => key)
      if (compatible.length) result.publicDepots = compatible
    }
    if (typeof reserveFlag === 'boolean') result.reserveFlag = reserveFlag
    if (Object.keys(result).length) detail.vehicleStockpile = result
    return detail
  }
}
