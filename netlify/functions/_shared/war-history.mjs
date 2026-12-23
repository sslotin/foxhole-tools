import { DAY_MS, LEGACY_HISTORY_ICONS, appendDay, decodeDay, encodeDay, hasExtendedMarkers, validateHistoryIndex } from '../../../src/war-map/history-codec.mjs'
import { condition } from './casualties.mjs'

const indexKey = 'history-v1/index'
const dayKey = ({ warId, warNumber, anchorMs }, day) =>
  `history-v1/${warNumber}/${anchorMs}/${Buffer.from(warId).toString('base64url')}/${day}`

export const sameWar = (a, b) => a.warNumber === b.warNumber && a.warId === b.warId && a.anchorMs === b.anchorMs

function verifyDay(raw, war, day) {
  if (!sameWar(raw, war) || raw.day !== day) throw new Error('War history mismatch')
}

export async function readHistory(db, query) {
  const index = await db.get(indexKey, { type: 'json' })
  if (!index) return null
  validateHistoryIndex(index)
  if (query.index) return index
  const war = index.wars.find(w => w.warNumber === query.war)
  if (!war?.days.includes(query.day)) return null
  const raw = await db.get(dayKey(war, query.day), { type: 'json' })
  if (!raw) return null
  verifyDay(raw, war, query.day)
  decodeDay(raw)
  return raw
}

// Publish only committed partitions. Recheck even on ordinary appends so a
// timeout between the two writes repairs itself on the next poll.
async function publishDay(db, signal, identity, day) {
  for (let attempt = 0; attempt < 4; attempt++) {
    signal.throwIfAborted()
    const record = await db.getWithMetadata(indexKey, { type: 'json' })
    const index = record ? validateHistoryIndex(record.data) : { schemaVersion: 1, wars: [] }
    const war = index.wars.find(w => w.warNumber === identity.warNumber)
    if (war && !sameWar(war, identity)) throw new Error('Ambiguous war number')
    if (war?.days.includes(day)) return
    const wars = index.wars.filter(w => w !== war)
    const days = [...(war?.days ?? []), day].sort((a, b) => a - b)
    wars.push({ ...identity, days })
    wars.sort((a, b) => a.warNumber - b.warNumber)
    const next = validateHistoryIndex({ schemaVersion: 1, wars })
    signal.throwIfAborted()
    if ((await db.setJSON(indexKey, next, condition(record))).modified) return
  }
  throw new Error('War history index contention')
}

function encodePoll(encode, sample) {
  try {
    return encode(sample)
  } catch (error) {
    if (!sample.markers) throw error
  }
  // Retry the whole roster, not just oversized regions: clients must be
  // able to distinguish extended observations from base/storage-only polls.
  if (hasExtendedMarkers(sample.markers)) {
    const markers = Object.fromEntries(Object.entries(sample.markers).map(([name, items]) =>
      [name, items.filter(item => LEGACY_HISTORY_ICONS.has(item[2]))]))
    console.warn('Retrying with only base and storage markers: map exceeds extended history limits')
    try {
      return encode({ ...sample, markers })
    } catch { /* Even the original marker set can exceed the daily limits. */ }
  }
  console.warn('Recording counters without markers: map exceeds history limits')
  return encode({ ...sample, markers: null })
}

export async function storeHistory(db, signal, identity, sample) {
  const day = Math.floor((sample.at - identity.anchorMs) / DAY_MS)
  const key = dayKey(identity, day)
  for (let attempt = 0; attempt < 4; attempt++) {
    signal.throwIfAborted()
    const record = await db.getWithMetadata(key, { type: 'json' })
    if (record) verifyDay(record.data, identity, day)
    const encode = row => record ? appendDay(record.data, row) : encodeDay({ ...identity, day }, [row])
    const next = encodePoll(encode, sample)
    signal.throwIfAborted()
    if (!next || (await db.setJSON(key, next, condition(record))).modified) {
      return publishDay(db, signal, identity, day)
    }
  }
  throw new Error('War history day contention')
}
