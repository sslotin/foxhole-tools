import { cratedCodes } from '../../parser/csv-parser.js'
import { metadata, mpfPacks } from '../game-data.mjs'

export function shippableUnitsPerCrate(code) {
  const pack = mpfPacks[code]
  // Some stockpile crates have no MPF recipe. Only MPF packs get a delivery bonus.
  return pack ? pack.basePackSize + (metadata[code].vehiclesPerCrateBonus ?? 0) : 3
}

export function unitsPerCrate(code) {
  if (!cratedCodes.has(code)) return null
  return metadata[code].quantityPerCrate || shippableUnitsPerCrate(code)
}
