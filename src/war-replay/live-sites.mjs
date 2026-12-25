import { matchSubregion, nativeSiteIndex } from '../war-map/subregions.mjs'
import { upperBound } from './model.mjs'

// A tab can span many thousands of polls. Share closed blocks between
// immutable checkpoints instead of copying the entire clock on each poll.
function appendPoll(clock = [], t) {
  const tail = clock.at(-1)
  if (tail?.at(-1) === t) return clock
  if (!tail || tail.length >= 1024) return [...clock,[t]]
  return [...clock.slice(0,-1), [...tail,t]]
}

function pollAfter(clock, at) {
  const block = clock[upperBound(clock, at, times => times.at(-1))]
  return block?.[upperBound(block, at, t => t)]
}

// Full frames are downsampled to minutes. Keep just the changes between
// polls, plus their shared clock, so a late sampler row can be inserted
// between two sightings without moving a takeover to the latest refresh.
export function nativeEvidence(previous, regions, controls, t) {
  let runs = previous?.runs ?? new Map()
  for (const sites of nativeSiteIndex.values()) for (const site of sites) {
    if (!regions[site.region] && !runs.has(site)) continue
    const state = controls.get(site.id)
    const owner = state?.held ? state.owner : null
    const source = state?.held || state?.neutralAt != null ? 'native' : 'gap'
    const rows = runs.get(site) ?? [], last = rows.at(-1)
    if (last?.[1] === owner && last[2] === source) continue
    const earlier = last?.[0] === t ? rows.slice(0,-1) : rows
    if (runs === previous?.runs) runs = new Map(runs)
    runs.set(site, [...earlier, [t,owner,source]])
  }
  return { runs, start:previous?.start ?? t, clock:appendPoll(previous?.clock,t) }
}

function merge(dated, runs, clock) {
  let i = upperBound(dated, runs[0][0] - 1)
  const rows = dated.slice(0, i)
  for (const [j, run] of runs.entries()) {
    const [start, owner, source] = run
    const end = runs[j+1]?.[0] ?? Infinity
    // Never order two contradictory readings of the same second as a flip.
    // An agreeing baseline, however, confirms the direct sighting even
    // when it lands on the very first second of the run.
    const first = dated[i]
    if (first?.[0] !== start || (owner && first[1] === owner && first[2] === 'baseline')) rows.push(run)
    while (dated[i]?.[0] < end) {
      const row = dated[i++]
      const [at, team, from] = row
      // A sampler's first reading may confirm an uninterrupted hold already
      // dated by this tab. It must not reset that hold's capture age.
      if (from === 'baseline' && owner && owner === team && rows.at(-1)?.[1] === team) continue
      rows.push(row)
      // An unchanged marker still establishes control on the next poll
      // following a differing report. Never interpolate before that poll.
      if (team !== owner || (source === 'gap') !== (from === 'gap')) {
        const next = pollAfter(clock, at)
        if (next < end && next < (dated[i]?.[0] ?? Infinity)) rows.push([next,owner,source])
      }
    }
  }
  return rows
}

// Used only for live event cards and the labels on actual tab frames.
// A unique match keeps one capture ordinal and one chronological owner
// history. Never use these synthetic rows to date a storage completion.
export function liveSites(points, sites) {
  const evidence = points.at(-1)?.evidence
  if (!evidence) return sites
  const joined = sites.slice(), matches = new Map()
  for (const [i, site] of sites.entries()) {
    const anchor = matchSubregion(site.region, site.kind, site.name, site.coordinates)
    if (anchor) matches.set(anchor, matches.has(anchor) ? null : i)
  }
  for (const [anchor, runs] of evidence.runs) {
    const index = matches.get(anchor)
    if (index === null) continue
    if (index === undefined) {
      if (runs.some(row => row[2] !== 'gap')) joined.push({ ...anchor, nativeId:anchor.id, observations:runs })
    } else {
      const site = sites[index], dated = site.observations
      joined[index] = { ...site, nativeId:anchor.id, dated, observations:merge(dated, runs, evidence.clock) }
    }
  }
  return joined
}
