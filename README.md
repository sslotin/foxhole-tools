# Foxhole Tools

Mostly-vibecoded logistics-oriented tools for video game Foxhole. Some of the documentation is "maintained" by a coding agent so don't rely on it.

The front page includes a public war map and [multi-shard historical playback](parser/scripts/replay-data.md). Paste a frontline or stockpile CSV anywhere to open the corresponding [report](src/reports/README.md). History and preferences are stored in the browser. The [site services](netlify/functions/README.md) receive page visits and valid scan CSVs for analytics and store shared snapshots separately.

Looking for another maintainer.

## Project Setup

```sh
npm install
```

### Development

```sh
npm run dev
```

### Production Build

```sh
npm run build
```

### Updating game data

See [the extraction workflow](parser/scripts/README.md) to generate metadata, recipes, icons and CSV positions from the installed Steam build. The current CSV parser expects a full public Town Base, land Storage Depot, or Seaport export with **Export Empty Stockpile Entries** enabled.

The production site builds `main` on Netlify. The map reads live Able data directly from the public War API and keeps recent observations in the tab. [Rewind and charts](parser/scripts/map-data.md) use bundled archives and five-minute observations from the scheduled Netlify War API sampler. Vite proxies the same public history. A dated snapshot is labeled when used instead of live data.
