import { normalizeProfile } from './profiles.mjs'
import { groupScans } from './selection.mjs'

// A link contains only the selected scans and current rendering preferences.
// Local IDs, raw CSVs, unrelated profiles and recipient drafts never travel with it.
export function reportSnapshot(mode, history, state, profile, profileName, editing) {
  const frontline = mode === 'frontline'
  if (!state.targetIds.length && (frontline || !state.sourceIds.length)) return null
  const scans = new Map(history.map(scan => [scan.id, scan]))
  // Preserve the clock of the target timeline, even if a manually selected
  // reference came from another timeline at the same coordinates.
  const target = scans.get(state.targetIds[0])
  const latestAt = frontline && (target.latestAt ?? groupScans(history).find(group => group.scans.includes(target)).latestAt)
  function site(id) {
    const { savedAt, exportedAt, report, war, shard } = scans.get(id)
    const { hex, subhex, stockpileType, stockpileName, coords, items } = report
    return { hex, subhex, stockpileType, stockpileName, coords, savedAt, exportedAt: exportedAt ?? null,
      ...(war && { war }), ...(shard && { shard }), ...(frontline && id === target.id && { latestAt }),
      items: Object.fromEntries(Object.entries(items).filter(([, item]) => item.count > 0).map(([code, item]) => [code, item.count])),
    }
  }
  const { warden, order, targetShirts, hiddenItems, zero, formulas, shortNames, stats,
    targetShirtCrates, hiddenCrates, hideZero, hideFiltered, filters, targets } = profile
  return {
    targets: state.targetIds.map(site), sources: state.sourceIds.map(site), profileName, editing,
    profile: { warden, order, targetShirts, ...(frontline ? { hiddenItems, zero, formulas, shortNames, stats }
      : { targetShirtCrates, hiddenCrates, hideZero, hideFiltered, filters, targets }) },
    ...(!frontline && { shoppingList: state.shoppingList, autofillCount: state.autofillCount, transfer: state.transfer }),
  }
}

// Install a private copy into the link's in-memory profile list, not the user's store.
export function openSnapshot(mode, data, store) {
  const profile = normalizeProfile(mode, data.profile)
  store.faction = profile.warden ? 'warden' : 'colonial'
  const list = store[store.faction]
  if (data.profileName === 'default') {
    list.entries[0] = { id: 'default', name: 'default', profile, shirts: profile.targetShirts }
  } else {
    list.active = 'shared'
    list.entries.push({ id: list.active, name: data.profileName, profile })
  }
  const scans = [...data.targets, ...data.sources].map(({ savedAt, exportedAt, latestAt, war, shard, items, ...site }, index) => ({
    id: `shared:${index}`, shared: true, savedAt, exportedAt, latestAt, war, shard,
    report: { ...site, isStockpile: mode === 'midline',
      items: Object.fromEntries(Object.entries(items).map(([code, count]) => [code, { count }])) },
  }))
  const ids = scans.map(scan => scan.id)
  return { scans, state: {
    targetIds: ids.slice(0, data.targets.length), sourceIds: ids.slice(data.targets.length),
    shoppingList: data.shoppingList, autofillCount: data.autofillCount, transfer: data.transfer,
  } }
}
