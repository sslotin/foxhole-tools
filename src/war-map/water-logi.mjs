import vehicles from './routing-vehicles.mjs'
import { sourceKey } from './routing-graph.mjs'

// One full shipload of ordinary crates, not a time comparison for equal loads.
// A truck rolls onto the Aquatipper. Each of the Ironship's five packaged
// trucks needs a lift at each bank (wiki revisions 135426 and 135428).
const truck = vehicles.TruckW.itemHolderCapacity
const loads = {
  barge: { crates:truck + vehicles.Barge.itemHolderCapacity, lifts:0 },
  freighter: { crates:5*truck + vehicles.Freighter.itemHolderCapacity, lifts:10 },
}
export function batchCost(vessel, landSeconds, sailingSeconds) {
  const { crates,lifts } = loads[vessel]
  const runs = Math.ceil(crates/truck), craneSeconds = lifts * 10
  return { crates, runs, craneSeconds, landSeconds, sailingSeconds,
    seconds:landSeconds*runs + sailingSeconds + craneSeconds }
}

export const seaport = p => p?.storage?.iconType === 52
const key = p => sourceKey({ ...p.storage, region:p.region })
export function transferPorts(points) {
  const ports = points.filter(seaport)
  if (ports.length > 2) return { issue:'One sailing per water logi route. Clear waypoints to start another.' }
  if (ports.length === 2 && key(ports[0]) === key(ports[1])) return { issue:'Choose a different arrival seaport.' }
  const first = points.indexOf(ports[0])
  if (ports.length && points[first + 1] && points[first + 1] !== ports[1])
    return { issue:'Select the arrival seaport marker next.' }
  return { ports, first }
}

// Use explicit port identities to change networks, never a segment from a
// truck stop to open water. The unmeasured quayside gaps stay off the map.
export function planWaterLogi(points, drive, sail) {
  const { ports, first, issue } = transferPorts(points)
  if (issue) return { issue }
  const before = drive(first < 0 ? points : points.slice(0,first + 1))
  if (before.issue || ports.length < 2) return before
  const sea = sail(ports)
  if (sea.issue) return { issue:'No verified sailing route between these seaports.' }
  const after = drive(points.slice(first + 1))
  if (after.issue) return after
  const start = before.results[0], end = after.results[0]
  const land = [start.route,end.route]
  const sum = field => land.reduce((total,part) => total + (part[field] ?? 0),0)
  const results = sea.results.filter(s => Object.hasOwn(loads,s.profile.id)).map(result => {
    const { route, profile } = result
    const cost = batchCost(profile.id,sum('seconds'),route.seconds)
    return { ...result, truckEnd:end, cost,
      snapMetres:Math.max(start.snapMetres,end.snapMetres), quayGap:Math.max(start.quayGap,end.quayGap),
      route:{ ...route, seconds:cost.seconds, borders:sum('borders')*cost.runs + route.borders,
        metres:sum('metres') + route.metres, terrain:land.some(r => r.terrain), bridge:land.some(r => r.bridge),
        landShapes:land.map(r => r.shape).filter(shape => shape.length > 1),
        snaps:[...start.route.snaps.slice(0,-1), ...route.snaps, ...end.route.snaps.slice(1)] } }
  })
  return results.length ? { results } : { issue:'No supported cargo vessel on this route.' }
}
