const minute = 60_000
const day = 86_400
const phaseEnded = status => ['resistance', 'ended'].includes(status)

export function territorySnapshot(feed, activity, replay, now = Date.now()) {
  const snapshotAt = Date.parse(feed?.asOf), activityAt = Date.parse(activity?.asOf)
  const observed = Date.parse(feed?.point?.observedAt)
  const clock = replay ? activityAt : now
  if (feed?.schema !== 1 || activity?.warStatus !== 'active' || feed.warStatus !== 'active'
      || feed.warNumber !== activity.warNumber || feed.status !== 'ok'
      || !(Date.parse(activity.startTime) <= observed && observed <= snapshotAt && snapshotAt <= clock)
      || Date.parse(activity.endTime) <= clock
      || (replay ? snapshotAt !== activityAt : !(activityAt <= clock && clock - activityAt <= 60*minute))
      || clock - observed > 35*minute) return null
  return feed
}

export function territoryTrajectories(history, activity, current, replay, now = Date.now()) {
  const cutoff = replay ? Date.parse(activity?.asOf) : now
  const number = activity?.warNumber
  const allowLast = phaseEnded(activity?.warStatus) && Date.parse(activity?.endTime) <= cutoff
  if (replay && !Number.isFinite(cutoff)) return []
  const rows = Object.entries(history).flatMap(([key, [lastAt, points]]) => {
    const war = Number(key)
    const last = allowLast && war === number
    if (lastAt > cutoff || Number.isFinite(number) && war >= number && !last || !points.length) return []
    return [{ war, style: last ? 'last' : 'past', points }]
  })
  if (current?.series.length) rows.push({ war: number, style: 'current', points: current.series })
  return rows
}

const plot = { left: 46, right: 541, top: 30, bottom: 209 }
export function territoryPlot(trajectories, zoomed) {
  const latest = Math.max(0, ...trajectories.map(({points}) => points.at(-1)[0] / day))
  const step = latest <= 5 || zoomed ? 1 : latest <= 20 ? 5 : latest <= 50 ? 10 : 20
  const xMax = zoomed ? 3 : Math.max(step, Math.ceil(latest / step) * step)
  const x = seconds => plot.left + (plot.right - plot.left) * seconds / day / xMax
  const y = basisPoints => plot.bottom - (plot.bottom - plot.top) * basisPoints / 10000
  const curves = trajectories.map(({war, style, points}) => {
    let previous = null, end = null
    const path = []
    for (const point of points) {
      if (point === null) { previous = null; continue }
      if (point[0] / day > xMax) break
      const pos = [x(point[0]).toFixed(2), y(point[1]).toFixed(2)]
      path.push(`${previous ? 'L' : 'M'}${pos.join(',')}`)
      previous = end = pos
    }
    return { war, style, path: path.join(''), end }
  })
  return { ...plot, curves, days: Array.from({length: xMax / step + 1}, (_, i) => [i * step, x(i * step * day)]),
    percents: [0, 25, 50, 75, 100].map(p => [p, y(p*100)]) }
}
