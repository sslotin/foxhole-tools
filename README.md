# Foxhole Tools

Mostly-vibecoded logistics-oriented tools for video game Foxhole. Some of the documentation is "maintained" by a coding agent so don't rely on it.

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

See [the extraction workflow](parser/scripts/README.md) to generate metadata, recipes, icons and CSV positions from the installed Steam build. The current CSV parser expects a full public Town Base or land Storage Depot export with **Export Empty Stockpile Entries** enabled.

The production site builds `main` on Netlify. The Able dashboard uses server-refreshed snapshots when running on Vite; when hosted as static files, it labels out-of-date snapshots and still offers the historical replay. See [the dashboard notes](TECH.md#front-page-forecasts-and-replay) for refreshing its feeds.
