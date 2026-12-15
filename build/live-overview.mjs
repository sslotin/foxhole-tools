// FoxholeStats embeds one history per page. jsStates and the state stream
// contain only the latest reports, so neither can populate a rewind.
export function regionalHistory(identity, names, load, previous) {
  const reports = new Map(), jobs = new Map(), queue = []
  const controller = new AbortController()
  let running = 0, started = false
  const end = Date.parse(identity.capturedAt)
  // Reuse a verified prefix only until the next half-hour sample is due.
  // Keep the original timestamps (including the original chart cutoff).
  for (const region of names) {
    const report = previous?.get(region), prior = report?.charts
    if (prior && prior.warId === identity.warId && prior.warNumber === identity.warNumber &&
        prior.anchorMs === identity.anchorMs && Date.parse(prior.capturedAt) <= end &&
        end - report.activity.at(-1)[0] * 1000 < 30 * 60_000) reports.set(region, report)
  }

  function pump() {
    while (running < 3 && queue.length) {
      const region = queue.shift(), job = jobs.get(region)
      running++
      load(region, controller.signal).catch(() => undefined).then(report => {
        if (report && !controller.signal.aborted) reports.set(region, report)
        running--
        jobs.delete(region)
        job.resolve(controller.signal.aborted ? undefined : report?.charts)
        pump()
      })
    }
  }
  function enqueue(region, priority = false) {
    if (!jobs.has(region)) {
      jobs.set(region, Promise.withResolvers())
      queue.push(region)
    }
    const index = queue.indexOf(region)
    if (priority && index > 0) queue.unshift(...queue.splice(index, 1))
    pump()
    return jobs.get(region).promise
  }
  return {
    reports,
    chart(region) {
      const charts = reports.get(region)?.charts
      // Explicit chart requests check for new observations at this capture.
      return charts?.capturedAt === identity.capturedAt ? charts : enqueue(region, true)
    },
    overview() {
      if (!started) {
        started = true
        for (const region of names) if (!reports.has(region)) enqueue(region)
      }
      const regions = Object.fromEntries(Array.from(reports, ([name, report]) => [name, report.activity]))
      return { ...identity, pending: jobs.size > 0, regions }
    },
    stop() {
      controller.abort()
      queue.length = 0
      for (const job of jobs.values()) job.resolve()
      jobs.clear()
    },
  }
}
