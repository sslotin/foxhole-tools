const MINUTES_PER_DAY = 24 * 60
const MS_PER_GAME_MINUTE = 2_500
const MS_PER_HOUR = 60 * 60 * 1_000
const pad = value => String(value).padStart(2, '0')

export function dayPhase(now) {
  const local = new Date(now)
  const intoHour = (local.getMinutes() * 60 + local.getSeconds()) * 1_000 + local.getMilliseconds()
  const minute = (360 + Math.floor(intoHour / MS_PER_GAME_MINUTE)) % MINUTES_PER_DAY
  return {
    time: `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`,
    light: minute >= 360 && minute < 1080 ? 'day' : 'night',
    percent: intoHour / MS_PER_HOUR * 100,
  }
}

export function scanAge(at, now) {
  if (!Number.isSafeInteger(at) || at < 0) return null
  const seconds = Math.max(0, Math.floor((now - at) / 1_000))
  return `${Math.floor(seconds / 60)}:${pad(seconds % 60)}`
}
