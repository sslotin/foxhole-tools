/**
 * process-game-data.js — Consolidated game data extraction
 *
 * Walks game export blueprint files, extracts full metadata (stats, profiles),
 * extracts icons as PNGs, and generates factory/facility recipes.
 *
 * Outputs:
 *   parser/data/metadata.json     — per-item catalog with all stats
 *   parser/data/recipes.json      — factory & facility recipes
 *   parser/data/missing.txt       — missing game icon files & other inconsistencies
 *   public/icons/*.png            — extracted item icons (subtype overlay composited in)
 *
 * Replaces: generate-catalog.mjs, enrich-metadata.mjs, generate-recipes.js
 *
 * Usage: node parser/scripts/process-game-data.js
 */

import fs from 'fs';
import { glob } from 'glob';
import path from 'node:path';
import { createIconCoverage } from './icon-coverage.mjs';
import { hitCounts, linearBlastImpact } from '../hit-counts.mjs';
import { buildImpactProfiles } from './projectile-impact.mjs';
import { positionsInventory } from '../data/positions-inventory.js';
import { positionsStockpile } from '../data/positions-stockpile.js';
import { addResourceFields, worldStructure } from './world-structures.mjs';
import { structureDetails } from './structure-details.mjs';
import { itemDetails } from './item-details.mjs';
import { collectTransportUnits } from './transport-units.mjs';
import { makeStockpileLookup } from './stockpile-details.mjs';
import { vehicleArmaments } from './vehicle-armaments.mjs';
import { vehicleDetails } from './vehicle-details.mjs';
import { wikiGapVehicleIntel } from './wiki-gap-vehicle-intel.mjs';
import { catalogDefinitions, refineryDetails, worldDetails } from './sheet-coverage.mjs';
import { extractVehicleComponents, extractAircraftParts, vehicleComponentProfiles } from './vehicle-components.mjs';
import { extractResourceFields } from './resource-fields.mjs';
import { deployedMount } from './deployed-mount.mjs';
import { mpfDefinitions } from './mpf-definitions.mjs';
import { combatDefinitions, combatDefinitionDetails } from './combat-definitions.mjs';
import { logisticsDefinitions, logisticsItemDetails, factoryDefinitions, nonProductionFacilityDefinitions, parseFacilityConversion, facilityAssemblyFields, facilityModificationFields } from './logistics-definitions.mjs';

// ── Paths ──────────────────────────────────────────────────────────

const SCRIPT_DIR = import.meta.dirname;
const project = path.resolve(SCRIPT_DIR, '../..');
const output = path.resolve(process.env.FOXHOLE_OUTPUT || project);
const active = path.join(project, 'game_data/active-exports');
const EXPORTS_ROOT = path.resolve(process.env.FOXHOLE_EXPORTS || (fs.existsSync(active) ? active : path.join(project, 'game_data/content/Output/Exports'))) + '/';
const GAME_DATA = EXPORTS_ROOT + 'War/Content/Blueprints';
const DATA_DIR = GAME_DATA + '/Data/';
if (!fs.existsSync(DATA_DIR + 'BPItemDynamicData.json')) throw Error('Missing exported game tables. Set FOXHOLE_EXPORTS to the Unreal Exports directory.');
const outputData = path.join(output, 'parser/data');
const publicDir = path.join(output, 'public');
fs.mkdirSync(outputData, { recursive: true });
fs.mkdirSync(publicDir, { recursive: true });
// Generate in isolation: a missing texture/table must not wipe the currently served icons.
const scratch = fs.mkdtempSync(path.join(publicDir, '.extract-'));
process.on('exit', () => fs.rmSync(scratch, { recursive: true, force: true }));
const OUTPUT_METADATA = path.join(outputData, 'metadata.json');
const gameBuild = fs.existsSync(EXPORTS_ROOT + 'game-build.json') ? readJSON(EXPORTS_ROOT + 'game-build.json') : null;
const OUTPUT_RECIPES = path.join(outputData, 'recipes.json');

const iconCoverage = createIconCoverage({ exportsRoot: EXPORTS_ROOT, siteIconsDir: path.join(project, 'public/map/site-icons'), iconsDir: path.join(scratch, 'icons') });

function readJSON(path) {
  return JSON.parse(fs.readFileSync(path, 'utf-8'));
}

function findDefaultEntry(data) {
  return data.find(e => e.Name && e.Name.startsWith('Default__'));
}

function findByType(data, type) {
  return data.find(e => e.Type === type);
}

function getDisplayName(data) {
  for (const e of data) {
    const dn = e.Properties?.DisplayName?.SourceString;
    if (dn) return dn;
  }
  return null;
}

function getCodeName(data) {
  for (const e of data) {
    const cn = e.Properties?.CodeName;
    if (cn) return cn;
  }
  return null;
}

const resolvedPackages = new Map();
function resolveRef(objectPath) {
  if (!objectPath?.startsWith('War/Content/')) return null;
  const pkg = objectPath.split('.')[0];
  if (!resolvedPackages.has(pkg)) {
    const filename = EXPORTS_ROOT + pkg + '.json';
    resolvedPackages.set(pkg, fs.existsSync(filename) ? readJSON(filename) : null);
  }
  return resolvedPackages.get(pkg);
}

/** Walk BlueprintGeneratedClass SuperStruct chain collecting properties */
function collectProperties(data, keys) {
  const result = {};
  const visited = new Set();

  function walk(entry, dataArray) {
    if (!entry || visited.has(entry.Name)) return;
    visited.add(entry.Name);

    const props = entry.Properties || {};
    for (const key of keys) {
      if (props[key] !== undefined && result[key] === undefined) {
        result[key] = props[key];
      }
    }

    // Walk SuperStruct chain
    let superPath = entry.SuperStruct?.ObjectPath;
    if (!superPath && dataArray && entry.Type) {
      const matchingBP = findByType(dataArray, 'BlueprintGeneratedClass');
      if (matchingBP && matchingBP.Name === entry.Name) {
        superPath = matchingBP.SuperStruct?.ObjectPath;
      } else if (matchingBP) {
        const altBP = dataArray.find(e => e.Type === 'BlueprintGeneratedClass' && e.Name === entry.Type);
        if (altBP) superPath = altBP.SuperStruct?.ObjectPath;
      }
    }

    if (superPath) {
      const parentData = resolveRef(superPath);
      if (parentData) {
        const parentDefault = findDefaultEntry(parentData);
        if (parentDefault) walk(parentDefault, parentData);
      }
    }
  }

  const def = findDefaultEntry(data);
  if (def) walk(def, data);
  return result;
}

const ENUM_CLEAN = str => str
  ? str.replace(/^E(FactionId|ItemCategory|ItemProfileType|EquipmentSlot|TechID|VehicleBuildType|ArmourType|BuildLocationType|StructureProfileType|VehicleProfileType|VehicleMovementProfileType|FactoryQueueType|DamageType|TankArmourEffectType|EquippedWeaponGripType|MapIconType|ShippableType|PartType|SlotType|ModificationType)/, '').replace(/::/, '')
  : null;

// ── Data tables ────────────────────────────────────────────────────

function loadDataTable(relPath) {
  const data = readJSON(DATA_DIR + relPath);
  // Some BP… assets are wrappers, not row tables (notably BPArmourProfiles).
  const table = data.find(x => x.Rows) ?? resolveRef(findDefaultEntry(data)?.Properties?.DataTable?.ObjectPath)?.find(x => x.Rows);
  if (!table) throw Error(`No DataTable rows for ${relPath}`);
  return table.Rows;
}

// Unreal FNames are case-insensitive. Join a case variant only when unambiguous.
const foldedTables = new WeakMap();
function tableRow(rows, code) {
  if (!code || Object.hasOwn(rows, code)) return rows[code];
  if (!foldedTables.has(rows)) {
    const folded = new Map();
    for (const key of Object.keys(rows)) {
      const k = key.toLowerCase(); folded.set(k, folded.has(k) ? undefined : rows[key]);
    }
    foldedTables.set(rows, folded);
  }
  return foldedTables.get(rows).get(code.toLowerCase());
}

function loadProfileMap(relPath, mapKey) {
  const data = readJSON(DATA_DIR + relPath);
  const list = data[2]?.Properties?.[mapKey];
  if (!list) return {};
  const map = {};
  for (const entry of list) {
    map[entry.Key] = entry.Value;
  }
  return map;
}

const ammoData = loadDataTable('BPAmmoDynamicData.json');
// Native default, contact/falloff and per-hit mitigation verified for these clients.
// Build 26986104 still resolves the delivery paths and any overrides from its own assets.
const verifiedImpactBuild = gameBuild?.steamBuildId === '26978095' ||
  (gameBuild?.steamBuildId === '26986104' && gameBuild.clientSha256 === 'a7f1ec8b2c0efb533a9b5e8390538a6057eee6306164a2a4e624e2a3a16a52a7');
const impactProfiles = verifiedImpactBuild ? buildImpactProfiles({ blueprintsRoot: GAME_DATA, resolveRef }) : {};
const blastPayloads = Object.fromEntries(Object.entries(ammoData).filter(([, a]) => a.Damage > 0 && a.ExplosionRadius > 0).map(([code, a]) => [code, {
  baseDamage: a.Damage, radiusCm: a.ExplosionRadius, ...(impactProfiles[code] ? { impact: impactProfiles[code] } : {}),
}]));
const weaponData = loadDataTable('BPWeaponDynamicData.json');
const grenadeData = loadDataTable('BPGrenadeDynamicData.json');
const meleeData = loadDataTable('BPMeleeDynamicData.json');
const vehicleData = loadDataTable('BPVehicleDynamicData.json');
const airData = loadDataTable('BPAirDynamicData.json');
const shipData = loadDataTable('BPShipDynamicData.json');
const structureData = loadDataTable('BPStructureDynamicData.json');
const mountData = loadDataTable('BPMountDynamicData.json');
const aircraftPartData = loadDataTable('BPAircraftPartDynamicData.json');
const componentTables = { aircraftPartRows: aircraftPartData, roomRows: loadDataTable('BPRoomDynamicData.json'), airSurfaceRows: loadDataTable('../Vehicles/Aircraft/BPAirSurfaceParams.json') };
const itemData = loadDataTable('BPItemDynamicData.json');
const armourData = loadDataTable('BPArmourProfiles.json');
const damageProfiles = loadDataTable('DTDamageProfiles.json');
// Every armour-type column key present in the resistance matrix (used to test
// whether an item's armourType is a real, mappable profile).
const ARMOR_TYPES = new Set();
for (const prof of Object.values(damageProfiles)) {
  for (const k of Object.keys(prof)) {
    if (k !== 'ObjectName' && k !== 'ObjectPath') ARMOR_TYPES.add(k);
  }
}

const itemProfiles = loadProfileMap('BPItemProfileTable.json', 'ItemProfileTable');
const vehicleProfiles = loadProfileMap('BPVehicleProfileList.json', 'VehicleProfileMap');
const vehicleMovementProfiles = loadProfileMap('BPVehicleMovementProfileList.json', 'VehicleMovementProfileMap');
const structureProfiles = loadProfileMap('BPStructureProfileList.json', 'StructureProfileMap');

// ── Ammo / explosive reference (for destruction tables) ─────────
// Base damage per ammo/explosive type lives in BPAmmoDynamicData (covers ammo,
// shells, grenades, RPGs, mines — all with Damage + DamageType). BPGrenadeDynamicData
// has no Damage field, so it is not used here. The DamageType.ObjectPath maps to a
// resistance key via getDamageType().type (e.g. EDamageType::AntiTankExplosive).
// Built lazily (getDamageType / damageTypeCache are defined later in this file).
let _ammoRefs = null;
// True when an icon PNG exists for an ammo code (deprecated ammo have none).
// hasIcon is set in the icon pass, after aliases and family representatives exist.

function getAmmoRefs() {
  if (_ammoRefs) return _ammoRefs;
  const refs = [];
  const seen = new Set();
  for (const [code, row] of Object.entries(ammoData)) {
    const dmg = row.Damage;
    if (!dmg || dmg <= 0) continue; // zero/no damage (flares, smoke, gas) -> excluded
    const dt = row.DamageType?.ObjectPath ? getDamageType(row.DamageType.ObjectPath) : null;
    if (!dt || !dt.type) continue;
    const key = ENUM_CLEAN(dt.type); // -> AntiTankExplosive, LightKinetic, ...
    if (!damageProfiles[key]) continue; // not a resistance-keyed damage type
    if (seen.has(code)) continue;
    seen.add(code);
    const contact = blastPayloads[code]?.impact;
    refs.push({ code, damage: dmg, damageTypeKey: key,
      modelDamage: contact?.automatic ? linearBlastImpact(dmg, row.ExplosionRadius, contact.bumpCm) : dmg });
  }
  _ammoRefs = refs;
  return refs;
}

// Tier families: an item whose armourType ends with one of these gets T1/T2/T3 columns.
const TIER_FAMILIES = {
  GarrisonHouse: ['Tier1GarrisonHouse', 'Tier2GarrisonHouse', 'Tier3GarrisonHouse'],
  Structure: ['Tier1Structure', 'Tier2Structure', 'Tier3Structure'],
  Tank: ['Tier1Tank', 'Tier2Tank'],
};
function tierInfo(armourType) {
  for (const [fam, arr] of Object.entries(TIER_FAMILIES)) {
    if (armourType.endsWith(fam)) {
      const digit = parseInt((armourType.match(/Tier(\d)/) || [])[1] || '1', 10);
      const idx = arr.findIndex(t => t === `Tier${digit}${fam}`);
      return { labels: arr.map((_, i) => 'T' + (i + 1)), armourTypes: arr, currentIndex: idx < 0 ? 0 : idx };
    }
  }
  return null;
}

// Preserve the representative kinetic-roll scenario; it is not an expected shot count.
const RANDOM_DAMAGE_TYPES = new Set(['LightKinetic', 'HeavyKinetic', 'AntiTankKinetic']);

// Compute the resistances + destruction table for a structure/vehicle.
function computeDestruction(item, labelOf) {
  const armourType = item.armourType;
  // Health lives at item.maxHealth (structures) or item.vehicleData.maxHealth (vehicles).
  const health = item.maxHealth ?? item.vehicleData?.maxHealth ?? item.health;
  if (!armourType || !health || health <= 0) return null;
  const isVehicle = item.itemType === 'vehicle';
  const disablePercent = isVehicle ? (item.vehicleData?.minorDamagePercent ?? 0) : 0;
  const tier = tierInfo(armourType);
  const rows = [];
  for (const a of getAmmoRefs()) {
    const prof = damageProfiles[a.damageTypeKey];
    const mult = prof ? prof[armourType] : undefined;
    // `mult` is the RESISTANCE FRACTION (0 = no resistance / full damage taken,
    // 1 = immune). Effective damage = raw × (1 − resistance).
    if (mult === undefined) continue; // no profile entry for this armour/damage combo
    const nominal = a.modelDamage * (RANDOM_DAMAGE_TYPES.has(a.damageTypeKey) ? 1.25 : 1);
    const { toKill, toDisable } = hitCounts(nominal, mult, health, disablePercent);
    if (toKill == null) continue;
    const tierCells = tier?.armourTypes.map(at => ({
      mult: prof[at] ?? null, ...hitCounts(nominal, prof[at], health, disablePercent),
    })) ?? null;
    rows.push({
      code: a.code,
      label: labelOf(a.code),
      damageType: a.damageTypeKey,
      baseDamage: a.damage,
      mult,
      hasIcon: false,
      toKill,
      toDisable,
      tierCells,
    });
  }
  if (!rows.length) return null;
  // Resistance % per damage type for this armourType (for the Resistances block).
  const resistance = {};
  for (const [dt, prof] of Object.entries(damageProfiles)) {
    if (prof[armourType] !== undefined) resistance[dt] = prof[armourType];
  }
  return {
    armourType,
    health,
    disablePercent,
    isVehicle,
    resistance,
    tiers: tier ? { labels: tier.labels, currentIndex: tier.currentIndex } : null,
    ammo: rows,
  };
}

// ── Damage type cache ──────────────────────────────────────────────

const damageTypeCache = {};
function getDamageType(objectPath) {
  if (!objectPath) return null;
  if (damageTypeCache[objectPath] !== undefined) return damageTypeCache[objectPath];
  const data = resolveRef(objectPath);
  if (!data) { damageTypeCache[objectPath] = null; return null; }
  for (const entry of data) {
    const props = entry.Properties;
    if (props?.DisplayName?.SourceString) {
      const dt = {
        displayName: props.DisplayName.SourceString,
        type: props.Type,
        iconPath: props.Icon?.ResourceObject?.ObjectPath ? props.Icon.ResourceObject.ObjectPath.split('.')[0] + '.png' : null,
        tankArmourEffectType: props.TankArmourEffectType,
        tankArmourPenetrationFactor: props.TankArmourPenetrationFactor,
        bApplyTankArmourMechanics: props.bApplyTankArmourMechanics,
        bCanRuinStructures: props.bCanRuinStructures,
        bApplyDamageFalloff: props.bApplyDamageFalloff,
        bCanWoundCharacter: props.bCanWoundCharacter,
        bAlwaysAppliesBleeding: props.bAlwaysAppliesBleeding,
        bExposeInUI: props.bExposeInUI,
        vehicleSubsystemDisableMultipliers: props.VehicleSubsystemDisableMultipliers,
      };
      if (props.DescriptionDetails) {
        dt.descriptionDetails = Array.isArray(props.DescriptionDetails)
          ? props.DescriptionDetails.map(d => d.SourceString).filter(Boolean).join('\n')
          : props.DescriptionDetails;
      }
      damageTypeCache[objectPath] = dt;
      return dt;
    }
  }
  damageTypeCache[objectPath] = null;
  return null;
}

// ── Production categories ──────────────────────────────────────────

function loadProductionCategories() {
  const result = { factory: {}, massProduction: {} };
  const files = [
    { path: 'Structures/BPFactory.json', key: 'factory' },
    { path: 'Structures/BPMassProduction.json', key: 'massProduction' },
  ];
  for (const { path, key } of files) {
    const absPath = GAME_DATA + '/' + path;
    if (!fs.existsSync(absPath)) continue;
    const data = readJSON(absPath);
    for (const entry of data) {
      const props = entry.Properties;
      if (props?.ProductionCategories) {
        const cats = props.ProductionCategories;
        if (Array.isArray(cats)) {
          for (const cat of cats) {
            const queueType = cat.Type;
            const items = (cat.CategoryItems || []).map(i => i.CodeName).filter(Boolean);
            for (const item of items) {
              result[key][item] = queueType;
            }
          }
        }
      }
    }
  }
  return result;
}

const productionCategories = loadProductionCategories();

// ── Vehicle upgrade sources ───────────────────────────────────
// Vehicles produced only by upgrading another vehicle (not built at a Garage
// or MPF-able) list a RequiredCodeName in the Vehicle Factory facility recipes.
// Returns map: upgradeOnlyVehicleCode -> sourceVehicleCode.
function loadVehicleUpgradeSources() {
  const map = {};
  for (const f of ['Structures/Facilities/BPFacilityVehicleFactory1.json', 'Structures/Facilities/BPFacilityVehicleFactory2.json', 'Structures/Facilities/BPFacilityVehicleFactory3.json']) {
    const absPath = GAME_DATA + '/' + f;
    if (!fs.existsSync(absPath)) continue;
    const data = readJSON(absPath);
    (function walk(obj) {
      if (Array.isArray(obj)) { for (const e of obj) walk(e); return; }
      if (obj && typeof obj === 'object') {
        if (obj.CodeName && obj.RequiredCodeName && obj.RequiredCodeName !== 'None') map[obj.CodeName] = obj.RequiredCodeName;
        for (const v of Object.values(obj)) walk(v);
      }
    })(data);
  }
  return map;
}

const vehicleUpgradeSources = loadVehicleUpgradeSources();

// ── Subtype icons (ammo damage types) ──────────────────────────────

let subTypeIcons = {
  ATRPGC: 'War/Content/Textures/UI/ItemIcons/SubtypeAPIcon.0',
  ATRPGHeavyW: 'War/Content/Textures/UI/ItemIcons/SubtypeAPIcon.0',
  ATRPGHeavyC: 'War/Content/Textures/UI/ItemIcons/SubtypeAPIcon.0',
  ATRPGLightC: 'War/Content/Textures/UI/ItemIcons/SubtypeAPIcon.0',
  ATRPGW: 'War/Content/Textures/UI/ItemIcons/SubtypeAPIcon.0',
  ATRPGTW: 'War/Content/Textures/UI/ItemIcons/SubtypeAPIcon.0',
  ISGTC: 'War/Content/Textures/UI/ItemIcons/SubtypeSEIcon.0',
  RPGTW: 'War/Content/Textures/UI/ItemIcons/SubtypeSEIcon.0',
  RpgW: 'War/Content/Textures/UI/ItemIcons/SubtypeSEIcon.0',
};

const ammoRows = loadDataTable('BPAmmoDynamicData.json');
for (const [name, row] of Object.entries(ammoRows)) {
  if (name !== 'UnexplodedOrdnance' && row.DamageType?.ObjectPath) {
    const dtData = resolveRef(row.DamageType.ObjectPath);
    if (dtData) {
      for (const entry of dtData) {
        if (entry.Properties?.Icon?.ResourceObject?.ObjectPath) {
          subTypeIcons[name] = entry.Properties.Icon.ResourceObject.ObjectPath;
        }
      }
    }
  }
}

// ── Material name map (for recipe display) ─────────────────────────

// Convert a DataTable ResourceAmounts block → build-cost array.
// Shape: { Resource: {CodeName, Quantity}, OtherResources: [{CodeName, Quantity}] }
function buildCostFromResourceAmounts(ra) {
  if (!ra) return null;
  const res = [ra.Resource, ...(ra.OtherResources || [])]
    .filter(r => r && r.CodeName && r.CodeName !== 'None' && r.Quantity > 0);
  if (!res.length) return null;
  return res.map(r => ({
    codeName: r.CodeName,
    quantity: r.Quantity,
    displayName: r.CodeName,
  }));
}

// ── Blueprint search config ────────────────────────────────────────

const SEARCH_DIRS = ['ItemPickups/', 'Vehicles/', 'Structures/'];
const EXCLUDE_DIRS = new Set([
  'Data/', 'Items/', 'DamageTypes/', 'MapImages/', 'Materials/',
  'MorphTargets/', 'SkeletalMeshes/', 'SoundCues/', 'StaticMeshes/',
  'Textures/', 'Animations/', 'FX/',
]);
const SKIP_FILES = new Set(['BPRareMaterialsPickup.json']);

const CORE_KEYS = [
  'CodeName', 'DisplayName', 'Description', 'Icon', 'BaseStructureClass',
  'FactionVariant', 'TechID', 'Encumbrance', 'EquipmentSlot',
  'ItemCategory', 'ItemProfileType', 'ItemFlagsMask',
  'SubTypeIcon',
  'VehicleProfileType', 'VehicleMovementProfileType',
  'ArmourType', 'ProfileType', 'BuildLocationType',
  'Tier', 'DetectionRadius', 'MapIntelType', 'BuildCategory',
  'ChassisName', 'ShippableInfo',
  'FuelTank', 'MaxHealth',
  'DepthCuttoffForSwimDamage',
  'VehicleBuildType', 'MapIconType',
  'bIsLarge', 'bCanUseStructures',
  'bRequiresCoverOrLowStanceToInvoke',
  'bRequiresVehicleToBuild', 'bSupportsVehicleMounts',
  'BoostSpeedModifier', 'BoostGasUsageModifier',
  'VehiclesPerCrateBonusQuantity',
  'ItemComponentClass',
];

// Component properties to collect, walked through the component's SuperStruct
// chain so inherited fields (e.g. CompatibleAmmoCodeName on a shared base
// component) are captured even when a variant's own JSON omits them.
const COMPONENT_KEYS = [
  'FiringMode', 'FiringRate', 'ReloadTime', 'MaxAmmo', 'ReloadTime',
  'CompatibleAmmoCodeName', 'EquippedGripType', 'DeployCodeName',
  'bIsSingleUse', 'bCanFireFromVehicle', 'SafeItem', 'MultiAmmo',
  'ProjectileClasses',
];

// ═══════════════════════════════════════════════════════════════════
// PART 1: METADATA EXTRACTION + ICON EXTRACTION
// ═══════════════════════════════════════════════════════════════════

const metadata = {};
const missingIssues = [];
const aircraftPartsByPlane = new Map();
const stockpileDetails = makeStockpileLookup({ resolveRef });

const facilityFiles = [];
const garrisonSizes = new Map();
for (const dir of SEARCH_DIRS) {
  const pattern = GAME_DATA + '/' + dir + '**/*.json';
  let files;
  try { files = glob.sync(pattern, { nodir: true }); } catch { continue; }

  for (const absPath of files) {
    const relPath = absPath.replace(GAME_DATA + '/', '');
    const parentDir = relPath.split('/').slice(0, -1).join('/');
    if (EXCLUDE_DIRS.has(parentDir)) continue;

    const fileName = relPath.split('/').pop();
    if (SKIP_FILES.has(fileName)) continue;
    if (fileName.includes('VehicleProxy')) continue;

    let data;
    try { data = readJSON(absPath); } catch { continue; }

    if (!findByType(data, 'BlueprintGeneratedClass')) continue;
    const def = findDefaultEntry(data);
    if (!def) continue;
    const fp = def.Properties;
    if (fp?.DisplayName?.SourceString === 'Garrisoned House' && relPath.startsWith('Structures/Town/Town')) {
      const size = fp.CodeName?.match(/Small|Med|Large/)?.[0];
      const hp = structureData[fp.CodeName]?.MaxHealth;
      if (size && hp > 0) (garrisonSizes.get(size) ?? garrisonSizes.set(size, new Set()).get(size)).add(hp);
    }
    if (dir === 'Structures/' && fp?.CodeName && [fp, ...(fp.Modifications || []).map(m => m.Value)].some(v => v?.ConversionEntries?.length || v?.AssemblyItems?.length)) {
      facilityFiles.push({ path: relPath, key: fp.CodeName });
    }

    // World-structure armour mapping. A few build-site world structures have no
    // ArmourType in their blueprint but use a known resistance profile (official
    // wiki Structure Health Table):
    //   Safe House (Garrison Station) tiers -> Tier1/2/3 Garrison House
    //   Relic Base (small model)    -> Tier3Structure
    // (The Town Base blueprints are re-expressed as three named Town-Hall types —
    // Post Office / School / Town Center — each a 3-tier Garrison House structure;
    // see the synthesis step just before the family-merge pass.)
    const WORLD_STRUCTURE_ARMOUR = (() => {
      const m = {};
      // Safe House: base GarrisonStation = tier 0 -> Tier1; GarrisonStation1 =
      // tier 1 -> Tier2. A Tier 3 member is absent from the game export.
      m.GarrisonStation = 'Tier1GarrisonHouse';
      m.GarrisonStation1 = 'Tier2GarrisonHouse';
      // Relic Base has no three-tier system; all models use Tier3Structure.
      m.RelicBase1 = 'Tier3Structure';
      return m;
    })();
    function resolveArmourType(cn, rawArmourType) {
      if (rawArmourType && ARMOR_TYPES.has(rawArmourType)) return rawArmourType;
      const mapped = WORLD_STRUCTURE_ARMOUR[cn];
      return mapped && ARMOR_TYPES.has(mapped) ? mapped : null;
    }

    const raw = collectProperties(data, CORE_KEYS);
    const codeName = raw.CodeName;
    const world = dir === 'Structures/' && worldStructure(data, raw, structureData[codeName]);
    if (!codeName || !raw.DisplayName?.SourceString || (!raw.Icon?.ObjectPath && !world)) continue;
    const description = raw.Description?.SourceString || null;
    // Some real ammo pickups ship without description text. Both dynamic tables
    // identify these as inventory ammo. World actors are verified separately.
    if (!description && !world && !(dir === 'ItemPickups/' && Object.hasOwn(itemData, codeName) && Object.hasOwn(ammoData, codeName))) continue;

    let itemType = 'item';
    if (relPath.startsWith('Vehicles/')) itemType = 'vehicle';
    else if (relPath.startsWith('Structures/')) itemType = 'structure';

    const item = {
      displayName: world?.displayName ?? raw.DisplayName.SourceString,
      ...(world && { worldStructure: true, bridge: world.bridge }),
      description,
      itemType,
    };

    // Faction
    if (raw.FactionVariant) {
      if (raw.FactionVariant.includes('Wardens')) item.warden = true;
      else if (raw.FactionVariant.includes('Colonials')) item.warden = false;
    }

    // Tech unlock
    if (raw.TechID && raw.TechID !== 'ETechID::None' && raw.TechID !== 'ETechID::ETechID_MAX') {
      item.requiresTech = true;
      item.techId = ENUM_CLEAN(raw.TechID);
    }
    if (raw.Tier !== undefined) item.tier = String(raw.Tier).replace(/^E\w+::/, '');
    if (raw.DetectionRadius !== undefined) item.detectionRadius = raw.DetectionRadius;
    if (raw.MapIntelType) item.mapIntelType = ENUM_CLEAN(raw.MapIntelType);
    if (raw.BuildCategory) item.buildCategory = ENUM_CLEAN(raw.BuildCategory);

    // Scalar properties
    if (raw.Encumbrance !== undefined) item.encumbrance = raw.Encumbrance;
    item.equipmentSlot = ENUM_CLEAN(raw.EquipmentSlot);
    if (raw.ItemCategory) item.itemCategory = ENUM_CLEAN(raw.ItemCategory);
    if (raw.ItemProfileType) item.itemProfileType = ENUM_CLEAN(raw.ItemProfileType);
    if (raw.MaxHealth !== undefined) item.maxHealth = raw.MaxHealth;
    if (raw.bIsLarge !== undefined) item.isLarge = raw.bIsLarge;
    if (raw.FuelTank !== undefined) item.fuelTank = raw.FuelTank;
    if (raw.ChassisName?.SourceString) item.chassisName = raw.ChassisName.SourceString;
    if (raw.VehicleBuildType) item.vehicleBuildType = ENUM_CLEAN(raw.VehicleBuildType);
    if (raw.VehicleProfileType) item.vehicleProfileType = ENUM_CLEAN(raw.VehicleProfileType);
    if (raw.VehicleMovementProfileType) item.vehicleMovementProfileType = ENUM_CLEAN(raw.VehicleMovementProfileType);
    item.armourType = resolveArmourType(codeName, raw.ArmourType ? ENUM_CLEAN(raw.ArmourType) : null);
    if (raw.ProfileType) item.profileType = ENUM_CLEAN(raw.ProfileType);
    if (raw.BuildLocationType) item.buildLocationType = ENUM_CLEAN(raw.BuildLocationType);
    if (raw.MapIconType) item.mapIconType = ENUM_CLEAN(raw.MapIconType);
    if (raw.BoostSpeedModifier !== undefined) item.boostSpeedModifier = raw.BoostSpeedModifier;
    if (raw.BoostGasUsageModifier !== undefined) item.boostGasUsageModifier = raw.BoostGasUsageModifier;
    if (raw.VehiclesPerCrateBonusQuantity !== undefined) item.vehiclesPerCrateBonus = raw.VehiclesPerCrateBonusQuantity;
    if (raw.DepthCuttoffForSwimDamage !== undefined) item.depthCutoffForSwimDamage = raw.DepthCuttoffForSwimDamage;

    // Flags
    if (raw.bCanUseStructures !== undefined) item.canUseStructures = raw.bCanUseStructures;
    if (raw.bRequiresCoverOrLowStanceToInvoke !== undefined) item.requiresCoverOrLowStance = raw.bRequiresCoverOrLowStanceToInvoke;
    if (raw.bRequiresVehicleToBuild !== undefined) item.requiresVehicleToBuild = raw.bRequiresVehicleToBuild;
    if (raw.bSupportsVehicleMounts !== undefined) item.supportsVehicleMounts = raw.bSupportsVehicleMounts;

    // Shippable info
    if (raw.ShippableInfo) {
      item.shippableType = ENUM_CLEAN(raw.ShippableInfo.Type);
      item.canBeCrated = raw.ShippableInfo.bAllowPackagingToCrate;
    }

    // SubTypeIcon
    if (raw.SubTypeIcon?.ResourceObject?.ObjectPath) {
      item.subTypeIconPath = raw.SubTypeIcon.ResourceObject.ObjectPath.split('.')[0] + '.png';
    }

    // ── ItemComponentClass (weapon component) ──────────────
    if (raw.ItemComponentClass?.ObjectPath) {
      const compData = resolveRef(raw.ItemComponentClass.ObjectPath);
      if (compData) {
        // Collect through the component's SuperStruct chain so inherited
        // fields (e.g. CompatibleAmmoCodeName on a shared base component) are
        // captured even when the variant's own JSON omits them.
        const cp = collectProperties(compData, COMPONENT_KEYS);
        if (Object.keys(cp).length > 0) {
          if (cp.FiringMode) cp.firingMode = cp.FiringMode;
          if (cp.FiringRate !== undefined) cp.firingRate = cp.FiringRate;
          if (cp.MaxAmmo !== undefined) cp.maxAmmo = cp.MaxAmmo;
          if (cp.ReloadTime !== undefined) cp.reloadTime = cp.ReloadTime;
          if (cp.CompatibleAmmoCodeName) cp.compatibleAmmoCodeName = cp.CompatibleAmmoCodeName;
          if (cp.EquippedGripType) cp.equippedGripType = ENUM_CLEAN(cp.EquippedGripType);
          if (cp.DeployCodeName) cp.deployCodeName = cp.DeployCodeName;
          if (cp.bIsSingleUse !== undefined) cp.isSingleUse = cp.bIsSingleUse;
          if (cp.bCanFireFromVehicle !== undefined) cp.canFireFromVehicle = cp.bCanFireFromVehicle;
          if (cp.SafeItem) cp.safeItemRef = cp.SafeItem;
          if (cp.MultiAmmo) {
            const ammos = (cp.MultiAmmo.CompatibleAmmoNames || cp.MultiAmmo)
              .filter(a => a && a !== 'None');
            if (Array.isArray(ammos)) cp.compatibleAmmoCodeNames = ammos;
          }
          if (cp.ProjectileClasses && Array.isArray(cp.ProjectileClasses)) {
            cp.projectileClass = cp.ProjectileClasses.map(pc => {
              const projData = resolveRef(pc.ObjectPath);
              if (!projData) return { objectPath: pc.ObjectPath?.split('.')[0] };
              const pp = collectProperties(projData, ['ExplosiveCodeName', 'AutoDetonateTime', 'PenetrationBonusMaxRange', 'ProjectileDeathDelay']);
              return {
                objectPath: pc.ObjectPath?.split('.')[0],
                explosiveCodeName: pp.ExplosiveCodeName,
                autoDetonateTime: pp.AutoDetonateTime,
                penetrationBonusMaxRange: pp.PenetrationBonusMaxRange,
                projectileDeathDelay: pp.ProjectileDeathDelay,
              };
            });
          }
          item.itemComponent = cp;
        }
      }
    }

    // ── Ammo code name ─────────────────────────────────────
    let ammoCodeName = codeName;
    if (item.itemComponent?.compatibleAmmoCodeName) {
      ammoCodeName = item.itemComponent.compatibleAmmoCodeName;
    } else if (item.itemComponent?.compatibleAmmoCodeNames?.length === 1) {
      ammoCodeName = item.itemComponent.compatibleAmmoCodeNames[0];
    }

    // A disposable launcher fires a payload even though it has no reload ammunition.
    const projectiles = item.itemComponent?.projectileClass;
    if (item.itemComponent?.isSingleUse && projectiles?.length && projectiles.every(p => p.explosiveCodeName && p.explosiveCodeName === projectiles[0].explosiveCodeName)) {
      ammoCodeName = projectiles[0].explosiveCodeName;
    }
    // ── Ammo data ──────────────────────────────────────────
    const ammoRow = tableRow(ammoData, ammoCodeName) ?? tableRow(ammoData, codeName);
    if (ammoRow) {
      const a = ammoRow;
      if (a) {
        item.ammoData = {};
        if (a.Damage !== undefined) item.ammoData.damage = a.Damage;
        if (tableRow(blastPayloads, ammoCodeName)?.impact?.automatic) {
          const bump = tableRow(blastPayloads, ammoCodeName).impact.bumpCm;
          item.ammoData.flatImpactDamage = linearBlastImpact(a.Damage, a.ExplosionRadius, bump);
          item.ammoData.impactBumpCm = bump;
        }
        if (a.Suppression !== undefined) item.ammoData.suppression = a.Suppression;
        if (a.ExplosionRadius !== undefined) item.ammoData.explosionRadius = a.ExplosionRadius;
        if (a.DamageInnerRadius !== undefined) item.ammoData.damageInnerRadius = a.DamageInnerRadius;
        if (a.DamageFalloff !== undefined) item.ammoData.damageFalloff = a.DamageFalloff;
        if (a.AccuracyRadius !== undefined) item.ammoData.accuracyRadius = a.AccuracyRadius;
        if (a.EnvironmentImpactAmount !== undefined) item.ammoData.environmentImpactAmount = a.EnvironmentImpactAmount;
        if (a.AddedBurning !== undefined) item.ammoData.addedBurning = a.AddedBurning;
        if (a.AddedHeat !== undefined) item.ammoData.addedHeat = a.AddedHeat;
        if (a.BreachingModifier !== undefined) item.ammoData.breachingModifier = a.BreachingModifier;
        if (a.DamageType?.ObjectPath) {
          item.ammoData.damageType = getDamageType(a.DamageType.ObjectPath);
        }
      }
    }

    // ── Weapon data ────────────────────────────────────────
    const w = tableRow(weaponData, codeName);
    if (w) {
      item.weaponData = {};
      for (const key of ['SuppressionMultiplier', 'MaxAmmo', 'MaxApexHalfAngle', 'BaselineApexHalfAngle',
        'StabilityCostPerShot', 'Agility', 'ShoulderingDuration', 'MinShoulderingDuration', 'StabilityGainRate',
        'StabilityFloorFromMovement', 'StabilityGainRateFromCover', 'StaggerModifier', 'CoverProvided',
        'MaximumRange', 'MaximumReachability', 'DamageMultiplier', 'ArtilleryAccuracyMinDist', 'ArtilleryAccuracyMaxDist',
        'MaxVehicleDeviationAngle', 'AddedBurningMultiplier', 'ArmourDamageModifier', 'TargetStabilityReductionPerShot',
        'BreachingModifier', 'TrackDisableChanceMultiplierOverride']) {
        if (w[key] !== undefined) item.weaponData[key[0].toLowerCase() + key.slice(1)] = w[key];
      }
      if (w.MovementData?.Stances) {
        const st = i => w.MovementData[i ? `Stances[${i}]` : 'Stances'];
        const mk = s => s ? { turnRate: s.TurnRateScale, moveSpeed: s.WalkingSpeedScale } : undefined;
        const mv = { walk: mk(st(0)), crouch: mk(st(1)), prone: mk(st(2)), sprint: mk(st(3)) };
        if (Object.values(mv).some(v => v)) item.weaponData.movement = mv;
      }
    }

    // ── Grenade data ───────────────────────────────────────
    if (grenadeData[codeName]) {
      const g = grenadeData[codeName];
      item.grenadeData = {};
      if (g.MinTossSpeed !== undefined) item.grenadeData.minTossSpeed = g.MinTossSpeed;
      if (g.MaxTossSpeed !== undefined) item.grenadeData.maxTossSpeed = g.MaxTossSpeed;
      if (g.GrenadeFuseTimer !== undefined) item.grenadeData.grenadeFuseTimer = g.GrenadeFuseTimer;
      if (g.GrenadeRangeLimit !== undefined) item.grenadeData.grenadeRangeLimit = g.GrenadeRangeLimit;
      if (g.ArmourDamageModifier !== undefined) item.grenadeData.armourDamageModifier = g.ArmourDamageModifier;
    }

    // ── Melee data ─────────────────────────────────────────
    if (meleeData[codeName]) {
      const m = meleeData[codeName];
      item.meleeData = {};
      if (m.ChargingMaxSpeedModifier !== undefined) item.meleeData.chargingMaxSpeedModifier = m.ChargingMaxSpeedModifier;
      if (m.BlockingMaxSpeedModifier !== undefined) item.meleeData.blockingMaxSpeedModifier = m.BlockingMaxSpeedModifier;
      if (m.QuickAttack) item.meleeData.quickAttack = {};
      if (m.QuickAttack?.StaminaCostNormalized !== undefined) item.meleeData.quickAttack.staminaCostNormalized = m.QuickAttack.StaminaCostNormalized;
      if (m.QuickAttack?.Damage !== undefined) item.meleeData.quickAttack.damage = m.QuickAttack.Damage;
      if (m.QuickAttack?.Delay !== undefined) item.meleeData.quickAttack.delay = m.QuickAttack.Delay;
      if (m.LongAttack) item.meleeData.longAttack = {};
      if (m.LongAttack?.StaminaCostNormalized !== undefined) item.meleeData.longAttack.staminaCostNormalized = m.LongAttack.StaminaCostNormalized;
      if (m.LongAttack?.Damage !== undefined) item.meleeData.longAttack.damage = m.LongAttack.Damage;
      if (m.LongAttack?.Delay !== undefined) item.meleeData.longAttack.delay = m.LongAttack.Delay;
    }

    // ── Vehicle data ───────────────────────────────────────
    const v = tableRow(vehicleData, codeName);
    if (v) {
      item.vehicleData = {};
      if (v.MaxHealth !== undefined) item.vehicleData.maxHealth = v.MaxHealth;
      if (v.MinorDamagePercent !== undefined) item.vehicleData.minorDamagePercent = v.MinorDamagePercent;
      if (v.MajorDamagePercent !== undefined) item.vehicleData.majorDamagePercent = v.MajorDamagePercent;
      if (v.RepairCost !== undefined) item.vehicleData.repairCost = v.RepairCost;
      if (v.ResourcesPerBuildCycle !== undefined) item.vehicleData.resourcesPerBuildCycle = v.ResourcesPerBuildCycle;
      if (v.ItemHolderCapacity !== undefined) item.vehicleData.itemHolderCapacity = v.ItemHolderCapacity;
      if (v.FuelCapacity !== undefined) item.vehicleData.fuelCapacity = v.FuelCapacity;
      if (v.FuelConsumptionPerSecond !== undefined) item.vehicleData.fuelConsumptionPerSecond = v.FuelConsumptionPerSecond;
      if (v.SwimmingFuelConsumptionModifier !== undefined) item.vehicleData.swimmingFuelConsumptionModifier = v.SwimmingFuelConsumptionModifier;
      if (v.DefaultSurfaceMovementRate !== undefined) item.vehicleData.defaultSurfaceMovementRate = v.DefaultSurfaceMovementRate;
      if (v.OffroadSnowPenalty !== undefined) item.vehicleData.offroadSnowPenalty = v.OffroadSnowPenalty;
      if (v.ReverseSpeedModifier !== undefined) item.vehicleData.reverseSpeedModifier = v.ReverseSpeedModifier;
      if (v.RotationRate !== undefined) item.vehicleData.rotationRate = v.RotationRate;
      if (v.RotationSpeedCuttoff !== undefined) item.vehicleData.rotationSpeedCutoff = v.RotationSpeedCuttoff;
      if (v.SpeedSqrThreshold !== undefined) item.vehicleData.speedSqrThreshold = v.SpeedSqrThreshold;
      if (v.EngineForce !== undefined) item.vehicleData.engineForce = v.EngineForce;
      if (v.MassOverride !== undefined) item.vehicleData.massOverride = v.MassOverride;
      if (v.TankArmour !== undefined) item.vehicleData.tankArmour = v.TankArmour;
      if (v.MinTankArmourPercent !== undefined) item.vehicleData.minTankArmourPercent = v.MinTankArmourPercent;
      if (v.TankArmourMinPenetrationChance !== undefined) item.vehicleData.tankArmourMinPenetrationChance = v.TankArmourMinPenetrationChance;
      if (v.bHasTierUpgrades !== undefined) item.vehicleData.hasTierUpgrades = v.bHasTierUpgrades;
      if (v.VehicleSubsystemDisableChances !== undefined) item.vehicleData.subsystemDisableChances = v.VehicleSubsystemDisableChances;
      if (v.MaxFlatOutSpeed !== undefined) item.vehicleData.maxFlatOutSpeed = v.MaxFlatOutSpeed;
    }

    // Garage build cost (per vehicle)
    const vBuild = buildCostFromResourceAmounts(v?.ResourceAmounts);
    if (vBuild) item.buildCost = vBuild;

    // Upgrade-only vehicles are produced by upgrading another vehicle at a
    // Vehicle Factory, not built at a Garage or MPF-able. Record the source.
    if (vehicleUpgradeSources[codeName]) item.upgradeFromCodeName = vehicleUpgradeSources[codeName];

    // ── Vehicle profile ────────────────────────────────────
    if (raw.VehicleProfileType && vehicleProfiles[raw.VehicleProfileType]) {
      const vp = vehicleProfiles[raw.VehicleProfileType];
      item.vehicleProfile = {};
      if (vp.bUsesRollTrace !== undefined) item.vehicleProfile.usesRollTrace = vp.bUsesRollTrace;
      if (vp.bCanTriggerMine !== undefined) item.vehicleProfile.canTriggerMine = vp.bCanTriggerMine;
      if (vp.bCanTriggerInfantryMine !== undefined) item.vehicleProfile.canTriggerInfantryMine = vp.bCanTriggerInfantryMine;
      if (vp.bCanTriggerWaterMine !== undefined) item.vehicleProfile.canTriggerWaterMine = vp.bCanTriggerWaterMine;
      if (vp.bUsesGas !== undefined) item.vehicleProfile.usesGas = vp.bUsesGas;
      if (vp.DrivingSpeedThreshold !== undefined) item.vehicleProfile.drivingSpeedThreshold = vp.DrivingSpeedThreshold;
      if (vp.MaxVehicleAngle !== undefined) item.vehicleProfile.maxVehicleAngle = vp.MaxVehicleAngle;
      if (vp.bEnableStealth !== undefined) item.vehicleProfile.enableStealth = vp.bEnableStealth;
      if (vp.DamageDrivingOverStructures !== undefined) item.vehicleProfile.damageDrivingOverStructures = vp.DamageDrivingOverStructures;
      if (vp.DamageDrivingOverIce !== undefined) item.vehicleProfile.damageDrivingOverIce = vp.DamageDrivingOverIce;
      if (vp.bIsAllowedToLoadMultiple !== undefined) item.vehicleProfile.isAllowedToLoadMultiple = vp.bIsAllowedToLoadMultiple;
    }

    // ── Vehicle movement profile ───────────────────────────
    if (raw.VehicleMovementProfileType && vehicleMovementProfiles[raw.VehicleMovementProfileType]) {
      const vmp = vehicleMovementProfiles[raw.VehicleMovementProfileType];
      item.vehicleMovementProfile = {};
      if (vmp.Mass !== undefined) item.vehicleMovementProfile.mass = vmp.Mass;
      if (vmp.MaxEncumbranceMassOverride !== undefined) item.vehicleMovementProfile.maxEncumbranceMassOverride = vmp.MaxEncumbranceMassOverride;
      if (vmp.BrakeForce !== undefined) item.vehicleMovementProfile.brakeForce = vmp.BrakeForce;
      if (vmp.HandbrakeForce !== undefined) item.vehicleMovementProfile.handbrakeForce = vmp.HandbrakeForce;
      if (vmp.AirResistance !== undefined) item.vehicleMovementProfile.airResistance = vmp.AirResistance;
      if (vmp.RollingResistance !== undefined) item.vehicleMovementProfile.rollingResistance = vmp.RollingResistance;
      if (vmp.LowSpeedEngineForceMultiplier !== undefined) item.vehicleMovementProfile.lowSpeedEngineForceMultiplier = vmp.LowSpeedEngineForceMultiplier;
      if (vmp.LowGearCutoff !== undefined) item.vehicleMovementProfile.lowGearCutoff = vmp.LowGearCutoff;
      if (vmp.CenterOfGravityHeight !== undefined) item.vehicleMovementProfile.centerOfGravityHeight = vmp.CenterOfGravityHeight;
      if (vmp.bUsesDifferentialSteering !== undefined) item.vehicleMovementProfile.usesDifferentialSteering = vmp.bUsesDifferentialSteering;
      if (vmp.bCanRotateInPlace !== undefined) item.vehicleMovementProfile.canRotateInPlace = vmp.bCanRotateInPlace;
      if (vmp.TowingResistance !== undefined) item.vehicleMovementProfile.towingResistance = vmp.TowingResistance;
      if (vmp.EncumbrancePerMuddyness !== undefined) item.vehicleMovementProfile.encumbrancePerMuddyness = vmp.EncumbrancePerMuddyness;
      if (vmp.MassPerMuddyness !== undefined) item.vehicleMovementProfile.massPerMuddyness = vmp.MassPerMuddyness;
    }

    // ── Air data ───────────────────────────────────────────
    if (airData[codeName]) {
      const a = airData[codeName];
      item.airData = {};
      for (const key of ['EnginePower', 'MaxSpeed', 'MaxSpeedFromEngine',
        'MaxSpeedFromEngineUnsupportedSurface', 'MaxSpeedFromEngineMissingPartMultiplier',
        'MaxEngineRPM', 'OverspeedEngineRPM', 'MaxReverseThrottlePct',
        'MaxReverseThrottleSpeed', 'SimulationScale', 'SupportedSurfaceTypes',
        'WheelBrakeCoefficient', 'SuspensionStiffness', 'SuspensionDamping',
        'TailSuspensionStiffness', 'TailSuspensionDamping',
        'NormalizedCrashDamagePerSecond', 'CrashDamageAngleThreshold',
        'AssistModeMaxRoll', 'AssistModeMaxPitch',
        'MinSpeedFlaps', 'MinSpeedOffset',
      ]) {
        if (a[key] !== undefined) item.airData[key] = a[key];
      }
    }

    // ── Ship data ──────────────────────────────────────────
    if (shipData[codeName]) {
      const s = shipData[codeName];
      item.shipData = {};
      for (const key of ['SecondsToMaxRPM', 'MaxPropellerRPM', 'MaxRudderAngle',
        'RudderTurnRate', 'Fp', 'Fs', 'DragReferenceSpeed',
        'Cpd1', 'Cpd2', 'Csd1', 'Csd2', 'SlammingPower', 'GammaMax', 'Cad',
        'RudderLength', 'RudderDepth', 'ThrustVectoringPercent',
        'MaxDivePlaneAngle', 'DivePlaneTurnRate', 'VerticalThrustVectoringPercent',
        'BallastFloodRate', 'BallastBlowRate',
        'FullyFloodedEngineForceMultiplier', 'BeachedEngineForceMultiplier',
      ]) {
        if (s[key] !== undefined) item.shipData[key] = s[key];
      }
    }

    // ── Structure data ─────────────────────────────────────
    if (structureData[codeName]) {
      const s = structureData[codeName];
      item.structureData = {};
      if (s.MaxHealth !== undefined) item.structureData.maxHealth = s.MaxHealth;
      if (s.DecayStartHours !== undefined) item.structureData.decayStartHours = s.DecayStartHours;
      if (s.DecayDurationHours !== undefined) item.structureData.decayDurationHours = s.DecayDurationHours;
      if (s.RepairCost !== undefined) item.structureData.repairCost = s.RepairCost;
      if (s.StructuralIntegrity !== undefined) item.structureData.structuralIntegrity = s.StructuralIntegrity;
      if (s.StoredItemCapacity !== undefined) item.structureData.storedItemCapacity = s.StoredItemCapacity;
      if (s.bCanBeHarvested !== undefined) item.structureData.canBeHarvested = s.bCanBeHarvested;
      if (s.IsVaultable !== undefined) item.structureData.isVaultable = s.IsVaultable;
      if (s.bIsDamagedWhileDrivingOver !== undefined) item.structureData.damagedWhileDrivingOver = s.bIsDamagedWhileDrivingOver;
    }

    // Construction Yard build cost (per structure)
    const sBuild = buildCostFromResourceAmounts(structureData[codeName]?.ResourceAmounts);
    if (sBuild) item.buildCost = sBuild;

    // ── Mount data (vehicle/mounted-weapon stats) ─────────
    // BPMountDynamicData is keyed by the weapon/mount COMPONENT CodeName, not
    // the item codename. Resolve the component to find the right key.
    const placed = deployedMount(item.itemComponent?.deployCodeName, resolveRef, collectProperties);
    if (placed) item.deployedMount = placed;
    let mountKey = placed?.rowCodeName ?? codeName
    if (!mountData[mountKey] && !placed && raw.ItemComponentClass?.ObjectPath) {
      const compData = resolveRef(raw.ItemComponentClass.ObjectPath)
      const compCn = compData && getCodeName(compData)
      if (compCn && mountData[compCn]) mountKey = compCn
    }
    if (mountData[mountKey]) {
      const m = mountData[mountKey];
      item.mountData = {};
      if (m.SuppressionMultiplier !== undefined) item.mountData.suppressionMultiplier = m.SuppressionMultiplier;
      if (m.MaxHorizontalDeviation !== undefined) item.mountData.maxHorizontalDeviation = m.MaxHorizontalDeviation;
      if (m.MaxVerticalDeviation !== undefined) item.mountData.maxVerticalDeviation = m.MaxVerticalDeviation;
      if (m.CoverProvided !== undefined) item.mountData.coverProvided = m.CoverProvided;
      if (m.MaxAmmo !== undefined) item.mountData.maxAmmo = m.MaxAmmo;
      if (m.ReloadDuration !== undefined) item.mountData.reloadDuration = m.ReloadDuration;
      if (m.SecondaryAmmoCodeName) item.mountData.secondaryAmmoCodeName = m.SecondaryAmmoCodeName;
      if (m.MovementModifier !== undefined) item.mountData.movementModifier = m.MovementModifier;
      if (m.EquipTime !== undefined) item.mountData.equipTime = m.EquipTime;
      if (m.FiringConeInfo) {
        if (m.FiringConeInfo.MaxApexHalfAngle !== undefined) item.mountData.maxApexHalfAngle = m.FiringConeInfo.MaxApexHalfAngle;
        if (m.FiringConeInfo.BaselineApexHalfAngle !== undefined) item.mountData.baselineApexHalfAngle = m.FiringConeInfo.BaselineApexHalfAngle;
        if (m.FiringConeInfo.StabilityCostPerShot !== undefined) item.mountData.stabilityCostPerShot = m.FiringConeInfo.StabilityCostPerShot;
        if (m.FiringConeInfo.Agility !== undefined) item.mountData.agility = m.FiringConeInfo.Agility;
        if (m.FiringConeInfo.StabilityGainRate !== undefined) item.mountData.stabilityGainRate = m.FiringConeInfo.StabilityGainRate;
      }
      if (m.TrackingSpeed !== undefined) item.mountData.trackingSpeed = m.TrackingSpeed;
      if (m.TrackingThreshold !== undefined) item.mountData.trackingThreshold = m.TrackingThreshold;
      if (m.ScopeRadius !== undefined) item.mountData.scopeRadius = m.ScopeRadius;
      if (m.MinYaw !== undefined) item.mountData.minYaw = m.MinYaw;
      if (m.MaxYaw !== undefined) item.mountData.maxYaw = m.MaxYaw;
      if (m.YawOffset !== undefined) item.mountData.yawOffset = m.YawOffset;
      if (m.MinPitch !== undefined) item.mountData.minPitch = m.MinPitch;
      if (m.MaxPitch !== undefined) item.mountData.maxPitch = m.MaxPitch;
      if (m.FiringDuration !== undefined) item.mountData.firingDuration = m.FiringDuration;
      if (m.DamageMultiplier !== undefined) item.mountData.damageMultiplier = m.DamageMultiplier;
      if (m.MinDistance !== undefined) item.mountData.minDistance = m.MinDistance;
      if (m.MaxDistance !== undefined) item.mountData.maxDistance = m.MaxDistance;
      if (m.MaxReachability !== undefined) item.mountData.maxReachability = m.MaxReachability;
      if (m.ArtilleryAccuracyMinDist !== undefined) item.mountData.artilleryAccuracyMinDist = m.ArtilleryAccuracyMinDist;
      if (m.ArtilleryAccuracyMaxDist !== undefined) item.mountData.artilleryAccuracyMaxDist = m.ArtilleryAccuracyMaxDist;
      if (m.AddedBurningMultiplier !== undefined) item.mountData.addedBurningMultiplier = m.AddedBurningMultiplier;
      if (m.FiringImpulse !== undefined) item.mountData.firingImpulse = m.FiringImpulse;
      if (m.ArmourDamageModifier !== undefined) item.mountData.armourDamageModifier = m.ArmourDamageModifier;
      if (m.TargetStabilityReductionPerShot !== undefined) item.mountData.targetStabilityReductionPerShot = m.TargetStabilityReductionPerShot;
      if (m.BreachingModifier !== undefined) item.mountData.breachingModifier = m.BreachingModifier;
      if (m.TrackDisableChanceMultiplierOverride !== undefined) item.mountData.trackDisableChanceMultiplierOverride = m.TrackDisableChanceMultiplierOverride;
    }

    // ── Armour profile ─────────────────────────────────────
    if (item.armourType && armourData[item.armourType]) {
      const ap = armourData[item.armourType];
      item.armourProfile = {};
      if (ap.SuppressionModifier !== undefined) item.armourProfile.suppressionModifier = ap.SuppressionModifier;
      if (ap.Health !== undefined) item.armourProfile.health = ap.Health;
      if (ap.PenetrationResistanceChance !== undefined) item.armourProfile.penetrationResistanceChance = ap.PenetrationResistanceChance;
      if (ap.PenetrationResistanceReduction !== undefined) item.armourProfile.penetrationResistanceReduction = ap.PenetrationResistanceReduction;
      if (ap.SubsystemDisableChanceMultiplier !== undefined) item.armourProfile.subsystemDisableChanceMultiplier = ap.SubsystemDisableChanceMultiplier;
      if (ap.RearPenetrationChanceMultiplier !== undefined) item.armourProfile.rearPenetrationChanceMultiplier = ap.RearPenetrationChanceMultiplier;
      if (ap.bCanBePenetrated !== undefined) item.armourProfile.canBePenetrated = ap.bCanBePenetrated;
      if (ap.PenetrationDamageMultiplier !== undefined) item.armourProfile.penetrationDamageMultiplier = ap.PenetrationDamageMultiplier;
    }

    // ── Item profile ───────────────────────────────────────
    if (raw.ItemProfileType && itemProfiles[raw.ItemProfileType]) {
      const ip = itemProfiles[raw.ItemProfileType];
      item.itemProfile = {};
      if (ip.bIsStockpilable !== undefined) item.itemProfile.isStockpilable = ip.bIsStockpilable;
      if (ip.bIsStackable !== undefined) item.itemProfile.isStackable = ip.bIsStackable;
      if (ip.bIsConvertibleToCrate !== undefined) item.itemProfile.isConvertibleToCrate = ip.bIsConvertibleToCrate;
      if (ip.bIsCratable !== undefined) item.itemProfile.isCratable = ip.bIsCratable;
      if (ip.bIsStockpiledWithAmmo !== undefined) item.itemProfile.isStockpiledWithAmmo = ip.bIsStockpiledWithAmmo;
      if (ip.bUsableInVehicle !== undefined) item.itemProfile.usableInVehicle = ip.bUsableInVehicle;
      if (ip.StackTransferLimit !== undefined) item.itemProfile.stackTransferLimit = ip.StackTransferLimit;
      if (ip.RetrieveQuantity !== undefined) item.itemProfile.retrieveQuantity = ip.RetrieveQuantity;
      if (ip.ReserveStockpileMaxQuantity !== undefined) item.itemProfile.reserveStockpileMaxQuantity = ip.ReserveStockpileMaxQuantity;
    }

    // ── Structure profile ──────────────────────────────────
    if (raw.ProfileType && structureProfiles[raw.ProfileType]) {
      const sp = structureProfiles[raw.ProfileType];
      item.structureProfile = {};
      if (sp.bSupportsAdvancedConstruction !== undefined) item.structureProfile.supportsAdvancedConstruction = sp.bSupportsAdvancedConstruction;
      if (sp.bHasDynamicStartingCondition !== undefined) item.structureProfile.hasDynamicStartingCondition = sp.bHasDynamicStartingCondition;
      if (sp.bIsRepairable !== undefined) item.structureProfile.isRepairable = sp.bIsRepairable;
      if (sp.bIsOnlyMountableByFriendly !== undefined) item.structureProfile.isOnlyMountableByFriendly = sp.bIsOnlyMountableByFriendly;
      if (sp.bIsUpgradeRotationAllowed !== undefined) item.structureProfile.isUpgradeRotationAllowed = sp.bIsUpgradeRotationAllowed;
      if (sp.bIsUsableFromVehicle !== undefined) item.structureProfile.isUsableFromVehicle = sp.bIsUsableFromVehicle;
      if (sp.bAllowUpgradeWhenDamaged !== undefined) item.structureProfile.allowUpgradeWhenDamaged = sp.bAllowUpgradeWhenDamaged;
      if (sp.bCanOverlapNonBlockingFoliage !== undefined) item.structureProfile.canOverlapNonBlockingFoliage = sp.bCanOverlapNonBlockingFoliage;
      if (sp.bDisallowAdjacentUpgradesInIsland !== undefined) item.structureProfile.disallowAdjacentUpgradesInIsland = sp.bDisallowAdjacentUpgradesInIsland;
      if (sp.bIncludeInStructureIslands !== undefined) item.structureProfile.includeInStructureIslands = sp.bIncludeInStructureIslands;
      if (sp.bCanDecayBePrevented !== undefined) item.structureProfile.canDecayBePrevented = sp.bCanDecayBePrevented;
      if (sp.VerticalEjectionDistance !== undefined) item.structureProfile.verticalEjectionDistance = sp.VerticalEjectionDistance;
      if (sp.bEnableStealth !== undefined) item.structureProfile.enableStealth = sp.bEnableStealth;
      if (sp.bIsRuinable !== undefined) item.structureProfile.isRuinable = sp.bIsRuinable;
      if (sp.bBypassesRapidDecayForNearbyStructures !== undefined) item.structureProfile.bypassesRapidDecay = sp.bBypassesRapidDecayForNearbyStructures;
    }

    // ── Crate / factory cost ───────────────────────────────
    if (itemData[codeName]) {
      const id = itemData[codeName];
      if (id.CostPerCrate && id.CostPerCrate.length > 0) {
        const hasRealInput = id.CostPerCrate.some(inp => inp.ItemCodeName && inp.ItemCodeName !== 'None' && inp.Quantity > 0);
        if (hasRealInput) {
          item.crateCost = id.CostPerCrate
            .filter(inp => inp.ItemCodeName && inp.ItemCodeName !== 'None')
            .map(inp => ({ codeName: inp.ItemCodeName, quantity: inp.Quantity, displayName: inp.ItemCodeName }));
          if (id.QuantityPerCrate !== undefined) item.quantityPerCrate = id.QuantityPerCrate;
          if (id.CrateProductionTime !== undefined) item.crateProductionTime = id.CrateProductionTime;
          if (id.SingleRetrieveTime !== undefined) item.singleRetrieveTime = id.SingleRetrieveTime;
          if (id.CrateRetrieveTime !== undefined) item.crateRetrieveTime = id.CrateRetrieveTime;
          if (id.ResearchLevel !== undefined) item.researchLevel = id.ResearchLevel;
        }
      }
      if (!item.quantityPerCrate && id.QuantityPerCrate !== undefined) {
        item.quantityPerCrate = id.QuantityPerCrate;
      }
    }

    // ── Production categories ──────────────────────────────
    const cats = {};
    if (productionCategories.factory[codeName]) cats.factoryQueueType = productionCategories.factory[codeName];
    if (productionCategories.massProduction[codeName]) cats.massProductionQueueType = productionCategories.massProduction[codeName];
    if (Object.keys(cats).length > 0) item.productionCategories = cats;

    // ── Record metadata ────────────────────────────────────
    const context = { codeName, item, collectProperties, resolveRef, vehicleData, structureData, weaponData, ammoData, mountData, buildCostFromResourceAmounts };
    Object.assign(item, stockpileDetails(data, { codeName, itemType }));
    if (itemType === 'structure') Object.assign(item, structureDetails(data, context));
    if (itemType === 'item') Object.assign(item, itemDetails(data, context));
    if (itemType === 'vehicle') Object.assign(item, vehicleDetails(data, context), vehicleArmaments(data, context), wikiGapVehicleIntel(data, context), extractVehicleComponents(data, { ...componentTables, resolveRef }));
    Object.assign(item, logisticsItemDetails(data, { ...context, itemData, tableRow }),
      combatDefinitionDetails(data, { ...context, grenadeData, meleeData, shipData, airData }));
    if (codeName === 'Refinery') Object.assign(item, refineryDetails(data, context));
    metadata[codeName] = item;
    if (itemType === 'vehicle' && item.airData) aircraftPartsByPlane.set(codeName, extractAircraftParts(data));

    if (raw.Icon?.ObjectPath) iconCoverage.register(codeName, { icon: raw.Icon.ObjectPath, subtype: raw.SubTypeIcon?.ResourceObject?.ObjectPath ?? subTypeIcons[codeName] });
    else if (world.icon) iconCoverage.register(codeName, world.icon);
  }
}

// ── Destruction / resistance tables (structures + vehicles) ────
// Attach `resistances` (Health + resistance %) to EVERY structure/vehicle that
// has health, so the Resistances block always shows Health — even for world
// structures (e.g. Town Base) whose armourType is `None` (no armour profile to
// derive percentages from). `destruction` (to-kill / disable|kill) needs the
// armour→damage-type multiplier matrix, so it is only attached when the item
// has a real, mappable armourType.
let resistCount = 0;
let destructionCount = 0;
for (const codeName of Object.keys(metadata)) {
  const item = metadata[codeName];
  if (item.itemType !== 'structure' && item.itemType !== 'vehicle') continue;
  const health = item.maxHealth ?? item.vehicleData?.maxHealth ?? item.health;
  if (!health || health <= 0) continue;
  const armourType = item.armourType && ARMOR_TYPES.has(item.armourType) ? item.armourType : null;
  const disablePercent = item.itemType === 'vehicle' ? (item.vehicleData?.minorDamagePercent ?? 0) : 0;
  // Resistance % per damage type — only meaningful for a real armour profile.
  const byDamageType = {};
  if (armourType) {
    for (const [dt, prof] of Object.entries(damageProfiles)) {
      if (prof[armourType] !== undefined) byDamageType[dt] = prof[armourType];
    }
  }
  item.resistances = { armourType: item.armourType ?? null, health, disablePercent, byDamageType };
  resistCount++;
  if (armourType) {
    const d = computeDestruction(item, (code) => metadata[code]?.displayName || code);
    if (d) {
      item.destruction = { armourType: d.armourType, health: d.health, disablePercent: d.disablePercent, isVehicle: d.isVehicle, tiers: d.tiers, ammo: d.ammo };
      destructionCount++;
    }
  }
}
console.log(`  ${resistCount} structures/vehicles with resistances (Health); ${destructionCount} with a destruction table`);

// ── Synthesized world-structure families (wiki-derived names/sizes) ──
// Several buildable world structures either omit ArmourType in their blueprint or
// ship only a subset of their tiers/sizes in the game export. Per the official wiki
// we retain the legacy names and family/tier presentation. Health and real
// armour profiles come from this build's tables, not wiki constants.
const GH_TIERS = Object.keys(armourData).filter(k => /^Tier\d+GarrisonHouse$/.test(k)).sort();
const famNameWithoutSize = name => name.replace(/ \([^()]*\)$/, '');
const synthWorldFamily = (displayName, codenamePrefix, healthByTier, armourByTier, template, iconSource) => {
  for (let i = 0; i < healthByTier.length; i++) {
    const cn = `${codenamePrefix}${i + 1}`;
    if (iconSource) iconCoverage.register(cn, { from: iconSource });
    else if (displayName === 'Safe House') iconCoverage.registerSharedName(cn, displayName);
    else iconCoverage.registerSharedName(cn, famNameWithoutSize(displayName), { packagePrefix: 'War/Content/Blueprints/Structures/Town/Town' });
    const health = healthByTier[i];
    const armour = armourByTier[i];
    const item = { armourType: armour, maxHealth: health, itemType: 'structure', displayName };
    const d = computeDestruction(item, (code) => metadata[code]?.displayName || code);
    const byDamageType = {};
    for (const [dt, prof] of Object.entries(damageProfiles)) {
      if (prof[armour] !== undefined) byDamageType[dt] = prof[armour];
    }
    metadata[cn] = {
      displayName,
      description: template.description,
      itemType: 'structure',
      equipmentSlot: template.equipmentSlot,
      maxHealth: health,
      armourType: armour,
      mapIconType: template.mapIconType,
      structureData: { ...template.structureData, maxHealth: health },
      buildCost: template.buildCost,
      resistances: { armourType: armour, health, disablePercent: 0, byDamageType },
      destruction: d ? { armourType: d.armourType, health: d.health, disablePercent: d.disablePercent, isVehicle: d.isVehicle, tiers: d.tiers, ammo: d.ammo } : undefined,
    };
  }
};
const synthWorldItem = (codename, displayName, health, armour, template, iconSource) => {
  iconCoverage.register(codename, { from: iconSource });
  const item = { armourType: armour, maxHealth: health, itemType: 'structure', displayName };
  const d = computeDestruction(item, (code) => metadata[code]?.displayName || code);
  const byDamageType = {};
  for (const [dt, prof] of Object.entries(damageProfiles)) {
    if (prof[armour] !== undefined) byDamageType[dt] = prof[armour];
  }
  metadata[codename] = {
    displayName,
    description: template.description,
    itemType: 'structure',
    equipmentSlot: template.equipmentSlot,
    maxHealth: health,
    armourType: armour,
    mapIconType: template.mapIconType,
    structureData: { ...template.structureData, maxHealth: health },
    buildCost: buildCostFromResourceAmounts(structureData[iconSource]?.ResourceAmounts) ?? undefined,
    resistances: { armourType: armour, health, disablePercent: 0, byDamageType },
    destruction: d ? { armourType: d.armourType, health: d.health, disablePercent: d.disablePercent, isVehicle: d.isVehicle, tiers: d.tiers, ammo: d.ammo } : undefined,
  };
};

const townTemplates = Object.fromEntries(['TownBase1', 'TownBase2', 'TownBase3'].map(c => [c, metadata[c] ?? {}]));
const shTmpl = metadata['GarrisonStation'] || {};
const relicTmpl = metadata['RelicBase1'] || {};
// Drop the generic / partial export entries; the named families below replace them.
for (const cn of ['TownBase1', 'TownBase2', 'TownBase3', 'TownBase', 'GarrisonStation', 'GarrisonStation1', 'GarrisonStation2']) delete metadata[cn];
// Named world views retain their legacy grouping, but health comes from this build.
for (const [code, name] of [['TownBase1','Post Office'], ['TownBase2','School'], ['TownBase3','Town Center']]) {
  const hp = structureData[code]?.MaxHealth;
  if (hp > 0) synthWorldFamily(name, name.replaceAll(' ', ''), GH_TIERS.map(() => hp), GH_TIERS, townTemplates[code], code);
}
const safeHouseHealth = GH_TIERS.map((_, i) => structureData['GarrisonStation' + (i || '')]?.MaxHealth);
if (safeHouseHealth.every(h => h > 0)) synthWorldFamily('Safe House', 'SafeHouse', safeHouseHealth, GH_TIERS, shTmpl);
for (const [classKey, sizes] of garrisonSizes) {
  // Don't promote one prefab's stats to an entire size class unless its peers agree.
  if (sizes.size !== 1) { missingIssues.push(`ambiguous Garrisoned House health: ${classKey}`); continue; }
  const name = classKey === 'Med' ? 'Medium' : classKey;
  synthWorldFamily(`Garrisoned House (${name})`, `GarrisonedHouse${name}`, GH_TIERS.map(() => [...sizes][0]), GH_TIERS, {});
}
// Relic Base -> three sizes (Small already exists as RelicBase1; rename + add Medium/Large).
if (metadata['RelicBase1']) metadata['RelicBase1'].displayName = 'Relic Base (Small)';
for (const [source, size] of [['RelicBase2', 'Medium'], ['RelicBase3', 'Large']]) {
  if (structureData[source]?.MaxHealth > 0) synthWorldItem(`RelicBase${size}`, `Relic Base (${size})`, structureData[source].MaxHealth, 'Tier3Structure', relicTmpl, source);
}
// The synthesized entries were added after the counting loop above; recompute so the
// summary reflects the final catalog exactly.
resistCount = 0; destructionCount = 0;
for (const v of Object.values(metadata)) {
  if (v.resistances) resistCount++;
  if (v.destruction) destructionCount++;
}

// ── Upgrade families: merge T1/T2/T3 codename tiers into one page ────
// Group by codename prefix (trailing digits stripped) and require the same
// displayName (with any "(Tier N)" suffix removed). This catches real upgrade
// chains (Town Base, Bunkers, Trenches, Garrisons…) without wrongly merging
// unrelated numeric-suffix blueprints (e.g. FacilityMaterials1-12 are 12
// distinct materials, not tiers).
const famKey = (cn) => cn.replace(/\d+$/, '')
const famName = (dn) => (dn || '').replace(/\s*\(Tier \d\)\s*$/, '').trim()
const trailingNum = (cn) => {
  let i = cn.length - 1
  while (i >= 0 && cn[i] >= '0' && cn[i] <= '9') i--
  return i < cn.length - 1 ? +cn.slice(i + 1) : -1
}
const famGroups = {}
for (const cn of Object.keys(metadata)) {
  const k = famKey(cn)
  ;(famGroups[k] ||= []).push(cn)
}
let familyCount = 0
for (const [k, members] of Object.entries(famGroups)) {
  if (members.length < 2) continue
  const nk = famName(metadata[members[0]].displayName)
  if (!members.every((c) => famName(metadata[c].displayName) === nk)) continue
  const sorted = [...members].sort((a, b) => {
    const va = trailingNum(a), vb = trailingNum(b)
    return va - vb || a.localeCompare(b)
  })
  sorted.forEach((cn) => {
    const t = trailingNum(cn)
    metadata[cn].upgradeFamily = k
    metadata[cn].upgradeTier = t >= 0 ? t : 0
    if (cn !== k) metadata[cn].inFamily = true // hide non-base members from search
  })
  const rep = metadata[sorted[0]]
  const base = metadata[k]
  if (base && sorted.includes(k)) {
    // Base codename is itself a member (e.g. GarrisonStation) → augment it.
    base.isFamily = true
    base.familyBase = k
    base.familyMembers = sorted
    base.displayName = nk
    base.description = rep.description
  } else {
    metadata[k] = {
      isFamily: true,
      familyBase: k,
      familyMembers: sorted,
      displayName: nk,
      description: rep.description,
      itemType: rep.itemType,
      category: rep.category,
      chassisName: rep.chassisName,
      mapIconType: rep.mapIconType,
      upgradeFamily: k,
    }
  }
  familyCount++
}
console.log(`  ${familyCount} upgrade families merged`)

// Pallet and liquid limits come from different components, not crate size.
{
  const { byCode, provenance } = collectTransportUnits({ exportsRoot: EXPORTS_ROOT });
  for (const [code, fields] of Object.entries(byCode)) {
    if (metadata[code]) Object.assign(metadata[code], fields, { transportSources: provenance[code] });
    else missingIssues.push(`transport stockpile entry without catalog record: ${code}`);
  }
  // Keep the calculator's historical Diesel conversion when the native default isn't serialized.
  if (metadata.Diesel && metadata.Diesel.volumeLiters == null) {
    metadata.Diesel.volumeLiters = 100;
    metadata.Diesel.transportSources = { ...metadata.Diesel.transportSources, volumeLiters: 'Legacy calculator fallback; native FuelCapacity not exported' };
  }
}


// ═══════════════════════════════════════════════════════════════════
// PART 2: RECIPE GENERATION
// ═══════════════════════════════════════════════════════════════════

// ── Factory / MPF crate recipes ────────────────────────────────────

const crateRecipes = {};
for (const [codeName, row] of Object.entries(itemData)) {
  if (!row.CostPerCrate || row.CostPerCrate.length === 0) continue;
  const hasRealInput = row.CostPerCrate.some(inp => inp.ItemCodeName && inp.ItemCodeName !== 'None' && inp.Quantity > 0);
  if (!hasRealInput) continue;
  // Only items the game actually assigns to a Factory/MPF queue
  // (productionCategories.factory / .massProduction, sourced from
  // BPFactory.json / BPMassProduction.json) are genuinely crate-producible
  // there. Many facility-only items (Cmats, Coal, Metal…) carry a legacy
  // CostPerCrate in BPItemDynamicData but are NOT Factory/MPF products —
  // including them would falsely list them as Factory/MPF-makeable.
  if (!productionCategories.factory[codeName] && !productionCategories.massProduction[codeName]) continue;

  crateRecipes[codeName] = {
    inputs: row.CostPerCrate
      .filter(inp => inp.ItemCodeName && inp.ItemCodeName !== 'None')
      .map(inp => ({ codeName: inp.ItemCodeName, quantity: inp.Quantity })),
    outputs: [{ codeName, quantity: row.QuantityPerCrate }],
    duration: row.CrateProductionTime,
    retrieveSingle: row.SingleRetrieveTime,
    retrieveCrate: row.CrateRetrieveTime,
    researchLevel: row.ResearchLevel,
  };
}

// ── Facility recipes ───────────────────────────────────────────────

const canonMap = new Map(Object.keys(metadata).map(c => [c.toLowerCase(), c]));
const canon = c => canonMap.get(c.toLowerCase()) ?? c;

const parseConversion = entry => parseFacilityConversion(entry, canon);

// Vehicle factory data: Build costs are in BPVehicleDynamicData.json ResourceAmounts
// AssemblyItems style: {CodeName, Duration, CrateCodeName, RequiredCodeName}
function hasRealResources(bundle) {
  if (!bundle) return false;
  const main = bundle.Resource || {};
  if (main.CodeName && main.CodeName !== 'None' && main.Quantity > 0) return true;
  for (const o of (bundle.OtherResources || [])) {
    if (o.CodeName && o.CodeName !== 'None' && o.Quantity > 0) return true;
  }
  return false;
}

function extractResourceInputs(codeName) {
  const row = tableRow(vehicleData, codeName);
  if (!row) return null;
  const inputs = [];
  const ra = row.ResourceAmounts || {};
  const main = ra.Resource || {};
  if (main.CodeName && main.CodeName !== 'None' && main.Quantity > 0) {
    inputs.push({ codeName: main.CodeName, quantity: main.Quantity });
  }
  for (const o of (ra.OtherResources || [])) {
    if (o.CodeName && o.CodeName !== 'None' && o.Quantity > 0) {
      inputs.push({ codeName: o.CodeName, quantity: o.Quantity });
    }
  }
  return inputs.length > 0 ? inputs : null;
}

function extractAltResourceInputs(codeName) {
  const row = tableRow(vehicleData, codeName);
  if (!row) return null;
  const inputs = [];
  const alt = row.AltResourceAmounts || {};
  const main = alt.Resource || {};
  if (main.CodeName && main.CodeName !== 'None' && main.Quantity > 0) {
    inputs.push({ codeName: main.CodeName, quantity: main.Quantity });
  }
  for (const o of (alt.OtherResources || [])) {
    if (o.CodeName && o.CodeName !== 'None' && o.Quantity > 0) {
      inputs.push({ codeName: o.CodeName, quantity: o.Quantity });
    }
  }
  return inputs.length > 0 ? inputs : null;
}

function extractStructureResourceInputs(codeName) {
  const row = structureData[codeName];
  if (!row) return null;
  const inputs = [];
  const ra = row.ResourceAmounts || {};
  const main = ra.Resource || {};
  if (main.CodeName && main.CodeName !== 'None' && main.Quantity > 0) {
    inputs.push({ codeName: main.CodeName, quantity: main.Quantity });
  }
  for (const o of (ra.OtherResources || [])) {
    if (o.CodeName && o.CodeName !== 'None' && o.Quantity > 0) {
      inputs.push({ codeName: o.CodeName, quantity: o.Quantity });
    }
  }
  return inputs.length > 0 ? inputs : null;
}

function extractStructureAltResourceInputs(codeName) {
  const row = structureData[codeName];
  if (!row) return null;
  const inputs = [];
  const alt = row.AltResourceAmounts || {};
  const main = alt.Resource || {};
  if (main.CodeName && main.CodeName !== 'None' && main.Quantity > 0) {
    inputs.push({ codeName: main.CodeName, quantity: main.Quantity });
  }
  for (const o of (alt.OtherResources || [])) {
    if (o.CodeName && o.CodeName !== 'None' && o.Quantity > 0) {
      inputs.push({ codeName: o.CodeName, quantity: o.Quantity });
    }
  }
  return inputs.length > 0 ? inputs : null;
}

function buildRecipeWithInputs(item, resourceInputs, upgradeInputs) {
  const recipe = {
    ...facilityAssemblyFields(item, canon),
    outputs: [{ codeName: item.CodeName, quantity: 1 }],
    duration: item.Duration || 0,
    inputs: [],
    requires: null,
  };
  if (item.CrateCodeName && item.CrateCodeName !== 'None') {
    recipe.inputs.push({ codeName: item.CrateCodeName, quantity: 1 });
  }
  if (item.RequiredCodeName && item.RequiredCodeName !== 'None') {
    recipe.requires = item.RequiredCodeName;
    recipe.inputs.push({ codeName: item.RequiredCodeName, quantity: 1 });
  }
  if (resourceInputs) {
    for (const inp of resourceInputs) {
      const existing = recipe.inputs.find(i => i.codeName === inp.codeName);
      if (existing) existing.quantity += inp.quantity;
      else recipe.inputs.push(inp);
    }
  }
  if (upgradeInputs) {
    for (const inp of upgradeInputs) {
      const existing = recipe.inputs.find(i => i.codeName === inp.codeName);
      if (existing) existing.quantity += inp.quantity;
      else recipe.inputs.push(inp);
    }
  }
  return recipe;
}

function parseAssemblyItem(item) {
  const recipes = [];
  const row = tableRow(vehicleData, item.CodeName);
  const structRow = !row ? (structureData[item.CodeName] || null) : null;

  // For ALL vehicle pad recipes (scratch builds and upgrades alike),
  // use AltResourceAmounts. ResourceAmounts (RMats/Bmats) are for MPF,
  // and UpgradeResourceAmounts is for garage upgrades, not pads.
  // For structure-type items (ship parts, fort parts), check structureData.
  if (row && hasRealResources(row.AltResourceAmounts)) {
    const altInputs = extractAltResourceInputs(item.CodeName);
    if (altInputs) {
      recipes.push(buildRecipeWithInputs(item, altInputs, null));
    }
  } else if (structRow && hasRealResources(structRow.AltResourceAmounts)) {
    // Structure items use AltResourceAmounts too (ship parts, fort parts)
    const altInputs = extractStructureAltResourceInputs(item.CodeName);
    if (altInputs) {
      recipes.push(buildRecipeWithInputs(item, altInputs, null));
    }
  }
  // Fallback: no alt resources, use base ResourceAmounts
  if (recipes.length === 0) {
    if (row) {
      const baseInputs = extractResourceInputs(item.CodeName);
      if (baseInputs) {
        recipes.push(buildRecipeWithInputs(item, baseInputs, null));
      }
    }
    if (recipes.length === 0 && structRow) {
      const structInputs = extractStructureResourceInputs(item.CodeName);
      if (structInputs) {
        recipes.push(buildRecipeWithInputs(item, structInputs, null));
      }
    }
    if (recipes.length === 0) {
      // No cost data at all (e.g. some ship parts, fort parts)
      recipes.push(buildRecipeWithInputs(item, null, null));
    }
  }

  return recipes;
}

const facilities = {};
for (const { path, key } of facilityFiles.sort((a,b) => a.key.localeCompare(b.key))) {
  const absPath = GAME_DATA + '/' + path;
  if (!fs.existsSync(absPath)) { console.warn(`Skipping ${path}: file not found`); continue; }
  const data = readJSON(absPath);
  const entry = findDefaultEntry(data);
  if (!entry) { console.warn(`Skipping ${path}: no Default__ entry`); continue; }

  const props = entry.Properties || {};
  const baseConversions = props.ConversionEntries || [];
  const modifications = props.Modifications || [];
  // Building-level power draw (MW) from PowerGridInfo. Every recipe of the
  // facility inherits it whenever its own conversion PowerDelta is 0 — i.e. a
  // facility draws its base power whenever it runs, and only recipes that
  // specify their own (non-zero) PowerDelta override it.
  const buildingPower = (props.PowerGridInfo?.PowerDelta) || 0;

  // Modification display names live in a sibling *_UpgradeSlotComponent.json
  // file (the facility file's own DisplayName is null). Load it and build a
  // modKey→name map so we emit the in-game name (e.g. enum "Recycler" →
  // "Assembly Bay", "RocketFactory" → "Rocket Battery Workshop") instead of a
  // prettified enum key.
  const slotPath = `Structures/Facilities/Modifications/Data/BP${key}_UpgradeSlotComponent.json`;
  const modNames = {}, modDetails = {};
  const modCosts = {}; // The slot asset supplies build prices per fort tier; do not confuse recipe I/O with upgrade costs.
  if (fs.existsSync(GAME_DATA + '/' + slotPath)) {
    const slotData = readJSON(GAME_DATA + '/' + slotPath);
    const slotEntry = findDefaultEntry(slotData);
    for (const m of (slotEntry?.Properties?.Modifications || [])) {
      const mk = m.Key ? m.Key.replace('EFortModificationType::', '') : '?';
      const name = m.Value?.DisplayName?.SourceString;
      if (name && mk !== 'Default') modNames[mk] = name;
      modDetails[mk] = facilityModificationFields(m.Value, canon);
      for (const tier of m.Value?.Tiers ?? []) {
        const amounts = buildCostFromResourceAmounts(tier.Value?.ResourceAmounts);
        if (amounts) (modCosts[mk] ??= {})[tier.Key.split('::').pop()] = Object.fromEntries(amounts.map(r => [canon(r.codeName), r.quantity]));
      }
    }
  }

  const facility = {
    displayName: getDisplayName(data),
    codeName: getCodeName(data),
    buildCost: Object.fromEntries((buildCostFromResourceAmounts(structureData[key]?.ResourceAmounts) || []).map(r => [canon(r.codeName), r.quantity])),
    baseRecipes: [],
    modifications: {},
  };

  // Vehicle factories use AssemblyItems instead of ConversionEntries
  const baseAssemblyItems = props.AssemblyItems || [];
  if (baseAssemblyItems.length > 0) {
    facility.baseRecipes = baseAssemblyItems.flatMap(parseAssemblyItem)
      .map(r => ({ ...r, powerDelta: r.powerDelta || buildingPower }));
  } else {
    facility.baseRecipes = baseConversions.map(parseConversion)
      .map(r => ({ ...r, powerDelta: r.powerDelta || buildingPower }));
  }

  for (const mod of modifications) {
    const modKey = mod.Key ? mod.Key.replace('EFortModificationType::', '') : '?';
    const modValue = mod.Value || {};
    const modAssemblyItems = modValue.AssemblyItems || [];
    if (modAssemblyItems.length > 0) {
      facility.modifications[modKey] = {
        displayName: modNames[modKey] || modValue.DisplayName?.SourceString || null,
        recipes: modAssemblyItems.flatMap(parseAssemblyItem)
          .map(r => ({ ...r, powerDelta: r.powerDelta || buildingPower })),
      };
    } else {
      facility.modifications[modKey] = {
        displayName: modNames[modKey] || modValue.DisplayName?.SourceString || null,
        recipes: (modValue.ConversionEntries || []).map(parseConversion)
          .map(r => ({ ...r, powerDelta: r.powerDelta || buildingPower })),
      };
    }
  }
  for (const [mk, details] of Object.entries(modDetails)) {
    if (facility.modifications[mk]) Object.assign(facility.modifications[mk], details);
  }
  for (const [mk, costsByTier] of Object.entries(modCosts)) {
    if (facility.modifications[mk]) facility.modifications[mk].buildCostsByTier = costsByTier;
  }
  facilities[key] = facility;
}

// ── Large aircraft: frame items and depot assembly ────────────────────────
// Each AircraftAssembly output represents a frame, not a finished plane.
const FRAME_SUFFIX = 'Frame'
const asmMod = facilities.FacilityVehicleFactory2?.modifications?.AircraftAssembly
const framePlanes = new Set(asmMod?.recipes.flatMap(r => r.outputs.map(o => o.codeName)) ?? [])
const depotRecipes = []
for (const plane of framePlanes) {
  const frame = plane + FRAME_SUFFIX
  if (!metadata[frame]) {
    const src = metadata[plane]
    if (!src) { missingIssues.push(`aircraft frame source missing: ${plane}`); continue }
    // A production intermediate, not another flyable vehicle with its own crew and armament.
    metadata[frame] = { displayName: `${src.displayName} (Frame)`, itemType: 'vehicle', frameOf: plane, warden: src.warden }
    iconCoverage.register(frame, { from: plane })
  }

  // Each intact BasePartCodeName supplies one slot, including roof slots.
  const parts = aircraftPartsByPlane.get(plane)
  if (!parts) { missingIssues.push(`aircraft depot parts missing: ${plane}`); continue }
  depotRecipes.push({
    outputs: [{ codeName: plane, quantity: 1 }],
    duration: 0,
    powerDelta: 0,
    requires: null,
    inputs: [
      { codeName: frame, quantity: 1 },
      ...parts.map(([codeName, quantity]) => ({ codeName, quantity })),
    ],
  })
}

if (asmMod) {
  for (const r of asmMod.recipes) {
    // Preserve the existing omission: AircraftCrate is not in the raw material amounts.
    r.inputs = r.inputs.filter(i => i.codeName !== 'AircraftCrate')
    for (const o of r.outputs) o.codeName += FRAME_SUFFIX
  }
} else {
  missingIssues.push('AircraftAssembly modification not found on FacilityVehicleFactory2')
}
facilities.AircraftDepot = {
  displayName: 'Aircraft Depot',
  codeName: 'AircraftDepot',
  pseudo: true,
  baseRecipes: depotRecipes,
}

const recipesOutput = {
  _gameBuild: gameBuild,
  _sources: [
    'War/Content/Blueprints/Data/BPItemDynamicData.json — Factory/MPF crate recipes',
    'War/Content/Blueprints/Structures/ — facility conversion recipes',
  ],
  _recipeCounts: {
    factoryMpfCrateRecipes: Object.keys(crateRecipes).length,
    facilityFiles: facilityFiles.length,
  },
  factory: {
    displayName: 'Factory / Mass Production Factory',
    codeName: 'Factory / MassProduction',
    crateRecipes,
  },
  facilities,
};

// Use the actual game names, including materials added/renamed in this build.
for (const entry of Object.values(metadata)) {
  for (const r of [...(entry.crateCost ?? []), ...(entry.buildCost ?? []), ...(entry.tierCost ?? [])]) {
    r.codeName = canon(r.codeName); r.displayName = metadata[r.codeName]?.displayName ?? r.codeName;
  }
  for (const arm of entry.armaments ?? []) {
    if (arm.ammoCodeNames) arm.ammoCodeNames = arm.ammoCodeNames.map(canon);
    for (const k of ['itemCodeName', 'secondaryAmmoCodeName']) if (arm[k]) arm[k] = canon(arm[k]);
  }
}
for (const facility of Object.values(facilities)) {
  for (const r of [...facility.baseRecipes, ...Object.values(facility.modifications ?? {}).flatMap(m => m.recipes)]) {
    for (const io of [...r.inputs, ...r.outputs]) io.codeName = canon(io.codeName);
    if (r.requires) r.requires = canon(r.requires);
  }
}
const resources = extractResourceFields({ blueprintsRoot: GAME_DATA, resolveRef, metadata });
addResourceFields(resources, { metadata, iconCoverage, resolveRef });
const iconAudit = await iconCoverage.finish({ metadata, recipes: recipesOutput, extraGroups: { csvPosition: [...positionsInventory, ...positionsStockpile] } });
if (process.env.FOXHOLE_ICON_AUDIT) fs.writeFileSync(process.env.FOXHOLE_ICON_AUDIT, JSON.stringify(iconAudit, null, 2));
const unresolved = Object.entries(iconAudit.coverage).flatMap(([group, v]) => Object.keys(v.missing).map(k => `${group}: ${k}`));
missingIssues.push(...unresolved, ...iconAudit.sourceIssues.map(i => `${i.role} icon: ${i.code} (${i.state}: ${i.package})`));
if (iconAudit.coverage.metadata.covered !== Object.keys(metadata).length) throw Error(`Missing catalog icons: ${Object.keys(iconAudit.coverage.metadata.missing).join(', ')}`);
const oldIcons = path.join(publicDir, 'icons');
if (fs.existsSync(oldIcons)) fs.renameSync(oldIcons, path.join(scratch, 'previous'));
fs.renameSync(path.join(scratch, 'icons'), oldIcons);
fs.writeFileSync(path.join(outputData, 'missing.txt'), ['# Unresolved source references', ...missingIssues.sort(), ''].join('\n'));
fs.writeFileSync(path.join(outputData, 'damage-payloads.json'), JSON.stringify({ gameBuild, blastPayloads }, null, 2));
// Keep global definitions and unbound component profiles separate from catalog pages.
for (const [file, records] of Object.entries({
  'resource-fields': resources,
  world: worldDetails({ resolveRef }),
  definitions: {
    ...catalogDefinitions({ resolveRef }), factoryOperations: factoryDefinitions({ resolveRef }),
    facilityStandaloneMods: nonProductionFacilityDefinitions({ resolveRef, metadata, facilities, canon }),
    mpfPacks: mpfDefinitions({ gameBuild, resolveRef, metadata, vehicleData, structureData }),
  },
  'logistics-definitions': logisticsDefinitions({ structureData, itemData, resolveRef, metadata }),
  'vehicle-component-profiles': vehicleComponentProfiles(componentTables),
  'combat-definitions': combatDefinitions({ blueprintsRoot: GAME_DATA, resolveRef, ammoData, weaponData, mountData, grenadeData, meleeData, vehicleData, shipData, airData }),
})) fs.writeFileSync(path.join(outputData, `${file}.json`), JSON.stringify({ gameBuild, ...records }, null, 2) + '\n');
fs.writeFileSync(OUTPUT_METADATA, JSON.stringify(metadata, null, 2));
fs.writeFileSync(OUTPUT_RECIPES, JSON.stringify(recipesOutput, null, 2));
console.log(`Catalog: ${iconAudit.coverage.metadata.covered}/${Object.keys(metadata).length} icons; ${missingIssues.length} unresolved references (parser/data/missing.txt)`);
console.log(`\nRecipe generation:`);
console.log(`  ${Object.keys(crateRecipes).length} crate recipes (Factory/MPF)`);
console.log(`  ${Object.keys(facilities).length} facilities`);
console.log(`  → ${OUTPUT_RECIPES}`);