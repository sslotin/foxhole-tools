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

See [the extraction workflow](parser/scripts/README.md) to generate metadata, recipes, icons and CSV positions from the installed Steam build. The current CSV parser expects a full public Town Base, land Storage Depot, or Seaport export with **Export Empty Stockpile Entries** enabled.

The production site builds `main` on Netlify. Its `u68-dec7` home page contains the catalog search and introduction, without the Able dashboard.
