import positions from '../../parser/data/positions-current.json' with { type: 'json' }

// A shippable has one report row with separate loose and crated counts.
export const eligibleCodes = {
  frontline: positions.inventory,
  stockpile: [...new Set([...positions.stockpile, ...positions.seaportVehicles])],
}
const allowed = Object.fromEntries(Object.entries(eligibleCodes).map(([k, v]) => [k, new Set(v)]))
const emptyList = () => ({ include: [], exclude: [] })
export const defaultSettings = () => ({
  version: 2, warden: true, configure: false, hiddenCrates: [], hiddenItems: [],
  targetShirts: 200, targetShirtCrates: 200, display: { frontline: emptyList(), stockpile: emptyList() },
})

export function rowPreference(settings, mode, code) {
  const list = settings.display?.[mode]
  return list?.exclude.includes(code) ? 'hide' : list?.include.includes(code) ? 'show' : 'auto'
}

export function setRowPreference(settings, mode, code, value) {
  if (!allowed[mode]?.has(code) || !['auto', 'show', 'hide'].includes(value)) return
  const { include, exclude } = settings.display[mode]
  settings.display[mode] = {
    include: value === 'show' ? [...new Set([...include, code])] : include.filter(c => c !== code),
    exclude: value === 'hide' ? [...new Set([...exclude, code])] : exclude.filter(c => c !== code),
  }
}

export function resetMode(settings, mode) {
  settings.display[mode] = emptyList()
}

// Shared by local settings and imported planner state. Older v2 settings lacked display lists.
export function normalizeSettings(saved) {
  const settings = defaultSettings()
  if (saved?.version !== settings.version) return settings
  for (const key of ['warden', 'configure']) if (typeof saved[key] === 'boolean') settings[key] = saved[key]
  for (const key of ['targetShirts', 'targetShirtCrates']) {
    const n = Number(saved[key])
    if (saved[key] != null && Number.isFinite(n) && n >= 0) settings[key] = n
  }
  const codes = a => Array.isArray(a) ? [...new Set(a.filter(c => typeof c === 'string'))] : []
  for (const key of ['hiddenItems', 'hiddenCrates']) settings[key] = codes(saved[key])
  for (const mode of Object.keys(allowed)) {
    const list = saved.display?.[mode]
    const exclude = codes(list?.exclude).filter(c => allowed[mode].has(c))
    const include = codes(list?.include).filter(c => allowed[mode].has(c) && !exclude.includes(c))
    settings.display[mode] = { include, exclude }
  }
  return settings
}

export function mergePlannerSettings(settings, saved = {}) {
  const { warden, configure, hiddenCrates, targetShirts, targetShirtCrates } = saved
  const planner = Object.fromEntries(Object.entries({ warden, configure, hiddenCrates, targetShirts, targetShirtCrates }).filter(([, v]) => v !== undefined))
  return normalizeSettings({ ...settings, ...planner, display: {
    frontline: settings.display.frontline, stockpile: saved.display?.stockpile ?? settings.display.stockpile,
  } })
}

export function loadSettings(storage) {
  try { return normalizeSettings(JSON.parse(storage.getItem('settings'))) }
  catch { return defaultSettings() }
}
