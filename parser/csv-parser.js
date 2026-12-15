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
// Use the actual crate sections: some loose-only items also have an authored crate size.
export const cratedCodes = new Set(depot.flat().filter(key => key.endsWith('-crated')).map(key => key.slice(0, -7)));
const layouts = Object.entries({
  'Town Base': [layout.inventory],
  'Storage Depot': depot,
  'Seaport': [depot[0], layout.seaportVehicles, ...depot.slice(2)],
}).map(([type, sections]) => {
  const keys = sections.flat();
  const labels = keys.map(key => key.endsWith('-crated')
    ? `${layout.englishNames[key.slice(0, -7)]} (Crate)` : layout.englishNames[key]);
  return { type, sizes: sections.map(s => s.length), keys, labels, known: new Set(labels) };
});

// Foxhole exports two fields per line. Only the final field (time or count)
// cannot contain commas; names may contain them even in unquoted game exports.
function field(text) {
  const value = text.trim();
  return value.length >= 2 && value.startsWith('"') && value.endsWith('"')
    ? value.slice(1, -1).replaceAll('""', '"') : value;
}
export function exportRow(line) {
  const comma = line.lastIndexOf(',');
  return comma < 0 ? [field(line), ''] : [field(line.slice(0, comma)), field(line.slice(comma + 1))];
}

/** Parse standard full exports from the current public build. */
export function parseCSV(text) {
  const source = text.trim().split('\n').map(l => l.trim());
  const lines = source.filter(Boolean);
  if (lines.length === 0) throw new Error('CSV is empty');

  // Header: "Hex - Subhex - Type - Name - X: 0.xxx Y: 0.yyy,date"
  const [header] = exportRow(lines[0]);
  const coordsMatch = header.match(/ - X: ([\d.]+) Y: ([\d.]+)$/);
  let coords = null;
  let headerBody = header;
  if (coordsMatch) {
    coords = coordsMatch[0].slice(3);
    headerBody = header.slice(0, coordsMatch.index);
  }

  const [hex, subhex, stockpileType, ...name] = headerBody.split(' - ');
  if (!hex || !subhex || !stockpileType || !name.length) throw new Error('Unrecognized Foxhole export header.');
  const stockpileName = name.join(' - ');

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
  let english = true, mismatch = 0;
  for (let i = 1; i < lines.length; i++) {
    const key = format.keys[i - 1];
    const [label, quantity] = exportRow(lines[i]);
    const count = Number(quantity);
    // A skipped row would silently store an incomplete scan or a fake zero.
    if (!label || !/^\d+$/.test(quantity) || !Number.isSafeInteger(count)) {
      throw new Error(`Invalid quantity at item row ${i}.`);
    }

    if (!format.known.has(label)) english = false;
    if (!mismatch && label !== format.labels[i - 1]) mismatch = i;

    if (!items[key]) {
      items[key] = { count };
    } else {
      items[key].count += count;
    }
  }

  // Reordered exports can still have exactly the right length. Only check order
  // when the entire label vocabulary matches; localized rows remain positional.
  if (english && mismatch) throw new Error(`Unexpected item order at row ${mismatch}. Use the original unsorted export.`);

  if (Object.keys(items).length === 0) {
    throw new Error('CSV contains no items');
  }

  return { hex, subhex, stockpileName, stockpileType, coords, items, isStockpile };
}
