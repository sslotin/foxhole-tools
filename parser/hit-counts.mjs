// U68's zero-inner-radius, linear radial path. Distance means blast origin to the
// hit location, NOT range from the shooter. Not every delivery uses this path.
export function linearBlastImpact(base, radiusCm, distanceCm) {
  if (!(base > 0) || !(radiusCm > 0) || !Number.isFinite(distanceCm) || distanceCm < 0) return null
  const f = Math.fround
  return f(f(base) * f(1 - Math.min(1, f(f(distanceCm) / f(radiusCm)))))
}

// U68 HP damage: subtract the resisted portion in float32, then quantize each hit,
// not the sum. Impact damage is AFTER blast geometry but BEFORE target resistance.
// Supplying the ammo table's Damage instead models a nominal full-strength hit.
export function hitCounts(impact, resistance, hp, disableFraction = 0) {
  const empty = { toKill: null, toDisable: null }
  if (!Number.isFinite(impact) || impact <= 0 || !Number.isFinite(resistance) || resistance >= 1 || !(hp > 0)) return empty
  const f = Math.fround, raw = f(impact)
  const remaining = f(raw - f(raw * f(resistance)))
  const hit = Math.floor(raw >= 1 ? Math.max(1, remaining) : remaining)
  if (hit < 1) return empty
  return { toKill: Math.ceil(hp / hit), toDisable: disableFraction > 0 && disableFraction < 1 ? Math.ceil(hp * disableFraction / hit) : null }
}
