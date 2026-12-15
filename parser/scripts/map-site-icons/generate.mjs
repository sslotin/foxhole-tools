// Steam public 27156687. Compile MapSiteIcons.csproj like map-terrain-extract
// (see map-data.md), then pass its DLL, the original PAK and a new staging
// directory. Review before installing the staged PNGs in public/map/site-icons.
import { execFileSync } from 'node:child_process'
import { basename } from 'node:path'
import atlas from '../../../public/map/atlas.json' with { type: 'json' }
import { mapSiteIcon } from '../../../src/war-map/map-site-icon.mjs'

const [dll, pak, output] = process.argv.slice(2)
if (!output) throw new Error('Usage: node generate.mjs <MapSiteIcons.dll> <original PAK> <new directory>')
const files = new Set()
for (const id of Object.keys(atlas.iconTypes)) {
  for (const team of ['NONE', 'WARDENS', 'COLONIALS']) {
    for (const flags of [0, 16]) files.add(basename(mapSiteIcon(Number(id), team, flags)))
  }
}
execFileSync('dotnet', [dll, pak, output, ...files], { stdio: 'inherit', timeout: 60000 })
