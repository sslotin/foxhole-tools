const number = n => String(Number(n.toFixed(2)))
const positive = n => Number.isFinite(n) && n > 0
const stationLabel = station => station?.replace(/([a-z])([A-Z]|\d)/g, '$1 $2') ?? ''
const angle = n => `${number(n)}°`

function angles(lo, hi) {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null
  if (lo === hi) return angle(lo)
  // Reversed limits can describe a traverse through ±180°; don't reorder
  // them or subtract them as if they were ordinary linear endpoints.
  return `${angle(lo)} → ${angle(hi)}`
}

export function vehicleArmamentRows(v, push) {
  const s = v.seatData
  if (s?.stations?.length) {
    push('Documented seats', `${s.stations.length}${s.incomplete ? ' (incomplete export)' : ''}`, 'seatData')
    if (s.crewStations > 0) push('Documented crew stations', s.crewStations, 'seatData')
    if (s.passengerSeats > 0) push('Documented passenger seats', s.passengerSeats, 'seatData')
    if (s.unclassifiedSeats > 0) push('Seats without a role', s.unclassifiedSeats, 'seatData')
  }
  for (const arm of v.armaments ?? []) {
    const station = stationLabel(arm.station)
    const path = 'armaments'
    if (arm.kind === 'modular') {
      push(station ? `Optional mount · ${station}` : 'Optional mount', arm.itemCodeName, path, arm.itemCodeName)
    } else if (arm.kind === 'fixed') {
      push('Fixed weapon', arm.weaponName ?? arm.mountCodeName, path)
    } else {
      const kind = arm.kind === 'payload' ? 'Payload' : 'Weapon mount'
      const seat = station || (arm.seatIndex != null ? `Seat ${arm.seatIndex}` : arm.mountCodeName)
      const name = arm.stationName
      push(kind, name && !seat?.toLowerCase().startsWith(name.toLowerCase()) ? [seat, name].filter(Boolean).join(' · ') : seat, path)
    }
    for (const ammo of arm.ammoCodeNames ?? []) push('Ammo', ammo, path, ammo)
    if (arm.secondaryAmmoCodeName) push('Secondary ammo', arm.secondaryAmmoCodeName, path, arm.secondaryAmmoCodeName)

    const stats = []
    if (positive(arm.magazineSize)) stats.push(`Magazine: ${number(arm.magazineSize)}`)
    if (positive(arm.payloadCapacity)) stats.push(`${number(arm.payloadCapacity)} payload capacity`)
    if (positive(arm.reloadSeconds)) stats.push(`${number(arm.reloadSeconds)} s ${arm.requiresExternalReload || arm.onlyExternalReload ? 'external ' : ''}reload`)
    else if (arm.externalReloadUnresolved) stats.push('External reload (duration unknown)')
    if (positive(arm.ammoPerReloadOverride)) stats.push(`${number(arm.ammoPerReloadOverride)} rounds per reload`)
    if (arm.allowsMultiBarrelReload) stats.push('Multi-barrel reload supported')
    if (positive(arm.firingDurationSeconds)) stats.push(`${number(arm.firingDurationSeconds)} s firing duration`)
    if (positive(arm.shotIntervalSeconds)) stats.push(`${number(arm.shotIntervalSeconds)} s between shots`)
    if (positive(arm.releaseCooldownSeconds)) stats.push(`${number(arm.releaseCooldownSeconds)} s release cooldown`)
    if (positive(arm.maxRangeMeters)) {
      const min = positive(arm.minRangeMeters) && arm.minRangeMeters !== arm.maxRangeMeters ? `${number(arm.minRangeMeters)}–` : ''
      stats.push(`${min}${number(arm.maxRangeMeters)} m mount range`)
    }
    if (stats.length) push('Weapon stats', stats.join(' · '), path)

    const limits = []
    if (arm.kind === 'mount' || arm.minYawDegrees || arm.maxYawDegrees || arm.yawOffsetDegrees) {
      const yaw = arm.minYawDegrees === -180 && arm.maxYawDegrees === 180 ? '360°' : angles(arm.minYawDegrees, arm.maxYawDegrees)
      if (yaw) limits.push(`${yaw} traverse`)
      if (arm.yawOffsetDegrees) limits.push(`${angle(arm.yawOffsetDegrees)} yaw offset`)
    }
    if (arm.minPitchDegrees || arm.maxPitchDegrees) {
      const pitch = angles(arm.minPitchDegrees, arm.maxPitchDegrees)
      if (pitch) limits.push(`${pitch} pitch`)
    }
    if (positive(arm.maxHorizontalDeviationDegrees)) limits.push(`±${angle(arm.maxHorizontalDeviationDegrees)} aim deviation`)
    if (limits.length) push('Aim limits', limits.join(' · '), path)
  }
}
