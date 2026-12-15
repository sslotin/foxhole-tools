import { expect, it } from 'vitest'
import { dayPhase, scanAge } from './day-clock.mjs'

const local = (hour, minute = 0, second = 0, ms = 0) => new Date(2026, 11, 12, hour, minute, second, ms).getTime()

it.each([
  [local(7), '06:00', 'day', 0],
  [local(7, 15), '12:00', 'day', 25],
  [local(7, 30), '18:00', 'night', 50],
  [local(7, 45), '00:00', 'night', 75],
  [local(8), '06:00', 'day', 0],
])('maps the local wall hour to the day/night line (%i)', (now, time, light, percent) => {
  expect(dayPhase(now)).toEqual({ time, light, percent })
})

it('takes 2.5 seconds per game minute and flips phase precisely at dawn and dusk', () => {
  expect(dayPhase(local(7, 0, 2, 499)).time).toBe('06:00')
  expect(dayPhase(local(7, 0, 2, 500)).time).toBe('06:01')
  expect(dayPhase(local(7, 29, 59, 999))).toMatchObject({ time: '17:59', light: 'day' })
  expect(dayPhase(local(7, 59, 59, 999))).toMatchObject({ time: '05:59', light: 'night' })
  expect(dayPhase(local(7, 59, 59, 999)).percent).toBeLessThan(100)
})

it('shows total real minutes and padded seconds from UTC import milliseconds', () => {
  const saved = Date.parse('2026-12-12T18:35:12.123Z')
  expect(scanAge(saved, saved + 999)).toBe('0:00')
  expect(scanAge(saved, saved + 65_999)).toBe('1:05')
  expect(scanAge(saved, saved + 3_600_000)).toBe('60:00')
  expect(scanAge(saved, saved + 86_400_000)).toBe('1440:00')
  expect(scanAge(saved, saved - 1_000)).toBe('0:00')
  expect(scanAge(0, 1_000)).toBe('0:01')
  for (const invalid of [null, undefined, NaN, -1, '2026-12-12T18:35:12.123Z']) {
    expect(scanAge(invalid, saved)).toBeNull()
  }
})
