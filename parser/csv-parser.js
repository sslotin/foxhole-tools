import layout from './data/positions-current.json' with { type: 'json' };

// Compile language-independent keys once. A loose vehicle and a crate of that
// vehicle can both be present: the section, not the translated label, sets the unit.
const crated = codes => codes.map(code => code + '-crated');
let offset = 0;
const depot = Object.entries(layout.sectionLengths).filter(([key]) => key.startsWith('depot.'))
  .map(([key, size]) => {
    const codes = layout.stockpile.slice(offset, offset += size);
    return key.split('.')[1].endsWith('Crates') ? crated(codes) : codes;
  });
const layouts = Object.entries({
  'Town Base': [layout.inventory],
  'Storage Depot': depot,
  'Seaport': [depot[0], layout.seaportVehicles, ...depot.slice(2)],
}).map(([type, sections]) => ({ type, sizes: sections.map(s => s.length), keys: sections.flat() }));

/** Parse standard full exports from the current public build. */
export function parseCSV(text) {
  const source = text.trim().split('\n').map(l => l.trim());
  const lines = source.filter(Boolean);
  if (lines.length === 0) throw new Error('CSV is empty');

  // Header: "Hex - Subhex - Type - Name - X: 0.xxx Y: 0.yyy,date"
  const header = lines[0].split(',')[0];
  const coordsMatch = header.match(/ - X: ([\d.]+) Y: ([\d.]+)$/);
  let coords = null;
  let headerBody = header;
  if (coordsMatch) {
    coords = coordsMatch[0].slice(3);
    headerBody = header.slice(0, coordsMatch.index);
  }

  const segments = headerBody.split(' - ');
  const hex = segments[0] || '';
  const subhex = segments[1] || '';
  const stockpileType = segments.length >= 3 ? segments[segments.length - 2] : '';
  const stockpileName = segments.length >= 3 ? segments[segments.length - 1] : '';

  const itemRows = lines.length - 1;
  const format = layouts.find(f => f.keys.length === itemRows);
  if (!format || layouts.some(f => f.type === stockpileType && f !== format)) {
    throw new Error('No position table for this CSV layout. Export a full public Town Base, Storage Depot or Seaport with Export Empty Stockpile Entries enabled.');
  }
  const isStockpile = format.type !== 'Town Base';

  // Some paste paths strip all blank lines. Check section sizes when separators survive.
  const blocks = source.slice(1).join('\n').trim().split(/\n{2,}/).map(s => s.split('\n').length);
  const sizes = format.sizes;
  if (blocks.length > 1 && (blocks.length !== sizes.length || blocks.some((n, i) => n !== sizes[i]))) {
    throw new Error('Unrecognized CSV sections; expected a full public Town Base, Storage Depot or Seaport export.');
  }

  const items = {};

  for (let i = 1; i < lines.length; i++) {
    const key = format.keys[i - 1];
    const line = lines[i];
    const idx = line.lastIndexOf(',');
    if (idx === -1) continue;

    const count = parseInt(line.substring(idx + 1).trim(), 10);
    if (isNaN(count)) continue;

    if (!items[key]) {
      items[key] = { count };
    } else {
      items[key].count += count;
    }
  }

  if (Object.keys(items).length === 0) {
    throw new Error('CSV contains no items');
  }

  return { hex, subhex, stockpileName, stockpileType, coords, items, isStockpile };
}
