const depotLabels = { StorageFacility: 'Storage Depot', Seaport: 'Seaport', AircraftDepot: 'Aircraft Depot' }
const words = name => name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
const capacity = n => n.toLocaleString('en-US')

export function stockpileDetailRows(v, push) {
  const packing = v.cratePacking
  if (packing?.convertible === true) {
    const status = packing.reservableWhenPacked === true ? 'Yes (reservable crate)'
      : packing.reservableWhenPacked === false ? 'Yes (public crate)' : 'Yes'
    push('Packable into a crate', status, 'cratePacking')
  } else if (packing?.convertible === false) {
    push('Packable into a crate', 'No', 'cratePacking')
  }
  const depots = v.vehicleStockpile?.publicDepots
  if (depots) push('Public depot types', depots.map(key => depotLabels[key] ?? key).join(', ') || 'None', 'vehicleStockpile.publicDepots')
  for (const filter of v.cargoSlotFilters ?? []) {
    const label = `Restricted inventory slot ${filter.slot}${filter.stackLimit ? ` (stack ${capacity(filter.stackLimit)})` : ''}`
    const items = filter.allowedItems.map(code => ({ code, name: code }))
    push(label, items, 'cargoSlotFilters', items)
  }
  for (const [i, component] of (v.stockpileComponents ?? []).entries()) {
    const plus = i ? ` ${i + 1}` : ''
    if (component.type === 'ReserveStockpileComponent') {
      push('Reserve stockpiles', 'Supported here', 'stockpileComponents')
      continue
    }
    for (const config of component.configs ?? []) {
      const info = [config.totalLimit ? `${capacity(config.totalLimit)} total` : null,
        config.perEntryLimit ? `${capacity(config.perEntryLimit)} per type` : null,
        config.listType ? words(config.listType) : null,
      ].filter(Boolean).join('; ')
      const suffix = info ? ` (${info})` : ''
      const label = `${v.itemType === 'vehicle' ? 'Vehicle hold' : 'Stockpile'}${plus}`
      if (config.validEntries?.length) {
        const items = config.validEntries.map(code => ({ code, name: code }))
        push(`${label}: ${words(config.type)}${suffix}`, items, 'stockpileComponents', items)
      } else {
        push(label, `${words(config.type)}${suffix}`, 'stockpileComponents')
      }
    }
  }
}
