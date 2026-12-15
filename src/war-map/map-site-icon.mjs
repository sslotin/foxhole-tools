// Public War API iconType → cooked U68 texture in Textures/UI/MapIcons.
// A single relic texture covers all three IDs. Keep legacy asset names here,
// e.g. the refinery uses Manufacturing, and the oil field uses Fuel.
const structures = {
  8: 'MapIconForwardBase1',
  11: 'MapIconHospital',
  12: 'MapIconVehicle',
  17: 'MapIconManufacturing',
  18: 'Shipyard',
  19: 'MapIconTechCenter',
  27: 'MapIconsKeep',
  28: 'MapIconObservationTower',
  33: 'MapIconStorageFacility',
  34: 'MapIconFactory',
  35: 'MapIconSafehouse',
  39: 'MapIconConstructionYard',
  45: 'MapIconRelicBase',
  46: 'MapIconRelicBase',
  47: 'MapIconRelicBase',
  51: 'MapIconMassProductionFactory',
  52: 'MapIconSeaport',
  53: 'MapIconCoastalGun',
  56: 'MapIconTownBaseTier1',
  57: 'MapIconTownBaseTier2',
  58: 'MapIconTownBaseTier3',
  59: 'MapIconStormcannon',
  60: 'MapIconIntelcenter',
  75: 'MapIconFacilityMineOilRig',
  83: 'MapIconWeatherStation',
  84: 'MapIconMortarHouse',
  88: 'MapIconAircraftDepot',
  89: 'MapIconAircraftFactory',
  90: 'MapIconFortLargeRadar',
  91: 'MapIconAircraftRunwayT1',
  92: 'MapIconAircraftRunwayT2',
  97: 'MapIconAAGunAI',
}
const resources = {
  20: 'SalvageMapIcon',
  21: 'MapIconComponents',
  23: 'MapIconSulfur',
  32: 'MapIconSulfurMine',
  38: 'MapIconScrapMine',
  40: 'MapIconComponentMine',
  61: 'MapIconCoal',
  62: 'MapIconFuel',
}

// These fields and mines have a fixed palette regardless of team or report status.
export const hasResourceColor = iconType => Object.hasOwn(resources, iconType)

export function mapSiteIcon(iconType, teamId, flags = 0) {
  const root = '/map/site-icons/'
  if (hasResourceColor(iconType)) return `${root}${resources[iconType]}.png`
  if (!Object.hasOwn(structures, iconType)) return null
  if (flags & 16) {
    if (iconType >= 56 && iconType <= 58) return `${root}MapIconScorchedTown.png`
    teamId = 'NONE'
  }
  const variant = teamId === 'WARDENS' ? '-warden' : teamId === 'COLONIALS' ? '-colonial' : ''
  return `${root}${structures[iconType]}${variant}.png`
}
