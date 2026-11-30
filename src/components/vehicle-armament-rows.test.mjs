import { expect, it } from 'vitest'
import { vehicleArmamentRows } from './vehicle-armament-rows.mjs'

function rows(data) {
  const result = []
  vehicleArmamentRows(data, (...row) => result.push(row))
  return result
}

it('labels seated roles as documented, never as total crew or passenger capacity', () => {
  expect(rows({ seatData: {
    stations: [{ role: 'crew' }, { role: 'passenger' }, { role: 'unclassified' }],
    crewStations: 1, passengerSeats: 1, unclassifiedSeats: 1, incomplete: true,
  } })).toEqual([
    ['Documented seats', '3 (incomplete export)', 'seatData'], ['Documented crew stations', 1, 'seatData'],
    ['Documented passenger seats', 1, 'seatData'], ['Seats without a role', 1, 'seatData'],
  ])
  expect(rows({ vehicleData: { itemHolderCapacity: 15 } })).toEqual([])
})

it('renders linked ammo and differentiates seconds, distance limits and angular limits', () => {
  expect(rows({ armaments: [{
    kind: 'mount', station: 'GunnerSeat1', ammoCodeNames: ['Shell'], magazineSize: 1,
    reloadSeconds: 5.5, firingDurationSeconds: 2, minRangeMeters: 2.5, maxRangeMeters: 40,
    minYawDegrees: -180, maxYawDegrees: 180, minPitchDegrees: -10, maxPitchDegrees: 10, maxHorizontalDeviationDegrees: 30,
  }, {
    kind: 'mount', station: 'GunnerSeat2', ammoCodeNames: ['OtherShell'],
    minYawDegrees: 45, maxYawDegrees: -45, yawOffsetDegrees: 5,
  }] })).toEqual([
    ['Weapon mount', 'Gunner Seat 1', 'armaments'], ['Ammo', 'Shell', 'armaments', 'Shell'],
    ['Weapon stats', 'Magazine: 1 · 5.5 s reload · 2 s firing duration · 2.5–40 m mount range', 'armaments'],
    ['Aim limits', '360° traverse · -10° → 10° pitch · ±30° aim deviation', 'armaments'],
    ['Weapon mount', 'Gunner Seat 2', 'armaments'], ['Ammo', 'OtherShell', 'armaments', 'OtherShell'],
    ['Aim limits', '45° → -45° traverse · 5° yaw offset', 'armaments'],
  ])
})

it('keeps optional mounts and aircraft timing distinct', () => {
  expect(rows({ armaments: [
    { kind: 'modular', station: 'GunnerSeat2', itemCodeName: 'TripodGun' },
    { kind: 'fixed', weaponName: 'Machine Gun', shotIntervalSeconds: 0.2 },
    { kind: 'payload', seatIndex: 0, payloadCapacity: 2, releaseCooldownSeconds: 8 },
  ] })).toEqual([
    ['Optional mount · Gunner Seat 2', 'TripodGun', 'armaments', 'TripodGun'],
    ['Fixed weapon', 'Machine Gun', 'armaments'], ['Weapon stats', '0.2 s between shots', 'armaments'],
    ['Payload', 'Seat 0', 'armaments'], ['Weapon stats', '2 payload capacity · 8 s release cooldown', 'armaments'],
  ])
})
