import assert from 'node:assert/strict'
import evidence from './replay-wc143-recovery.json' with { type:'json' }

const teams = { W:'WARDENS', C:'COLONIALS', N:null }

// One pinned independent observation window. Never extrapolate this correction
// onto another war or silently overwrite a newly recovered primary report.
export function recoverWindow({world, ...charts}, regions) {
  const { bounds:[before,after], polls, events, source } = evidence
  assert.equal(world.warNumber,evidence.war)
  const index = world.graph.findIndex(r => r[0] === before)
  assert(index >= 0 && world.graph[index+1][0] === after)
  const coverage = { source, first:polls[0][0], last:polls.at(-1)[0] }
  const counts = new Map(regions.map(id => [id,charts[id].graph[index].slice(1,3)]))
  const owners = new Map(), recovered = []
  const ownerAt = (site,t) => world.map.findLast(r => r[0] <= t && r[1] === site)?.[2]
  const pending = world.map.filter(([t]) => t > before && t < after)
  const batch = world.map.filter(([t]) => t === after)
  const changes = Map.groupBy(events,e => e[0])
  for (const [t,w,c,wd,cd] of polls) {
    assert(t > before && t < after)
    for (const [,region,name,icon,from,to] of changes.get(t) ?? []) {
      const kind = icon >= 45 && icon <= 47 ? 'relic' : 'town'
      const matches = world.sites.flatMap((s,i) => s.kind === kind && s.name === name && world.regions[s.region].id === region ? [i] : [])
      assert.equal(matches.length,1,name)
      const [id] = matches, site = world.sites[id]
      if (icon === 33) {
        // Azmar was already counted once in this hold, but only on recovery.
        const storage = world.storage.filter(r => r[0] === after && r[1] === id && r[2] === icon && r[3] === teams[to])
        assert.equal(storage.length,1)
        assert(storage[0][4] <= t && ownerAt(id,t) === teams[to])
        storage[0][0] = t
        continue
      }
      assert.equal(owners.has(id) ? owners.get(id) : ownerAt(id,before),teams[from],name)
      owners.set(id,teams[to])
      const pair = counts.get(region)
      pair[0] += (to === 'W') - (from === 'W')
      pair[1] += (to === 'C') - (from === 'C')
      // Earlier minute-resolution reports already date the first four changes.
      const prior = pending.findIndex(r => r[1] === id && r[2] === teams[to] && r[0] <= t)
      if (prior >= 0) { pending.splice(prior,1); continue }
      recovered.push([t,id,teams[to]])
      if (to === 'N') (site.lostBy ??= {})[t] = teams[from]
    }
    changes.delete(t)
    let totalW = 0, totalC = 0
    for (const [region,[rw,rc]] of counts) {
      assert(rw >= 0 && rc >= 0)
      totalW += rw; totalC += rc
      charts[region].graph.push([t,rw,rc,null,null,null,null])
    }
    assert.deepEqual([totalW,totalC],[w,c])
    // Overlapping 30-minute estimates are rates, not additive totals. The
    // original regional overview remains sparse, including during this outage.
    world.graph.push([t,w,c,wd*2,cd*2,null,null])
  }
  assert.equal(changes.size,0)
  assert.equal(pending.length,0)
  assert.equal(batch.length,owners.size)
  for (const [id,team] of owners) {
    assert(batch.some(row => row[1] === id && row[2] === team))
    // A catch-up loss can name a different actor than the actual last hold.
    if (world.sites[id].lostBy) delete world.sites[id].lostBy[after]
  }
  for (const [region,pair] of counts) assert.deepEqual(pair,charts[region].graph[index+1].slice(1,3),region)
  const byTime = (a,b) => a[0]-b[0]
  world.map = world.map.filter(r => r[0] !== after).concat(recovered).sort(byTime)
  world.storage.sort(byTime)
  for (const chart of [world,...regions.map(id => charts[id])]) {
    chart.recovery = coverage
    chart.graph.sort(byTime)
  }
}
