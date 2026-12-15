#!/usr/bin/env python3
"""Generate standard full public stockpile catalogs for pinned builds.

Inputs are FModel exports and repository U66 witnesses, not a game session or
export/metadata caches. Catalogs assume Export Empty Stockpile Entries is on;
per-stockpile overrides and extra live contents are outside this scope.
"""
import argparse
import csv
import itertools
import json
import re
import sys
from collections import defaultdict
from functools import cache
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
SECTIONS = (
    'base.Items.default', 'depot.ItemCrates.default', 'depot.Vehicles.stockpilableLand',
    'depot.VehicleCrates.default', 'depot.Structures.stockpilable',
    'depot.StructureCrates.constructionYard',
)
SCOPE = ('Native-derived standard catalogs; public Town Base and land Storage Depot; '
         'export empty entries on; not checked against an actual {version} clipboard capture.')


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def enum(value):
    return value.rsplit('::', 1)[-1] if value else None


def fname(value):
    return value if isinstance(value, str) and value.casefold() not in ('', 'none') else None


def lexical(value):
    key = value.casefold()
    match = re.fullmatch(r'(.*)_(0|[1-9][0-9]*)', key)
    return (match[1], int(match[2]) + 1) if match else (key, 0)


def unique(codes):
    result = {}
    for code in codes:
        if fname(code):
            result.setdefault(code.casefold(), code)
    return list(result.values())


class Exports:
    def __init__(self, location, native):
        self.location = location
        self.root = location / 'War/Content/Blueprints'
        self.native = native
        self.methods = native['relatedMethods']

    def ref(self, obj):
        path = (obj or {}).get('ObjectPath', '')
        if path.startswith('War/'):
            return self.location / (path.rsplit('.', 1)[0] + '.json')

    @cache
    def asset(self, path):
        """Resolved native parent, inherited CDO, exported subobjects, own-CodeName flag."""
        entries = read_json(path)
        cdo = next((e for e in entries if e['Name'].startswith('Default__')), {})
        klass = next((e for e in entries
                      if e['Type'] == 'BlueprintGeneratedClass' and e['Name'] == cdo.get('Type')), {})
        parent = klass.get('SuperStruct') or cdo.get('SuperStruct') or {}
        properties = cdo.get('Properties', {})
        parent_path = self.ref(parent)
        if parent_path and parent_path != path and parent_path.is_file():
            cls, inherited, previous, _ = self.asset(parent_path)
            return cls, inherited | properties, previous + entries, 'CodeName' in properties
        cls = parent.get('ObjectName', '').removeprefix("Class'").rstrip("'")
        return cls, properties, entries, 'CodeName' in properties

    @cache
    def ancestors(self, cls):
        result = set()
        while cls:
            result.add(cls)
            cls = self.native['nativeParents'].get(cls)
        return result

    def index(self):
        roles = ('ItemPickup', 'SimVehicle', 'BuildableStructure')
        indices = {role: defaultdict(list) for role in roles}
        for path in sorted(self.root.rglob('*.json')):
            raw = path.read_bytes()
            if b'"Default__' not in raw or b'BlueprintGeneratedClass' not in raw:
                continue
            cls, props, _, own_code = self.asset(path)
            if not (code := fname(props.get('CodeName'))):
                continue
            for role in roles:
                if role in self.ancestors(cls):
                    indices[role][code.casefold()].append((code, cls, props, own_code, path))
                    break
        return [indices[role] for role in roles]

    def profile_flags(self):
        rows = self.asset(self.root / 'Data/BPItemProfileTable.json')[1]['ItemProfileTable']
        return {enum(row['Key']): row['Value'] for row in rows}

    def assembly_crate_products(self):
        for station in self.native['assemblyStations']:
            cfg = self.asset(self.root / f'Structures/Facilities/BP{station}.json')[1]
            batches = [cfg['AssemblyItems'], *(r['Value']['AssemblyItems'] for r in cfg['Modifications'])]
            for group in batches:
                for row in group:
                    if fname(row.get('CrateCodeName')):
                        yield row['CodeName'].casefold()

    def vehicle_build_type(self, cls, props):
        # LandingCraft's constructor initializes VehicleBuildType to VehicleFactory (4).
        return enum(props.get('VehicleBuildType')) or (
            'VehicleFactory' if 'LandingCraft' in self.ancestors(cls) else 'NotBuildable')

    def mount_links(self, path):
        cls, props, _, _ = self.asset(path)
        fn = self.native['mountRelatedSlot178'][cls]
        if fn == self.methods['mountMultiAmmo']:
            return props.get('MultiAmmo', {}).get('CompatibleAmmoNames', [])
        if fn == self.methods['mountAmmo']:
            return [props.get('AmmoName')]
        raise ValueError(f'Unknown native mount dispatch: {cls} ({fn})')

    def related(self, item, structures):
        component = item[2].get('ItemComponentClass')
        if not component:
            return []
        cls, props, _, _ = self.asset(self.ref(component))
        fn = self.native['itemRelatedSlot178'][cls]
        deploy = fname(props.get('DeployCodeName'))
        mounts = []
        if deploy:
            structure = structures[deploy.casefold()]
            struct_class, _, entries, _ = self.asset(structure[4])
            if self.native['structureSlot30'][struct_class] != self.methods['deployedStructure']:
                raise ValueError(f'Unknown native deployable structure dispatch: {struct_class}')
            # The native seat constructor sets the weapon-seat gate (this+0x26a) true.
            # This build's authored item deployments resolve to zero or one weapon seat.
            mounts = [self.mount_links(self.ref(e['Properties']['MountComponent'])) for e in entries
                      if e['Type'] == 'StructureSeatComponent' and e.get('Properties', {}).get('MountComponent')]
            if len(mounts) > 1:
                raise ValueError(f'Multiple weapon seats on {deploy}; check effective SCS order')
        if fn == self.methods['itemMultiAmmo']:
            linked = props.get('MultiAmmo', {}).get('CompatibleAmmoNames', [])
        elif fn in (self.methods['itemScalarOrDeploy'], self.methods['itemGrenadeAdapter']):
            # The catalog uses CDOs, so GrenadeAdapter's native mode flag is false.
            linked = (mounts[0] if mounts else []) if deploy else [props.get('CompatibleAmmoCodeName')]
        else:
            raise ValueError(f'Unknown native item dispatch: {cls} ({fn})')
        return unique(itertools.chain(linked, *mounts))


def select(index, predicate):
    selected = {}
    for key, group in index.items():
        matches = [row for row in group if predicate(row)]
        if matches:
            selected[key] = next((r for r in matches if r[3]), matches[0])
    return selected


def order_items(exports, items, structures):
    cats = exports.native['category']
    links = {key: exports.related(row, structures) for key, row in items.items()}

    def item_key(key):
        props = items[key][2]
        # AItemPickup's constructor defaults ItemCategory to Misc.
        category = enum(props.get('ItemCategory')) or 'Misc'
        first = links[key][0] if links[key] else 'None'
        return cats[category], not props.get('ItemComponentClass'), lexical(first)

    # The native stable sort preserves the lexical presort for equal keys.
    ordered = sorted(sorted(items, key=lexical), key=item_key)
    targets = {}
    for owner in ordered:
        for link in links[owner]:
            # The native sparse map replaces the owner without moving the first target slot.
            targets[link.casefold()] = owner
    for target, owner in targets.items():
        if target in ordered:
            ordered.remove(target)
            if owner in ordered:
                ordered.insert(ordered.index(owner) + 1, target)
    return ordered


def catalogs(exports, include_seaport):
    items, vehicles, structures = exports.index()
    flags = exports.profile_flags()
    visible = select(items, lambda row: row[2].get('bHideContent') is not True)
    ordered = order_items(exports, visible, select(structures, lambda row: row[3]))
    if set(ordered) != set(visible):
        raise ValueError('Native item move pass changed the visible item set')

    def profile(row):
        name = enum(row[2].get('ItemProfileType'))
        if not name and row[1] == 'WoundedCarriedItemPickup':
            name = 'UniqueItem'  # WoundedCarriedItemPickup's constructor writes enum value 0x10.
        return flags[name]

    def vehicle(row, allow_water=False):
        _, cls, props, own, _ = row
        return (own and props.get('bIsStockpilable') is not False
                and (allow_water or exports.vehicle_build_type(cls, props) != 'Shipyard')
                and 'AirVehicle' not in exports.ancestors(cls))

    assembly = set(exports.assembly_crate_products())
    # Explicit native exclusions from the default vehicle crate registry.
    relics = {code.casefold() for code in exports.native['vehicleCrateExclusions']}

    def vehicle_crate(row):
        code, cls, props, own, _ = row
        key = code.casefold()
        return own and (key in assembly or (
            key not in relics and exports.vehicle_build_type(cls, props) in
            ('AircraftFactory', 'VehicleFactory', 'Shipyard')))

    def building(row):
        _, cls, props, own, _ = row
        return own and props.get('bIsStockpilable', 'MaterialPlatform' in exports.ancestors(cls)) is True

    def lexical_section(index, test):
        chosen = select(index, test)
        return [chosen[key] for key in sorted(chosen, key=lexical)]

    seaport_vehicles = []
    if include_seaport:
        entries = read_json(exports.root / 'Structures/BPSeaport.json')
        config, = [e['Properties'] for e in entries if e['Type'] == 'GenericStockpileComponent'
                   and e['Name'] == 'GenericStockpileComponent']
        if not config.get('bAllowWaterVehicles') or config.get('bAllowAirVehicles'):
            raise ValueError('Unexpected public seaport vehicle filter')
        seaport_vehicles = lexical_section(vehicles, lambda row: vehicle(row, allow_water=True))

    return (
        [visible[key] for key in ordered if profile(visible[key])['bIsStockpilable']],
        [visible[key] for key in ordered if profile(visible[key])['bIsCratable']],
        lexical_section(vehicles, vehicle),
        lexical_section(vehicles, vehicle_crate),
        lexical_section(structures, building),
        lexical_section(structures, lambda r: r[3] and enum(r[2].get('BuildLocationType')) == 'ConstructionYard'),
    ), seaport_vehicles


def historical(path):
    with path.open(newline='', encoding='utf-8-sig') as f:
        rows = csv.reader(f)
        next(rows)
        return [[','.join(row[:-1]).removesuffix(' (Crate)') for row in group]
                for keep, group in itertools.groupby(rows, bool) if keep]


def compare(rows, labels):
    # Names are historical joins only; catalog membership/order is already fixed.
    indices = defaultdict(set)
    for i, (_, _, props, _, _) in enumerate(rows):
        if label := props.get('DisplayName', {}).get('SourceString'):
            indices[label].add(i)
    matched, unresolved = [], []
    for label in labels:
        if len(indices[label]) == 1:
            matched.append(next(iter(indices[label])))
        else:
            unresolved.append(label)
    seen = set(matched)
    return dict(historicalRows=len(labels), matched=len(matched), unresolved=unresolved,
                concordant=matched == sorted(seen),
                addedOrUnmatched=[row[0] for i, row in enumerate(rows) if i not in seen])


def generate(root, examples, version='current'):
    native = read_json(HERE / f'native-{version}.json')
    build = read_json(root / 'game-build.json')
    required = ('steamBuildId', 'branch', *native.get('requiredExportProvenance', ()))
    for field in required:
        if str(build.get(field)) != native[field]:
            raise ValueError(f'Exports provenance mismatch ({field}): expected {native[field]}, got {build.get(field)}')
    rows, seaport_vehicles = catalogs(Exports(root, native), include_seaport=version == 'current')
    sizes = tuple(map(len, rows))
    expected = tuple(native['expectedSectionLengths'])
    if sizes != expected:
        raise ValueError(f'Unexpected section lengths {sizes}; expected {expected}')
    witnesses = historical(examples / 'u66_base.csv') + historical(examples / 'u66_stockpile.csv')
    checks = {key: compare(section, names)
              for key, section, names in zip(SECTIONS, rows, witnesses, strict=True)}
    if failed := {key: c for key, c in checks.items() if c['unresolved'] or not c['concordant']}:
        raise ValueError(f'U66 witness mismatch: {failed}')
    extra = {}
    if version == 'current':
        # Captures verify the independently derived order, including empty and loose rows.
        for kind, sections in [('base', rows[:1]), ('stockpile', (rows[1], seaport_vehicles, *rows[3:]))]:
            capture = historical(examples / f'u68_{kind}.csv')
            for i, (section, labels) in enumerate(zip(sections, capture, strict=True)):
                if labels != [row[2]['DisplayName']['SourceString'] for row in section]:
                    raise ValueError(f'U68 {kind} witness mismatch in section {i + 1}')
        extra['seaportVehicles'] = [r[0] for r in seaport_vehicles]
        # A check for recognizable English rows, never a translation or position lookup.
        extra['englishNames'] = {row[0]: row[2]['DisplayName']['SourceString']
                                 for section in (*rows, seaport_vehicles) for row in section}
        scope = 'Standard full public Town Base, land Storage Depot and Seaport; U68 Town Base and Seaport captures verified.'
    else:
        scope = SCOPE.format(version=version.upper())
    return dict(gameBuild=int(native['steamBuildId']), scope=scope, **extra,
                inventory=[r[0] for r in rows[0]], stockpile=[r[0] for section in rows[1:] for r in section],
                sectionLengths=dict(zip(SECTIONS, sizes, strict=True)), u66CrossCheck=checks)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--version', choices=('current', 'u67', 'u68'), default='current',
                     help='pinned native catalog build (default: current; u68 is archived devbranch)')
    cli.add_argument('--exports', type=Path, help='root of pinned exports (current defaults to game_data/active-exports)')
    cli.add_argument('--examples', type=Path, default=REPO / 'parser/examples',
                     help='directory containing the U66 and public U68 CSV witnesses (default: parser/examples)')
    cli.add_argument('--output', type=Path, required=True, help='new JSON file; refuses to overwrite')
    args = cli.parse_args()
    if args.version != 'current' and args.exports is None:
        cli.error('--exports is required for archived builds')
    if args.output.exists():
        cli.error(f'refusing to overwrite {args.output}')
    try:
        data = generate(args.exports or REPO / 'game_data/active-exports', args.examples, args.version)
        with args.output.open('x', encoding='utf-8') as f:
            f.write(json.dumps(data, indent=2, ensure_ascii=False) + '\n')
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f'{cli.prog}: {exc}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
