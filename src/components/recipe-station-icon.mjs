import { gameIconUrl } from '../game-icon.mjs'
import { mapSiteIcon } from '../war-map/map-site-icon.mjs'

export function recipeStationIconUrl(key) {
  // The MassProduction catalog icon duplicates Factory; the map icon distinguishes them.
  if (key === 'MassProduction') return mapSiteIcon(51)
  return gameIconUrl(key === 'Garage' ? 'MapIconVehicle' : key)
}
