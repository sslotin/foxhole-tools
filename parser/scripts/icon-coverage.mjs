import fs from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';
import { createCanvas, loadImage } from 'canvas';
import legacyCsvIcons from './overrides/legacy-csv-icons.json' with { type: 'json' };

const validKey = key => typeof key === 'string' && /^[A-Za-z0-9_-]+$/.test(key);
const own = (object, key) => Object.hasOwn(object, key);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function iconPackage(ref) {
  if (typeof ref !== 'string') return null;
  const pkg = ref.replace(/^\/Game\//i, 'War/Content/').split('.')[0];
  return /^War\/Content\/(?:[\w-]+\/)*[\w-]+$/i.test(pkg) ? pkg : null;
}

function indexUnique(values) {
  const folded = new Map();
  for (const value of values) {
    const lower = value.toLowerCase();
    folded.set(lower, folded.has(lower) ? null : value);
  }
  return folded;
}

// Existing app UI roles with explicit game texture bindings. These are not item aliases.
export const UI_ICONS = Object.freeze({
  Energy: 'War/Content/Textures/UI/Menus/IconFilterPower',
  MapIconVehicle: 'War/Content/Textures/UI/MapIcons/MapIconVehicle',
  Shipyard: 'War/Content/Textures/UI/ItemIcons/DryDockItemIcon',
  Hammer: 'War/Content/Textures/UI/ItemIcons/HammerIcon',
});

// Decode as PNG and reject invisible (fully transparent) images as unusable.
export async function inspectPng(file) {
  try {
    const bytes = fs.readFileSync(file);
    if (!bytes.subarray(0, 8).equals(PNG)) return { state: 'corrupt' };
    const image = await loadImage(bytes);
    const canvas = createCanvas(image.width, image.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const data = ctx.getImageData(0, 0, image.width, image.height).data;
    if (!data.some((value, i) => (i & 3) === 3 && value > 0)) return { state: 'blank' };
    return { state: 'ok', image };
  } catch (error) {
    return { state: error.code === 'ENOENT' ? 'missing' : 'corrupt' };
  }
}

// Index source identities, including pickups/structures skipped by metadata gates.
// Never infer an icon from a texture filename, arbitrary mount art or fuzzy code match.
function blueprintSources(exportsRoot) {
  const base = path.join(exportsRoot, 'War/Content/Blueprints');
  const packages = new Map();
  for (const file of globSync('**/*.json', { cwd: base, nodir: true })) {
    if (file.startsWith('Data/')) continue;
    let data;
    try { data = read(path.join(base, file)); } catch { continue; }
    if (!Array.isArray(data)) continue;
    const klass = data.find(entry => entry.Type === 'BlueprintGeneratedClass');
    if (!klass) continue;
    const cdo = data.find(entry => entry.Name === `Default__${klass.Name}`);
    if (!cdo) continue;
    const pkg = `War/Content/Blueprints/${file.slice(0, -5)}`;
    packages.set(pkg.toLowerCase(), { pkg, props: cdo.Properties ?? {}, parent: iconPackage(klass.SuperStruct?.ObjectPath) });
  }
  const sources = new Map();
  const names = new Map();
  const get = (entry, field, seen = new Set()) => {
    if (!entry || seen.has(entry)) return;
    seen.add(entry);
    if (own(entry.props, field)) return entry.props[field];
    return get(packages.get(entry.parent?.toLowerCase()), field, seen);
  };
  const add = (index, key, ref, pkg) => {
    if (!index.has(key)) index.set(key, new Map());
    index.get(key).set(ref, { icon: ref, blueprint: pkg });
  };
  for (const entry of packages.values()) {
    const code = entry.props.CodeName;
    if (!validKey(code)) continue; // Inherited codenames do not establish new identity.
    const icon = get(entry, 'Icon');
    const ref = iconPackage(icon?.ObjectPath ?? icon?.ResourceObject?.ObjectPath);
    if (!ref) continue;
    add(sources, code, ref, entry.pkg);
    const name = get(entry, 'DisplayName')?.SourceString;
    if (name) {
      if (!names.has(name)) names.set(name, []);
      names.get(name).push({ icon: ref, blueprint: entry.pkg });
    }
  }
  return { sources, names };
}

function collectReferences(metadata, recipes, uiKeys, extraGroups) {
  const groups = new Map();
  const add = (group, code) => {
    if (!validKey(code)) return;
    if (!groups.has(group)) groups.set(group, new Map());
    const set = groups.get(group);
    set.set(code, (set.get(code) ?? 0) + 1);
  };
  const recipeRefs = (group, node) => {
    if (!node || typeof node !== 'object') return;
    if (own(node, 'codeName') && own(node, 'quantity')) add(group, node.codeName);
    for (const value of Object.values(node)) recipeRefs(group, value);
  };
  const damageRows = [];
  const recordedRows = new Set();
  for (const [code, entry] of Object.entries(metadata)) {
    add('metadata', code);
    if (!entry.inFamily) add('search', code);
    if (entry.isFamily) add('family', code);
    if (entry.inFamily) add('familyMember', code);
    if (/^TBD\b/i.test(entry.displayName)) add('statusPlaceholder', code);
    for (const field of ['buildCost', 'crateCost', 'tierCost']) recipeRefs('metadataCost', entry[field]);
    for (const ammo of [...(entry.itemAmmo ?? []), ...(entry.grenadeAdapterAmmo ?? []), entry.itemComponent?.compatibleAmmoCodeName ?? entry.compatibleAmmoCodeName]) add('linkedAmmo', ammo);
    for (const armament of entry.armaments ?? []) {
      add('armamentItem', armament.itemCodeName);
      add('armamentAmmo', armament.secondaryAmmoCodeName);
      for (const ammo of armament.ammoCodeNames ?? []) add('armamentAmmo', ammo);
    }
    for (const row of entry.destruction?.ammo ?? []) {
      add('damage', row.code);
      if (!recordedRows.has(row)) damageRows.push(row);
      recordedRows.add(row);
    }
  }
  for (const [code, recipe] of Object.entries(recipes?.factory?.crateRecipes ?? {})) {
    add('factoryProduct', code);
    recipeRefs('factoryIO', recipe);
  }
  for (const [code, facility] of Object.entries(recipes?.facilities ?? {})) {
    add('facility', code);
    if (facility.pseudo) add('pseudoFacility', code);
    recipeRefs('facilityIO', facility);
  }
  for (const key of uiKeys) add('fixedUI', key);
  for (const [group, keys] of Object.entries(extraGroups ?? {})) for (const key of keys) add(group, key);
  return { groups, damageRows };
}

export function createIconCoverage({ exportsRoot, iconsDir, siteIconsDir, extraExportsRoots = [] }) {
  const roots = [exportsRoot, ...extraExportsRoots];
  const pngFiles = roots.map(root => {
    const files = globSync('War/Content/**/*.png', { cwd: root, nodir: true, nocase: true });
    return { root, exact: new Set(files), folded: indexUnique(files) };
  });
  const { sources, names } = blueprintSources(exportsRoot);
  const registered = new Map(Object.entries(UI_ICONS).map(([code, icon]) => [code, { icon, nativeSize: true }]));
  const rawImages = new Map();
  function register(code, source) {
    if (!validKey(code)) throw new Error(`Invalid icon key: ${code}`);
    if (source) registered.set(code, source);
  }
  async function rawImage(ref) {
    const pkg = iconPackage(ref);
    if (!pkg) return { state: 'no-source' };
    if (!rawImages.has(pkg)) rawImages.set(pkg, (async () => {
      let failure = 'missing';
      for (const { root, exact, folded } of pngFiles) {
        const wanted = `${pkg}.png`;
        const rel = exact.has(wanted) ? wanted : folded.get(wanted.toLowerCase());
        if (!rel) continue;
        const result = await inspectPng(path.join(root, rel));
        if (result.state === 'ok') return { ...result, sourcePath: path.join(root, rel) };
        failure = result.state;
      }
      // Some buildings and fields have map art but no inventory Icon.
      // The neutral game textures are already extracted by map-site-icons.
      if (siteIconsDir && /^War\/Content\/Textures\/UI\/MapIcons\/[\w-]+$/.test(pkg)) {
        const sourcePath = path.join(siteIconsDir, `${path.basename(pkg)}.png`);
        return { ...await inspectPng(sourcePath), sourcePath };
      }
      return { state: failure, package: pkg };
    })());
    return rawImages.get(pkg);
  }
  async function finish({ metadata, recipes, extraGroups, write = true, updateDamageFlags = write,
    historicalCsvNames = legacyCsvIcons.displayNames }) {
    if (write) fs.mkdirSync(iconsDir, { recursive: true });
    const { groups, damageRows } = collectReferences(metadata, recipes, Object.keys(UI_ICONS), extraGroups);
    const targets = new Set([...groups.values()].flatMap(group => [...group.keys()]));
    const keyFold = indexUnique([...new Set([...Object.keys(metadata), ...sources.keys(), ...registered.keys()])]);
    const results = new Map();
    const inProgress = new Set();
    const out = code => path.join(iconsDir, `${code}.png`);
    const current = new Map();
    const verify = code => {
      if (!current.has(code)) current.set(code, inspectPng(out(code)).then(({ state }) => state));
      return current.get(code);
    };
    const missingPackages = new Set();
    const sourceIssues = [];
    function sourceFor(code) {
      const matched = sources.get(code);
      return registered.get(code) ?? (matched?.size === 1 ? matched.values().next().value : null);
    }
    function historicalCsvDonor(code) {
      if (!groups.get('csvPosition')?.has(code) || !own(historicalCsvNames, code)) return;
      if ([...groups].some(([group, keys]) => group !== 'csvPosition' && keys.has(code))) return;
      const matches = Object.entries(metadata).filter(([key, value]) =>
        value.displayName === historicalCsvNames[code] &&
        iconPackage(sourceFor(key)?.icon)?.split('/').at(-1) === `${code}Icon`);
      return matches.length === 1 ? matches[0][0] : undefined;
    }
    async function resolve(code) {
      if (results.has(code)) return results.get(code);
      if (inProgress.has(code)) return { state: 'cycle' };
      inProgress.add(code);
      const packaged = await verify(code);
      const item = own(metadata, code) ? metadata[code] : null;
      const sourceSet = sources.get(code);
      const source = sourceFor(code);
      const caseAlias = keyFold.get(code.toLowerCase());
      let result = { state: 'no-source' };
      if (source?.icon) {
        const base = await rawImage(source.icon);
        result = { state: base.state, package: iconPackage(source.icon), blueprint: source.blueprint };
        if (base.state !== 'ok' && result.package) {
          missingPackages.add(result.package);
          sourceIssues.push({ code, role: 'base', ...result });
        }
        if (base.state === 'ok') {
          const subtype = source.subtype ? await rawImage(source.subtype) : null;
          if (subtype && subtype.state !== 'ok') {
            const pkg = iconPackage(source.subtype);
            if (pkg) missingPackages.add(pkg);
            sourceIssues.push({ code, role: 'subtype', state: subtype.state, package: pkg });
          }
          if (write && (packaged !== 'ok' || registered.has(code))) {
            if (source.nativeSize) fs.copyFileSync(base.sourcePath, out(code));
            else {
              const canvas = createCanvas(100, 100);
              const ctx = canvas.getContext('2d');
              ctx.drawImage(base.image, 0, 0, 100, 100);
              if (subtype?.state === 'ok') {
                ctx.globalAlpha = 0.75;
                ctx.drawImage(subtype.image, 0, 0, 44, 44);
                ctx.globalAlpha = 1;
              }
              // Keep the generator's ImageData round trip before PNG encoding.
              const encoded = createCanvas(100, 100);
              encoded.getContext('2d').putImageData(ctx.getImageData(0, 0, 100, 100), 0, 0);
              fs.writeFileSync(out(code), encoded.toBuffer('image/png'));
            }
          }
        }
      } else {
        const historicalDonor = !item && !sourceSet?.size ? historicalCsvDonor(code) : undefined;
        const candidates = source?.from ? [source.from] : item?.familyMembers?.filter(member => member !== code)
          ?? (!item && caseAlias !== code && caseAlias ? [caseAlias] : historicalDonor ? [historicalDonor] : []);
        for (const candidate of candidates) {
          if (!validKey(candidate)) continue;
          const donor = await resolve(candidate);
          if (donor.output !== 'ok') continue;
          result = { state: 'ok', donor: candidate, package: donor.package,
            ...(candidate === historicalDonor ? { provenance: 'historical-csv' } : {}) };
          if (write && packaged !== 'ok') fs.copyFileSync(out(candidate), out(code));
          break;
        }
        if (result.state === 'no-source' && sourceSet?.size > 1) result.state = 'ambiguous-source';
      }
      if (write) current.delete(code);
      result = { ...result, before: packaged, output: await verify(code) };
      inProgress.delete(code);
      results.set(code, result);
      return result;
    }
    // Resolve ordinary records before aliases and compute flags only after final verification.
    for (const code of targets) await resolve(code);
    const staleDamageFlags = {};
    for (const row of damageRows) {
      const hasIcon = results.get(row.code)?.output === 'ok';
      if (row.hasIcon !== hasIcon) staleDamageFlags[row.code] = (staleDamageFlags[row.code] ?? 0) + 1;
      if (updateDamageFlags) row.hasIcon = hasIcon;
    }
    const coverage = {};
    for (const [group, keys] of groups) {
      const missing = {};
      let before = 0, covered = 0, occurrences = 0, coveredOccurrences = 0;
      for (const [key, count] of keys) {
        const result = results.get(key);
        occurrences += count;
        if (result.before === 'ok') before++;
        if (result.output === 'ok') { covered++; coveredOccurrences += count; }
        else missing[key] = result;
      }
      coverage[group] = { total: keys.size, before, covered, occurrences, coveredOccurrences, missing };
    }
    return { coverage, staleDamageFlags, sourceIssues, missingPackages: [...missingPackages].sort(),
      resolved: Object.fromEntries(results) };
  }
  return {
    register,
    // For a pre-existing synthetic family with the same source display name, use
    // shared art only if every icon-bearing source definition agrees exactly.
    registerSharedName(code, name, { packagePrefix = '' } = {}) {
      const matches = (names.get(name) ?? []).filter(source => source.blueprint.startsWith(packagePrefix));
      if (matches.length && matches.every(source => source.icon === matches[0].icon)) {
        register(code, matches[0]);
        return true;
      }
      return false;
    },
    finish,
  };
}
