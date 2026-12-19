import { parseFormula } from './formula.mjs'

export const STAT_SLOTS = 16
// The combined live-guns expression is longer than an individual item target.
export const MAX_STAT_FORMULA = 1024
const sum = codes => codes.split(' ').map(code => `counts.${code}`).join(' + ')
const rifles = sum('RifleW RifleC RifleLightW RifleLightC RifleAutomaticW RifleAutomaticC RifleLongW RifleLongC RifleHeavyC SniperRifleW SniperRifleC')
const smgs = sum('SMGW SMGC SMGHeavyW SMGHeavyC')
const assault = sum('AssaultRifleHeavyW AssaultRifleW AssaultRifleHeavyC')
const live = (items, ammo) => `min(${items}, round(counts.${ammo} / 3))`
const defaults = {
  0: ['live guns', [live(rifles, 'RifleAmmo'), live(smgs, 'SMGAmmo'), live(assault, 'AssaultRifleAmmo'),
    live(sum('ShotgunW ShotgunC'), 'ShotgunAmmo'), live('counts.RifleHeavyW', 'RevolverAmmo')].join(' +\n')],
  1: ['hammers', 'counts.WorkHammer'],
  2: ['rifles', rifles],
  3: ['grenades', sum('HEGrenade GrenadeW GrenadeC StickyBomb ATRPGLightC ATGrenadeW GreenAsh SmokeGrenade')],
  6: ['AT rifles', sum('ATRifleW ATRifleTC ATRifleSniperC ATRifleLightC ATRifleAutomaticW ATRifleAssaultW')],
  10: ['SMGs', smgs],
  11: ['assault rifles', assault],
  13: ['shells', sum('MortarAmmo MortarAmmoSH MortarAmmoFL MortarAmmoFlame')],
}

export function columnStats(saved) {
  return Array.from({ length: STAT_SLOTS }, (_, index) => {
    const [text = '', formula = ''] = defaults[index] ?? []
    const slot = saved?.[index]
    return {
      text: typeof slot?.text === 'string' ? slot.text.slice(0, 40).replace(/[\x00-\x1f\x7f]/g, '') : text,
      formula: typeof slot?.formula === 'string' && slot.formula.length <= MAX_STAT_FORMULA ? slot.formula : formula,
    }
  })
}

export function displayStat({ text, formula }, context) {
  if (!formula.trim()) return { label: text.trim() }
  try {
    const value = parseFormula(formula, MAX_STAT_FORMULA)(context)
    if (!Number.isFinite(value)) return { error: 'no finite value for these counts' }
    return { label: `${Number(value.toFixed(2))} ${text.trim()}`.trim() }
  } catch (error) { return { error: error.message } }
}
