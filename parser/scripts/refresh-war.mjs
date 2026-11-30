// Static hosts can run `npm run war:watch -- /path/to/served/war` alongside their web server.
// Vite uses the same collectors on demand. Only the small public JSON summaries are served.
import { execFile } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const root = fileURLToPath(new URL('../../', import.meta.url))
const run = promisify(execFile)
const feeds = ['activity', 'infrastructure', 'territory']
const period = 10 * 60_000

async function refreshFeed(directory, feed) {
  await mkdir(directory, { recursive: true })
  return run('python3', [resolve(root, `parser/scripts/war_${feed}.py`), '--output', resolve(directory, `${feed}.json`)],
    { cwd: root, timeout: 60_000, maxBuffer: 256_000 })
}
export async function refreshWar(directory = resolve(root, 'public/war')) {
  const results = await Promise.allSettled(feeds.map(feed => refreshFeed(directory,feed)))
  const failed = results.flatMap((r,i) => r.status === 'rejected' ? [`${feeds[i]}: ${r.reason.message}`] : [])
  if (failed.length) throw new Error(failed.join('\n'))
}

function middleware(directory) {
  const requests = new Map()
  return async (req, res, next) => {
    const feed = /^\/(\w+)\.json(?:\?|$)/.exec(req.url)?.[1]
    if (req.method !== 'GET' || !feeds.includes(feed)) return next()
    let record = requests.get(feed)
    if (!record || Date.now()-record.at >= period) {
      const pending = (async () => {
        let age
        try { age = Date.now()-Date.parse(JSON.parse(await readFile(resolve(directory, `${feed}.json`))).asOf) }
        catch { /* first visit to this feed */ }
        if (!(age >= 0 && age < period)) await refreshFeed(directory,feed)
      })().catch(e => console.warn('[war feeds]',e.message))
      record = { at: Date.now(), pending }; requests.set(feed,record)
    }
    await record.pending
    res.setHeader('Cache-Control','no-store'); next()
  }
}
export function warFeedsPlugin() {
  return { name: 'able-war-feeds',
    configureServer(s) { s.middlewares.use('/war', middleware(resolve(s.config.publicDir,'war'))) },
    configurePreviewServer(s) { s.middlewares.use('/war', middleware(resolve(s.config.root,s.config.build.outDir,'war'))) },
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), watch = args.includes('--watch')
  const directory = resolve(args.find(x=>x!=='--watch') || resolve(root,'public/war'))
  do {
    try { await refreshWar(directory) }
    catch (e) { console.error(e.message); if (!watch) process.exitCode = 1 }
    if (watch) await new Promise(done => setTimeout(done,period))
  } while (watch)
}
