import { metadata } from '../game-data.mjs'
import { defaultSettings, eligibleCodes, normalizeSettings } from '../components/report-settings.mjs'
import { columnStats } from './frontline-stats.mjs'
import { MAX_ITEM_FORMULA } from './formula.mjs'
import { relevantItems } from '../components/items.js'
import { frontlineOrder, midlineOrder, defaultFilters } from './layout.mjs'
import { clampCrates } from './quantities.mjs'

export const PROFILE_KEY = 'foxhole.report-profiles.v1'
export const catalog = {
  frontline: [...new Set([...frontlineOrder.filter(Boolean), ...eligibleCodes.frontline])].filter(code => metadata[code]),
  midline: [...new Set([...midlineOrder.filter(Boolean), ...eligibleCodes.stockpile])].filter(code => metadata[code]?.quantityPerCrate > 0),
}
const allowed = Object.fromEntries(Object.entries(catalog).map(([mode, codes]) => [mode, new Set(codes)]))
const cleanCodes = (value, codes) => Array.isArray(value) ? [...new Set(value.slice(0, 1000).filter(code => codes.has(code)))] : []
const text = (value, size) => typeof value === 'string' ? value.trim().slice(0, size) : ''
const numeric = (value, defaultValue, max) => Number.isFinite(value) && value >= 0 ? Math.min(value, max) : defaultValue
const shirtTarget = (value, defaultValue, max) => numeric(typeof value === 'string' && value.trim() ? Number(value) : value, defaultValue, max)
export function defaultFormula(code, warden) {
  if (metadata[code]?.warden !== undefined && metadata[code].warden !== warden) return '0'
  const target = relevantItems[code]?.target
  const factor = typeof target === 'number' ? target : target?.[warden ? 'warden' : 'collie']
  return factor ? `${factor} * targetShirts / 100` : '0'
}
export function defaultProfile(mode, legacy) {
  const original = normalizeSettings(legacy)
  const list = original.display[mode === 'frontline' ? mode : 'stockpile']
  const order = (mode === 'frontline' ? frontlineOrder : midlineOrder).filter(code => {
    if (list.exclude.includes(code)) return false
    if (mode !== 'frontline') return true
    const side = relevantItems[code]?.defaultSide
    if (side) return side === (original.warden ? 'warden' : 'colonial')
    const item = metadata[code]
    if (item?.itemCategory === 'Uniforms' && typeof item.warden === 'boolean') return item.warden === original.warden
    return true
  })
  const extras = list.include.filter(code => allowed[mode].has(code) && !order.includes(code))
  if (extras.length) order.push(null, ...extras)
  return {
    ...(mode === 'frontline' && { shortNames: {}, stats: columnStats() }),
    order, formulas: {}, targets: {}, zero: Object.fromEntries(list.include.filter(code => allowed[mode].has(code)).map(code => [code, true])),
    filters: mode === 'midline' ? defaultFilters.map(({name, codes}) => ({ name, codes: cleanCodes(codes, allowed.midline) })) : [],
    warden: original.warden, targetShirts: original.targetShirts, targetShirtCrates: original.targetShirtCrates,
    hiddenItems: cleanCodes(original.hiddenItems, allowed.frontline), hiddenCrates: cleanCodes(original.hiddenCrates, allowed.midline),
    hideZero: false, hideFiltered: false,
  }
}

export function normalizeProfile(mode, value, legacy) {
  const p = defaultProfile(mode, legacy)
  const codes = allowed[mode]
  if (!value || typeof value !== 'object') return p
  if (Array.isArray(value.order)) {
    const seen = new Set()
    p.order = value.order.slice(0, 800).filter(code => {
      if (code === null) return true
      if (!codes.has(code) || seen.has(code)) return false
      seen.add(code)
      return true
    })
  }
  if (mode === 'frontline' && Array.isArray(value.stats)) p.stats = columnStats(value.stats)
  p.warden = typeof value.warden === 'boolean' ? value.warden : p.warden
  p.targetShirts = shirtTarget(value.targetShirts, p.targetShirts, 10000)
  p.targetShirtCrates = shirtTarget(value.targetShirtCrates, p.targetShirtCrates, 1000)
  p.hiddenItems = cleanCodes(value.hiddenItems, allowed.frontline)
  p.hiddenCrates = cleanCodes(value.hiddenCrates, allowed.midline)
  p.hideZero = value.hideZero === true
  p.hideFiltered = value.hideFiltered === true
  for (const code of codes) {
    if (typeof value.zero?.[code] === 'boolean') p.zero[code] = value.zero[code]
    if (p.shortNames && value.shortNames?.[code]) {
      const label = text(value.shortNames[code], 40).replace(/[\x00-\x1f\x7f]/g, '')
      if (label) p.shortNames[code] = label
    }
    if (mode === 'frontline' && typeof value.formulas?.[code] === 'string' && value.formulas[code].length <= MAX_ITEM_FORMULA) p.formulas[code] = value.formulas[code]
    if (mode === 'midline' && Number.isFinite(value.targets?.[code]) && value.targets[code] >= 0) p.targets[code] = clampCrates(Math.round(value.targets[code]))
  }
  if (mode === 'midline' && Array.isArray(value.filters)) {
    p.filters = value.filters.slice(0, 32).map(filter => ({ name: text(filter?.name, 40) || 'filter', codes: cleanCodes(filter?.codes, codes) }))
  }
  return p
}

export function loadProfiles(mode, storage, legacy) {
  let data
  try { data = JSON.parse(storage?.getItem(PROFILE_KEY))?.[mode] } catch { /* use defaults */ }
  return normalizeProfiles(mode, data, legacy)
}

const savedDefault = data => Array.isArray(data?.entries) ? data.entries.find(entry => entry?.id === 'default') : undefined
const midlineView = value => ({
  targetShirtCrates: shirtTarget(value?.targetShirtCrates, defaultSettings().targetShirtCrates, 1000),
  hiddenCrates: cleanCodes(value?.hiddenCrates, allowed.midline),
  hideZero: value?.hideZero === true,
  hideFiltered: value?.hideFiltered === true,
})
function freezeProfile(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freezeProfile)
    Object.freeze(value)
  }
}

function normalizeProfiles(mode, data, legacy) {
  // Older saves stored faction on each entry, including an editable default.
  // Split once on read, without losing edits or copying them to the other side.
  const midline = mode === 'midline'
  const old = profileList(mode, data, legacy, savedDefault(data))
  const selected = old.entries.find(e => e.id === old.active)
  const faction = data?.faction ?? (selected.profile.warden ? 'warden' : 'colonial')
  const split = data?.warden || data?.colonial
  function side(key) {
    const warden = key === 'warden'
    const saved = data?.[key]
    // A bare { warden } lacks the settings version and normalizes to Warden.
    const settings = { ...defaultSettings(), warden }
    const list = profileList(mode, saved, settings)
    const base = list.entries[0]
    freezeProfile(base.profile)
    const savedView = savedDefault(saved)?.view
    if (midline) {
      base.view = midlineView(savedView)
    } else {
      base.view = { hiddenItems: cleanCodes(savedView?.hiddenItems, allowed.frontline) }
      base.autoShirts = true
      if (Number.isFinite(saved?.entries?.[0]?.shirts)) base.shirts = shirtTarget(saved.entries[0].shirts, 200, 10000)
    }
    if (!saved && (!midline || !split)) {
      const [prev, ...custom] = old.entries
      list.entries.push(...custom.filter(entry => entry.profile.warden === warden))
      list.next = midline ? old.next : Math.max(1, ...list.entries.slice(1).map(e => Number(e.id.slice(7)) + 1))
      if (prev.profile.warden === warden) {
        let edited
        if (midline) {
          const view = savedDefault(data)?.profile
          base.view = midlineView({ ...normalizeSettings(legacy),
            ...(legacy?.version === settings.version && { hideZero: legacy.hideZero, hideFiltered: legacy.hideFiltered }), ...view })
          // These are the editable layout/plan fields, not transient view or frontline preferences.
          edited = ['order', 'zero', 'targets', 'filters'].some(field =>
            JSON.stringify(prev.profile[field]) !== JSON.stringify(base.profile[field]))
        } else {
          const { targetShirts } = prev.profile
          edited = JSON.stringify({ ...prev.profile, targetShirts:200 }) !== JSON.stringify(base.profile)
          if (!edited && !prev.autoShirts) base.shirts = targetShirts
        }
        if (edited) {
          let n = list.next++
          if (midline && n > 9999999) {
            // Even an exhausted counter must not discard an edited legacy default.
            const used = new Set(list.entries.map(entry => entry.id))
            n = 1
            while (used.has(`custom-${n}`)) n++
            list.next = 10000000
          }
          const id = `custom-${n}`
          list.entries.push({ id, name:'previous default', profile:midline ? { ...prev.profile, ...base.view, hiddenCrates:[...base.view.hiddenCrates] } : prev.profile })
          if (selected === prev) list.active = id
        }
      }
      if (selected !== prev && selected.profile.warden === warden) list.active = selected.id
    }
    for (const entry of list.entries) if (entry !== base) entry.profile.warden = warden
    return list
  }
  return { faction:faction === 'colonial' ? 'colonial' : 'warden', warden:side('warden'), colonial:side('colonial') }
}

// Only the old unsplit list had an editable default. Faction lists keep
// the canonical layout from fallback() and restore view preferences separately.
function profileList(mode, data, legacy, editedDefault) {
  const fallback = () => ({ active: 'default', next: 1, entries: [{ id: 'default', name: 'default', profile: defaultProfile(mode, legacy),
    ...(mode === 'frontline' && { autoShirts: (legacy?.targetShirts ?? 200) === 200 }) }] })
  try {
    if (!Array.isArray(data?.entries)) return fallback()
    const result = fallback()
    if (editedDefault?.profile) {
      result.entries[0].profile = normalizeProfile(mode, editedDefault.profile, legacy)
      // Existing numeric preferences (even 200) predate the automatic scan target.
      if (mode === 'frontline') result.entries[0].autoShirts = editedDefault.autoShirts === true
    }
    const seen = new Set()
    // A formerly editable default can add one entry to a full legacy list.
    for (const entry of data.entries.slice(0, 26)) {
      if (!/^custom-[1-9]\d{0,6}$/.test(entry?.id) || seen.has(entry.id)) continue
      seen.add(entry.id)
      const n = Number(entry.id.slice(7))
      result.next = Math.max(result.next, n + 1)
      result.entries.push({ id: entry.id, name: text(entry.name, 40) || `custom #${n}`, profile: normalizeProfile(mode, entry.profile, legacy) })
    }
    result.next = Math.max(result.next, Math.round(numeric(data.next, 1, mode === 'midline' ? 10000000 : 9999999)))
    if (result.entries.some(entry => entry.id === data.active)) result.active = data.active
    return result
  } catch { return fallback() }
}

// Compare against the last local snapshot, including after a failed save.
// Keep untouched entries from storage. Never combine edits within an entry
// or guess the identity of profiles after concurrent additions/deletions.
function reconcileProfiles(current, value, baseline) {
  if (JSON.stringify(current) === baseline) return value
  const before = JSON.parse(baseline)
  if (before.faction) {
    for (const side of ['warden', 'colonial']) {
      const prior = JSON.stringify(before[side])
      if (JSON.stringify(value[side]) === prior) continue
      current[side] = reconcileProfiles(current[side], value[side], prior)
      if (!current[side]) return null
    }
    if (value.faction !== before.faction) current.faction = value.faction
    return current
  }
  const sameList = list => list.next === before.next && list.entries.length === before.entries.length
    && list.entries.every((entry, i) => entry.id === before.entries[i].id)
  if (!sameList(current) || !sameList(value)) return null
  for (const [i, entry] of value.entries.entries()) {
    const prior = JSON.stringify(before.entries[i])
    if (JSON.stringify(entry) === prior) continue
    if (JSON.stringify(current.entries[i]) !== prior) return null
    current.entries[i] = entry
  }
  if (value.active !== before.active) current.active = value.active
  return current
}

export function saveProfiles(mode, storage, value, baseline, legacy) {
  try {
    // A read failure isn't malformed JSON: don't overwrite the other mode
    // when the browser temporarily refuses access to its saved profiles.
    const raw = storage.getItem(PROFILE_KEY)
    let saved
    try { saved = JSON.parse(raw) } catch { /* replace damaged settings */ }
    const latest = saved?.[mode]
    if (mode === 'midline') value = normalizeProfiles(mode, value, legacy)
    const next = !baseline || JSON.stringify(latest) === baseline ? value
      : reconcileProfiles(normalizeProfiles(mode, latest, legacy), value, baseline)
    if (!next) return 'conflict'
    storage.setItem(PROFILE_KEY, JSON.stringify({ ...saved, [mode]: next }))
    return true
  } catch { return false }
}

export function rowGroups(order, keepEmpty = false) {
  const groups = [[]]
  for (const code of order) {
    if (code === null) groups.push([])
    else groups.at(-1).push(code)
  }
  return keepEmpty ? groups : groups.filter(group => group.length)
}
