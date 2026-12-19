import { hitCounts } from '../../parser/hit-counts.mjs'

// Binary resistances without logistics information. IncendiaryHighExplosive
// is a different mechanic and stays visible.
const hidden = new Set(['Karate', 'PoisonGas', 'GroundZero', 'Decay', 'Environment', 'Incendiary', 'Extinguishing'])
const damageLabel = dt => dt.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase())

// Rank ammunition by the first available tier, and damage types by their
// strongest round. Stable sorts retain catalog order for ties, including ∞.
const killKey = row => row.counts.find(c => c?.toKill != null)?.toKill ?? Infinity
function sortedGroup(group, ammo) {
  ammo.sort((a, b) => killKey(b) - killKey(a))
  return { ...group, ammo }
}
const strongest = group => killKey(group.ammo.at(-1))

// A single target is a one-column table. A family shares each ammo row across
// columns; a missing tier is not a zero or an inferred hit count.
export function articleDamage(members, blastPayloads) {
  const types = new Map(), options = new Map()
  members.forEach((member, tier) => {
    for (const a of member.destruction?.ammo ?? []) {
      const { code, damageType: dt } = a
      if (hidden.has(dt)) continue
      if (blastPayloads?.[code]?.radiusCm > 0) options.set(code, a)
      if (!types.has(dt)) types.set(dt, new Map())
      const ammo = types.get(dt)
      if (!ammo.has(code)) ammo.set(code, { code, label: a.label, hasIcon: a.hasIcon, counts: Array(members.length).fill(null) })
      ammo.get(code).counts[tier] = { toKill: a.toKill, toDisable: a.toDisable }
    }
  })
  const groups = Array.from(types, ([dt, byCode]) => {
    const resist = members.map(m => Math.round((m.resistances?.byDamageType?.[dt] ?? 1) * 100))
    const group = { dt, label: damageLabel(dt), resist }
    const baseline = sortedGroup(group, [...byCode.values()])
    return { group, byCode, baseline }
  })

  // Model only the affected group, starting in native order so ties after a
  // distance edit don't depend on the previous sort. Clearing restores it.
  function rowsFor(code, impact) {
    return groups.map(({ group, byCode, baseline }) => {
      if (impact == null || !byCode.has(code)) return baseline
      const ammo = Array.from(byCode.values(), row => {
        if (row.code !== code) return row
        const counts = members.map(member => {
          const target = member.destruction
          const round = target?.ammo?.find(a => a.code === code && a.damageType === group.dt)
          return round ? hitCounts(impact, round.mult, target.health, target.disablePercent) : null
        })
        return { ...row, counts }
      })
      return sortedGroup(group, ammo)
    }).sort((a, b) => strongest(b) - strongest(a))
  }
  return { rowsFor, options: [...options.values()].sort((a, b) => a.label.localeCompare(b.label)) }
}
