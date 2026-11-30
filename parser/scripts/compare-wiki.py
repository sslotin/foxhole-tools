#!/usr/bin/env python3
"""Offline comparison of pinned wiki fields with generated Foxhole data (never writes game data)."""

import argparse
import csv
from collections import Counter, defaultdict
from dataclasses import dataclass
from decimal import Decimal, ROUND_CEILING, ROUND_FLOOR, ROUND_HALF_UP
from hashlib import sha256
from html import unescape
import json
from pathlib import Path
import re
import unicodedata
from urllib.parse import unquote


ROOT = Path(__file__).resolve().parents[2]
AUDIT = ROOT / 'tmp/u68-wiki-audit'
VERIFIED = {'code', 'code+title'}
NUMBER = r'[+-]?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]+)?'
MOUNT_FIELD = re.compile(r'(a[0-9]+)_(reloadtime|magazinesize|firingtime|traverse|rangemax)$')
MOUNT_FIELDS = {
    'reloadtime': ('reloadSeconds', 's', 'reload'), 'magazinesize': ('magazineSize', 'rounds', 'magazine'),
    'firingtime': ('firingDurationSeconds', 's', 'firing duration'),
    'traverse': ('minYawDegrees/maxYawDegrees', '°', 'traverse'),
    'rangemax': ('maxRangeMeters', 'm', 'maximum range'),
}
GAME_ENUMS = Path(__file__).with_name('overrides') / 'game-enums.json'
NUMBER_FIELDS = {
    'husk_hp': ('huskData.maxHealth', 'HP'),
    'husk_decay_start': ('huskData.decayStartHours', 'h'),
    'husk_decay_duration': ('huskData.decayDurationHours', 'h'),
    'decay_start': ('structureData.decayStartHours', 'h'),
    'decay_duration': ('structureData.decayDurationHours', 'h'),
    'structure_hp': ('structureData.maxHealth', 'HP'),
    'vehicle_hp': ('vehicleData.maxHealth', 'HP'),
    'armour_hp': ('vehicleData.tankArmour', 'HP'),
    'min_pen_chance': ('vehicleData.tankArmourMinPenetrationChance', '%'),
    'max_pen_chance': ('maxPenetrationChance', '%'),
    'encumbrance': ('encumbrance', 'encumbrance points'),
    'encumbrance_worn': ('equippedEncumbrance', 'encumbrance points'),
    'disable_chance_tracks': ('subsystemDisableChances.Track', '%'),
    'disable_chance_turret': ('subsystemDisableChances.Turret', '%'),
    'disable_chance_turret2': ('subsystemDisableChances.Turret2', '%'),
    'disable_chance_fueltank': ('subsystemDisableChances.FuelTank', '%'),
}
TEXT_FIELDS = {'armour_type': 'armourType', 'husk_armour_type': 'huskData.armourType'}
SPEED_FIELDS = {
    'speed': ('road', 'vehicleSpeed.road', 'vehicleData.maxWalkSpeed'),
    'offspeed': ('off-road', 'vehicleSpeed.offRoad', 'vehicleData.defaultSurfaceMovementRate'),
    'waterspeed': ('water', 'vehicleSpeed.water', 'shipData.MaxPropellerRPM'),
    'boostspeed': ('boosted road', 'vehicleSpeed.boostedRoad', None),
    'boostspeed_off': ('boosted off-road', 'vehicleSpeed.boostedOffRoad', None),
    'boostspeed_water': ('boosted water', 'vehicleSpeed.boostedWater', None),
    'airspeed': ('air', 'vehicleSpeed.air', 'airData.MaxSpeedFromEngine'),
}
# Raw member spellings and documented wiki-to-game aliases, not site display labels.
BUILD_TOOLS = {'hammer': 'Hammer', 'shovel': 'Shovel', 'construction vehicle': 'Vehicle',
               'advanced construction vehicle': 'AdvancedVehicle',
               'construction equipment': 'ConstructionEquipment', 'mine boat': 'MineBoat'}
MINE_FLAGS = {'mine': 'canTriggerMine', 'infantrymine': 'canTriggerInfantryMine', 'watermine': 'canTriggerWaterMine'}
ENUM_FIELDS = {'itemcategory': 'itemCategory', 'itemprofiletype': 'itemProfileType',
               'equipmentslot': 'equipmentSlot', 'techid': 'techId'}
CONE_FIELDS = {'agility': ('agility', 'raw'), 'halfanglemax': ('maxApexHalfAngle', '°'),
               'halfanglemin': ('baselineApexHalfAngle', '°'), 'stabilitygainrate': ('stabilityGainRate', 'raw'),
               'stabilityfloorfrommovement': ('stabilityFloorFromMovement', 'raw'),
               'stabilitycostpershot': ('stabilityCostPerShot', 'raw'),
               'damage_multiplier': ('damageMultiplier', '×'), 'armourdamagemodifier': ('armourDamageModifier', '×')}
AMMO_FIELDS = {'damage': ('damage', 'HP', 1), 'damage_no_bug': ('damage', 'HP', 1),
               'explosion_radius_outer': ('explosionRadius', 'm', Decimal('.01')),
               'explosion_radius_inner': ('damageInnerRadius', 'm', Decimal('.01')),
               'addedburning': ('addedBurning', 'raw', 1), 'breachingmodifier': ('breachingModifier', '×', 1),
               'damage_type': ('damageType', 'damage class', 1),
               'tankarmourpenetrationfactor': ('tankArmourPenetrationFactor', '×', 1),
               'bapplytankarmourmechanics': ('applyTankArmourMechanics', 'boolean', 1),
               'bapplytankarmouranglerangebonuses': ('applyTankArmourAngleRangeBonuses', 'boolean', 1),
               'tankarmoureffecttype': ('tankArmourEffectType', 'tank armour effect', 1)}
FUEL_FIELDS = {'fuelrate': 'perMinute', 'fuelrate_water': 'waterPerMinute', 'fuelrate_boost': 'boostPerMinute'}
OTHER_FIELDS = {
    'crate_amount', 'tier_cost', 'magazine', 'reload', 'build_material', 'build_amount',
    'codename', 'name', 'chassisname', 'faction', 'itemflags', 'built_with',
    'repair', 'disable', 'slots', 'crew', 'passengers', 'shippable_size', 'trigger_mines',
    'fuelcap', 'fueltype', 'volume', 'pallet_amount', 'intel_type', 'intel_range', 'intelligence_icon',
    'maintenance_amount', 'capacity', 'ammo', 'ammo2', 'ammo3', 'ammo4', 'fuze', 'firing_mode',
    'fire_rate', 'firing_time', 'range_effective', 'range_max', 'packable', 'storable',
}
# These have examined proxies, but no universal equivalence. Keep them visible as such.
SEMANTIC_GAPS = {
    'category': 'wiki grouping is not the raw ItemCategory enum',
    'type': 'editorial entity subtype, not the raw profile/type enum',
    'chassis': 'names a base/parent vehicle rather than the display label ChassisName',
    'slot': 'wiki hotbar number; not necessarily a unique raw equipment slot',
    'base_tier': 'identifies whether it is a base build/upgrade, not raw Tier',
    'mobility': 'wiki movement grouping is not the raw vehicle movement profile',
    'encumbrance_bonus': 'wiki bonus varies by uniform/item filter; not base/equipped weight',
    'map_icon': 'wiki asset filename is not a game map icon enum',
    'intel_range_anchored': 'separate anchored detection mode not exported',
    'decay_rdz_immune': 'immunity is not the profile flag for bypassing rapid decay for nearby structures',
    'rammable': 'wiki names the effective vehicle class, not the damagedWhileDrivingOver boolean',
    'towed_weight': 'wiki towing class is not vehicle movement mass',
    'towing_power': 'wiki towing class is not a single verified game property',
    'construction_type': 'wiki construction taxonomy, not a raw build location or tool',
    'is_mounted': 'tripod-specific eligibility is not general vehicle-mount support',
}
PLACEHOLDER = re.compile(r'(?:[-–—?]+|n/?a|unknown|tbd(?:\b.*)?|placeholder(?:\b.*)?|todo(?:\b.*)?)', re.I)
DIFFERENCES = ('different', 'name drift', 'classification drift')
COMPARED = ('exact', 'precision-compatible', *DIFFERENCES)
DISP = {
    'bmats': 'Cloth', 'rmats': 'Wood', 'conmats': 'FacilityMaterials1',
    'pcmats': 'FacilityMaterials2', 'scmats': 'FacilityMaterials3',
    'raremats': 'FacilityMaterials9',
    **{f'amat{i}': f'FacilityMaterials{i+3}' for i in range(1, 6)},
}
COST_TERM = re.compile(r'([0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)\s*[x×]\s*'
                       r'\{\{\s*Disp\s*\|\s*([^|{}]+)(?:\|[^{}]*)?\}\}', re.I)
COST_SEPARATOR = re.compile(r'(?:\s|[,;+]|<br\s*/?>)*', re.I)


def norm(text):
    return ' '.join(unicodedata.normalize('NFKC', unescape(text)).translate(str.maketrans({'_': ' ', '⧸': '/', '⁄': '/'})).casefold().split())


def simple_label(text):
    """Unwrap common labels, not arbitrary markup or lists."""
    text = text.strip()
    m = re.fullmatch(r'\[\[([^\[\]|]+)(?:\|([^\[\]|]+))?\]\]', text)
    if m:
        return m[2] or m[1]
    m = re.fullmatch(r'\{\{\s*Disp\s*\|\s*([^|{}]+)(?:\|[^{}]*)?\}\}', text, re.I)
    return m[1].strip() if m else text


def get(obj, path):
    for key in path.split('.'):
        if not isinstance(obj, dict):
            return None
        obj = obj.get(key)
    return obj


def fmt(value):
    if value is None:
        return ''
    if isinstance(value, Decimal):
        return format(value, 'f')
    if isinstance(value, dict):
        return '; '.join(f'{k}={fmt(v)}' for k, v in sorted(value.items()))
    return str(value)


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'), parse_float=Decimal)


def numeric(value):
    return Decimal(value) if type(value) in (int, Decimal) else None


def wiki_number(text, units):
    suffixes = {'HP': r'\s*HP', '%': r'\s*%', 'h': r'\s*(?:h|hours?)',
                's': r'\s*(?:s|seconds?)', 'm/s': r'\s*m/s', 'rounds': r'\s*rounds?',
                'm': r'\s*(?:m|meters?)', '°': r'\s*°', '×': r'\s*[x×]',
                'L': r'\s*(?:L|liters?)', 'L/min': r'\s*L/min', 'Coal/min': r'\s*Coal/min',
                'rounds/min': r'\s*(?:rpm|rounds/min)'}
    suffix = suffixes.get(units)
    match = re.fullmatch(f'({NUMBER})' + (f'(?:{suffix})?' if suffix else ''), text.strip(), re.I)
    return Decimal(match[1].replace(',', '')) if match else None


@dataclass(frozen=True)
class Result:
    status: str
    game: object
    units: str
    reason: str


def unknown(units, reason, game=None):
    return Result('unconfirmed', game, units, reason)


def not_comparable(units, reason, game=None):
    return Result('not comparable', game, units, reason)


def compare_number(wiki, game, units, path, *, allow_truncation=False):
    candidate = numeric(game)
    if candidate is None:
        return unknown(units, f'{path}: no numeric value; omission/default cannot establish zero', game)
    expected = wiki_number(wiki, units)
    if expected is None:
        return not_comparable(units, f'{path}: wiki value is not a single number in the expected units', candidate)
    if expected == candidate:
        return Result('exact', candidate, units, path)
    # Rounding only applies to continuous fields, and is reported separately.
    if expected and candidate and units in {'h', 's', '%', 'm/s', 'encumbrance points', 'rounds/min', 'L/min', 'Coal/min', 'm', '°', 'raw', '×'}:
        # Whole-number RPM and hour labels are commonly rounded. For other stats
        # require at least a tenth (e.g. don't make 5.5 s equal to 6 s).
        places = min(0 if units in {'h', 'rounds/min'} else -1, expected.as_tuple().exponent)
        tick = Decimal(1).scaleb(places)
        if candidate.quantize(tick, rounding=ROUND_HALF_UP) == expected:
            return Result('precision-compatible', candidate, units, f'{path}: agrees after rounding to {abs(places)} decimal place(s)')
        # Some gathered decay, speed and threshold figures truncate their final decimal.
        if (units in {'h', 'm/s'} or allow_truncation) and expected.as_tuple().exponent < 0 and expected in (
                candidate.quantize(tick, rounding=ROUND_CEILING), candidate.quantize(tick, rounding=ROUND_FLOOR)):
            return Result('precision-compatible', candidate, units, f'{path}: within one final printed decimal digit (truncation/ceiling possible)')
    return Result('different', candidate, units, f'{path}: different comparable values; article and game build may differ')


def compare_label(wiki, game, units, path, *, drift='classification drift', enum=False):
    wiki = simple_label(wiki).strip()
    if not wiki or PLACEHOLDER.fullmatch(wiki) or re.search(r'[\[\]{}<>|]', wiki):
        return not_comparable(units, f'{path}: not a single comparable label', game)
    # Normalise typography, but do not treat editorial aliases as equality.
    key = lambda label: norm(label.translate(str.maketrans('“”‘’–—', '\"\"\'\'--')))
    if enum and not re.fullmatch(r'[A-Za-z][A-Za-z0-9_]*', wiki):
        return not_comparable(units, f'{path}: not an enum member spelling', game)
    if not isinstance(game, str) or not game or PLACEHOLDER.fullmatch(game):
        return unknown(units, f'{path}: not recorded or a placeholder', game)
    status = 'exact' if key(wiki) == key(game) else drift
    return Result(status, game, units, path)


def compare_boolean(wiki, game, path):
    expected = {'yes': True, 'no': False, 'true': True, 'false': False, '1': True, '0': False}.get(norm(wiki))
    if expected is None:
        return not_comparable('boolean', f'{path}: not a single explicit boolean', game)
    if type(game) is not bool:
        return unknown('boolean', f'{path}: no explicit boolean', game)
    return Result('exact' if game is expected else 'different', game, 'boolean', path)


class Comparison:
    def __init__(self, metadata, recipes):
        self.metadata = metadata
        self.enums = read_json(GAME_ENUMS)
        self.facilities = recipes.get('facilities', {})
        self.aliases = defaultdict(set)
        for code, entry in metadata.items():
            for label in (code, entry.get('displayName')):
                if label:
                    self.aliases[norm(label)].add(code.casefold())
        self.codes = {k.casefold(): k for k in metadata}

    def identifiers(self, label):
        name = norm(simple_label(label))
        return self.aliases[name] | ({DISP[name].casefold()} if name in DISP else set())

    def wiki_cost(self, text):
        resources = defaultdict(int)
        cursor = 0
        for term in COST_TERM.finditer(text):
            names = self.identifiers(term[2])
            if not COST_SEPARATOR.fullmatch(text[cursor:term.start()]) or len(names) != 1:
                return None
            resources[names.pop()] += int(term[1].replace(',', ''))
            cursor = term.end()
        return dict(resources) if resources and COST_SEPARATOR.fullmatch(text[cursor:]) else None

    def game_cost(self, cost):
        if isinstance(cost, dict):
            pairs = cost.items()
        elif isinstance(cost, list):
            pairs = ((r.get('codeName'), r.get('quantity')) for r in cost)
        else:
            return None
        resources = defaultdict(int)
        for name, quantity in pairs:
            if not isinstance(name, str) or numeric(quantity) is None:
                return None
            resources[name.casefold()] += quantity
        return dict(resources) or None

    def compare_cost(self, text, cost, path):
        units = 'items by material'
        candidate = self.game_cost(cost)
        display = {self.codes.get(k, k): v for k, v in candidate.items()} if candidate else cost
        if candidate is None:
            return unknown(units, f'{path}: no complete material list exported', display)
        expected = self.wiki_cost(text)
        if expected is None:
            return not_comparable(units, f'{path}: unsupported cost syntax or unresolved material', display)
        if expected == candidate:
            return Result('exact', display, units, path)
        return Result('different', display, units, f'{path}: material or amount differs; article and game build may differ')

    def mount_links(self, entry, peers):
        mounts = entry.get('armaments', [])
        links = {}
        for prefix in {match[1] for f in peers if (match := re.match(r'(a[0-9]+)_', f))}:
            ammo = [self.identifiers(v) for f, v in peers.items() if re.fullmatch(prefix + r'_ammoname[0-9]*', f)]
            name = norm(simple_label(peers.get(prefix + '_armamentname', '')))
            candidates, named = [], []
            for i, mount in enumerate(mounts):
                # Loader timing, modular equipment options and aircraft payload release are not gun reloads.
                if mount.get('kind') not in {'mount', 'fixed'}:
                    continue
                codes = {s.casefold() for s in mount.get('ammoCodeNames', [])}
                if secondary := mount.get('secondaryAmmoCodeName'):
                    codes.add(secondary.casefold())
                if not ammo or not all(len(a) == 1 and a <= codes for a in ammo):
                    continue
                candidates.append(i)
                weapon_labels = {norm(mount.get(k, '')) for k in ('weaponName', 'stationName', 'mountCodeName')}
                if name and name in weapon_labels:
                    named.append(i)
            links[prefix] = named or candidates
        return links

    def compare_mount(self, entry, field, text, peers, match):
        prefix, stat = match.groups()
        key, units, _ = MOUNT_FIELDS[stat]
        if get(entry, 'seatData.incomplete'):
            return unknown(units, 'seatData.incomplete: inherited seats are not resolved')
        links = self.mount_links(entry, peers)
        indices = links[prefix]
        if not indices:
            return unknown(units, 'no fixed/gun mount linked by uniquely resolvable wiki slot ammo')
        if len(indices) != 1 or any(indices[0] in other for p, other in links.items() if p != prefix):
            return unknown(units, 'multiple game mounts or competing wiki slots share the ammo link; not paired by order')
        mount = entry['armaments'][indices[0]]
        label = mount.get('mountCodeName') or mount.get('station')
        ammo = ', '.join(mount.get('ammoCodeNames', []))
        path = f'armaments[{label}].{key}, ammo: {ammo}'
        value = mount.get(key)
        if stat == 'traverse':
            yaw_min, yaw_max = (numeric(mount.get(k)) for k in ('minYawDegrees', 'maxYawDegrees'))
            if yaw_min is None or yaw_max is None:
                return unknown(units, f'{path}: yaw interval not independently established')
            value = yaw_max - yaw_min
            if not 0 < value <= 360 or entry.get('airData') or wiki_number(text, units) == 0:
                return not_comparable(units, f'{path}: fixed, wrapped, or aircraft arc has no verified equivalent traverse interval', value)
        if stat in {'reloadtime', 'firingtime'}:
            if value == 0 and wiki_number(text, units) not in (0, None):
                return unknown(units, f'{path}: mount table explicitly has zero; native or component timing not established', value)
            if entry.get('airData') and re.search(r'bomber|bombardier', (mount.get('station') or '') + ' ' + (mount.get('stationName') or ''), re.I):
                return not_comparable(units, f'{path}: aircraft ordnance station; action timing not confirmed as payload cooldown', value)
        if stat == 'rangemax':
            return not_comparable(units, f'{path}: wiki maximum reach is not uniformly the mount table distance limit', value)
        if stat == 'firingtime' and wiki_number(text, units) == 0 and value != 0:
            return not_comparable(units, f'{path}: zero wiki firing time could mean no documented action, not a measured zero', value)
        return compare_number(text, value, units, path)

    def compare_build_tool(self, entry, text, peers):
        tool = BUILD_TOOLS.get(norm(simple_label(text)))
        mask = entry.get('validBuildToolsMask')
        if not tool or norm(peers.get('construction_type', '')) in {'deployed structure', 'world structure'}:
            return not_comparable('build tool', 'wiki gives a placement material/item or another operation (e.g. rebuild), not a comparable new-build tool', mask)
        bit = self.enums['EBuildTool'][tool]
        if type(mask) is not int or mask < 0:
            return unknown('build tool', 'ValidBuildTools: no resolved build mask', mask)
        return Result('exact' if mask & bit else 'classification drift',
                      {'mask': mask, 'tools': ', '.join(entry.get('validBuildTools', []))}, 'build tool',
                      f'ValidBuildTools: wiki names one tool; tests membership of EBuildTool::{tool}, not mask equality')

    def compare_item_flags(self, entry, text):
        flags = entry.get('itemFlags') or {}
        enums = self.enums['EItemFlags']
        members = {key.casefold(): bit for key, bit in enums.items()}
        labels = [part.strip().casefold() for part in text.split(',')]
        if any(label not in members for label in labels) or ('none' in labels and len(labels) != 1):
            return not_comparable('item flags', 'wiki is not a list of known EItemFlags members', flags)
        mask = flags.get('mask')
        if type(mask) is not int or flags.get('unknownMask') != 0:
            return unknown('item flags', 'ItemFlagsMask is missing or includes undecoded bits', flags)
        expected = 0
        for label in labels:
            expected |= members[label]
        return Result('exact' if mask == expected else 'classification drift',
                      ', '.join(flags.get('names') or ['None']), 'item flags', 'itemFlags.mask: complete EItemFlags set')

    def compare_ammo_stat(self, entry, field, text, peers):
        key, units, scale = AMMO_FIELDS[field]
        path = 'ammoData' if entry.get('ammoData') else 'ammoStats'
        ammo = entry.get('itemAmmo') or []
        if field == 'damage' and peers.get('damage_no_bug'):
            return not_comparable(units, 'wiki gives distinct operational damage; compare damage_no_bug to the raw base instead')
        if field.startswith('damage') and (peers.get('damage2') or peers.get('damage_type2')):
            return not_comparable(units, 'wiki has multiple damage channels; raw ammunition row does not distinguish them')
        if ammo or peers.get('ammo'):
            if len(ammo) != 1 or self.identifiers(peers.get('ammo', '')) != {ammo[0].casefold()}:
                return unknown(units, 'ammunition or damage source is not linked uniquely')
            if field == 'damage' and ('damage_multiplier' in peers or 'damage_multiplier2' in peers):
                return not_comparable(units, 'raw ammo Damage is not the weapon’s effective damage')
        if field == 'damage_type':
            label = simple_label(text)
            value = get(entry, f'{path}.damageType.displayName')
            game_enum = get(entry, f'{path}.damageType.type')
            if re.fullmatch(r'[A-Za-z][A-Za-z -]*', label) and isinstance(game_enum, str):
                if re.sub(r'[ -]', '', label).casefold() == game_enum.split('::')[-1].casefold():
                    return Result('exact', game_enum, units, f'{path}.damageType.type')
            if not re.fullmatch(r'[A-Za-z][A-Za-z -]*', label):
                return not_comparable(units, 'wiki damage type does not name a single verified class', value)
            return compare_label(text, value, units, f'{path}.damageType.displayName')
        if field.startswith('tankarmour') or field.startswith('bapplytankarmour'):
            raw = 'b' + key[0].upper() + key[1:] if units == 'boolean' else key
            stat = f'ammoPenetration.{key}'
            value = get(entry, stat)
            if value is None:
                stat = f'{path}.damageType.{raw}'
                value = get(entry, stat)
            if units == 'boolean':
                return compare_boolean(text, value, stat)
            if units == 'tank armour effect':
                return compare_label(text, value.split('::')[-1] if isinstance(value, str) else None, units, stat, enum=True)
            return compare_number(text, value, units, stat)
        stat = f'{path}.{key}'
        value = numeric(get(entry, stat))
        if scale != 1 and value and wiki_number(text, '') == value:
            return not_comparable(units, f'{stat}: unitless wiki number could be unscaled game centimeters', value)
        if field == 'damage' and value == 0 and wiki_number(text, units) not in (0, None):
            return not_comparable(units, f'{stat}: zero direct damage cannot represent a nonzero environmental/alternate effect', value)
        return compare_number(text, value * scale if value is not None else None, units, stat + (' / 100 (cm → m)' if scale != 1 else ''))

    def compare_fuel(self, entry, field, text, peers, template):
        fuel = entry.get('vehicleFuel', {})
        if template == 'structure infobox':
            tanks = entry.get('liquidStorage') or []
            if field in FUEL_FIELDS or len(tanks) != 1 or norm(peers.get('fueltype', '')) == 'gravel':
                return not_comparable('fuel', 'structure can list operating inputs, item capacity or cycling; no single equivalent liquid tank/rate established', tanks)
            path = 'liquidStorage[0]'
            code = tanks[0].get('codeName')
            capacity = tanks[0].get('capacityLiters')
            if field == 'fuelcap' and self.identifiers(peers.get('fueltype', '')) != {str(code).casefold()}:
                return unknown('L', 'structure tank capacity not linked to the named wiki fuel', capacity)
        elif template == 'vehicle infobox':
            path = 'vehicleFuel'
            code = fuel.get('codeName') or get(entry, 'fuelTank.FuelItemCodeName')
            capacity = get(entry, 'vehicleData.fuelCapacity')
            if capacity is None:
                capacity = get(entry, 'fuelTank.FuelCapacity')
        else:
            return not_comparable('fuel', 'no equivalent fuel system established for this template')
        if field == 'fueltype':
            return self.compare_identifier(text, code, f'{path}: linked fuel item')
        coal = code == 'Coal'
        if coal != (norm(peers.get('fueltype', '')) == 'coal'):
            return not_comparable('fuel', 'wiki and game do not establish the same liquid/Coal units')
        if field == 'fuelcap':
            if coal:
                return not_comparable('Coal items', 'raw locomotive FuelCapacity is a different scale from inventory capacity', capacity)
            basis = path + '.capacityLiters' if template == 'structure infobox' else 'vehicleData.fuelCapacity (dynamic row) or fuelTank.FuelCapacity when absent'
            return compare_number(text, capacity, 'L', basis)
        key = FUEL_FIELDS[field]
        basis = f'vehicleFuel.{key}'
        value = fuel.get(key)
        profile = entry.get('vehicleProfileType', '')
        if (key == 'waterPerMinute' and value is None and not peers.get('fuelrate') and
                (entry.get('shipData') or profile.endswith('Ship')) and not entry.get('airData')):
            value = fuel.get('perMinute')
            basis = 'vehicleFuel.perMinute: base rate for water-only vehicle profile'
        return compare_number(text, value, 'Coal/min' if coal else 'L/min', basis)

    def compare_identifier(self, text, code, path):
        names = self.identifiers(text)
        if len(names) != 1:
            return not_comparable('item code', f'{path}: wiki label does not resolve to one generated identifier', code)
        if not isinstance(code, str) or not code or code == 'None':
            return unknown('item code', f'{path}: no explicit linked game item')
        return Result('exact' if code.casefold() in names else 'classification drift', code, 'item code', path)

    def compare_stockpile(self, entry, field, text):
        label = norm(simple_label(text))
        if field == 'packable':
            if label not in {'yes', 'no', 'reservable'}:
                return not_comparable('boolean', 'wiki packing label is not a known packing/reserve claim')
            convertible = get(entry, 'cratePacking.convertible')
            if label != 'reservable' or type(convertible) is not bool or not convertible:
                return compare_boolean('no' if label == 'no' else 'yes', convertible, 'cratePacking.convertible: packability, not reserve status')
            return compare_boolean('yes', get(entry, 'cratePacking.reservableWhenPacked'), 'cratePacking.reservableWhenPacked: after packing')
        depots = get(entry, 'vehicleStockpile.publicDepots')
        depot = {'seaport': 'Seaport', 'aircraft': 'AircraftDepot'}.get(label)
        if label not in {'yes', 'no', 'public'} and depot is None:
            return not_comparable('public depots', 'wiki label does not identify a known public depot claim', depots)
        if not isinstance(depots, list):
            return unknown('public depots', 'vehicleStockpile.publicDepots: no resolved compatibility set', depots)
        supported = depot in depots if depot else bool(depots)
        basis = f'named depot {depot} supported' if depot else 'any compatible depot'
        return Result('exact' if supported == (label != 'no') else 'different', ', '.join(depots) or 'None',
                      'public depots', f'vehicleStockpile.publicDepots: {basis}; no private reserve claim')

    def compare_extended(self, entry, field, text, peers, template):
        kind = entry.get('itemType')
        if field in {'storable', 'packable'}:
            return self.compare_stockpile(entry, field, text)
        if field == 'faction':
            side = {'war': 'Wardens', 'warden': 'Wardens', 'wardens': 'Wardens',
                    'col': 'Colonials', 'colonial': 'Colonials', 'colonials': 'Colonials'}.get(norm(text))
            if not side:
                return not_comparable('faction', 'wiki broad availability/editorial category is not an explicit Blueprint faction')
            warden = entry.get('warden')
            return compare_label(side, ('Wardens' if warden else 'Colonials') if type(warden) is bool else None, 'faction', 'warden: explicitly exported FactionVariant')
        if field == 'itemflags':
            return self.compare_item_flags(entry, text)
        if field == 'built_with':
            return self.compare_build_tool(entry, text, peers)
        if field in {'repair', 'slots'}:
            path, units = {
                ('vehicle', 'repair'): ('vehicleData.repairCost', 'raw repair cost'),
                ('structure', 'repair'): ('structureData.repairCost', 'raw repair cost'),
                ('vehicle', 'slots'): ('vehicleData.itemHolderCapacity', 'slots'),
                ('structure', 'slots'): ('structureData.storedItemCapacity', 'slots'),
            }.get((kind, field), ('', ''))
            if not path:
                return not_comparable('', 'no verified inventory or repair property for this entity class')
            if kind == 'vehicle' and field == 'slots' and (entry.get('armaments') or peers.get('a1_armamentname') or get(entry, 'seatData.incomplete')):
                return not_comparable(units, 'total item-holder capacity may include dedicated ammo slots, not general cargo', get(entry, path))
            return compare_number(text, get(entry, path), units, path)
        if field == 'disable':
            value = numeric(get(entry, 'vehicleData.minorDamagePercent'))
            return compare_number(text, (1 - value) * 100 if value is not None and 0 <= value <= 1 else None, '%',
                                  '(1 - vehicleData.minorDamagePercent) × 100', allow_truncation=True)
        if field in {'crew', 'passengers'}:
            key = 'crewStations' if field == 'crew' else 'passengerSeats'
            seats = entry.get('seatData') or {}
            if not seats or seats.get('incomplete') or seats.get('unclassifiedSeats') != 0:
                return unknown('seats', 'no complete set of classified Blueprint seats', seats.get(key))
            if (any(entry.get(k) for k in ('shipData', 'airData')) or entry.get('vehicleProfileType') in {'LandingCraft', 'Amphibious'}
                    or norm(peers.get('mobility', '')) in {'ship', 'largeship', 'motorboat', 'largerail', 'smallrail', 'pushed'}):
                return not_comparable('seats', 'operational complement can include native/walk-on/non-seat or external roles; only conventional land seats compared', seats.get(key))
            return compare_number(text, seats.get(key), 'seats', f'seatData.{key}: classified Blueprint seats only')
        if field == 'shippable_size':
            wiki = {'small': 'Small', 'medium': 'Normal', 'large': 'Large', 'extra large': 'ExtraLarge'}.get(norm(text))
            if not wiki:
                return not_comparable('package size', 'wiki packaging eligibility is not a size enum', entry.get('shippableType'))
            return compare_label(wiki, entry.get('shippableType'), 'package size', 'shippableType', enum=True)
        if field == 'trigger_mines':
            flag = MINE_FLAGS.get(norm(text))
            if not flag:
                return not_comparable('mine flag', 'wiki lists one mine class; “No” does not establish three individual profile flags')
            path = f'vehicleProfile.{flag}'
            return compare_boolean('yes', get(entry, path), path + ': tests only the named mine class')
        if field in FUEL_FIELDS or field in {'fueltype', 'fuelcap'}:
            return self.compare_fuel(entry, field, text, peers, template)
        if field in {'volume', 'pallet_amount'}:
            if field == 'volume':
                path, units = 'volumeLiters', 'L'
                if norm(peers.get('unit', 'l')) != 'l':
                    return not_comparable(units, 'wiki volume is not expressed in liters', entry.get(path))
                fallback = numeric(get(entry, 'utilityData.fuelCapacity'))
            else:
                path, units, fallback = 'palletAmount', 'items/pallet', None
            source = get(entry, f'transportSources.{path}')
            value = entry.get(path)
            if isinstance(source, str) and source.startswith('War/Content/Blueprints/'):
                return compare_number(text, value, units, f'{path}: {source}')
            if fallback is not None:
                return compare_number(text, fallback, units, 'utilityData.fuelCapacity: individual liquid container')
            if value is not None:
                return not_comparable(units, f'{path}: {source or "legacy value without independent transport provenance"}', value)
            return unknown(units, f'{path}: no corresponding transport property resolved')
        if field in {'intel_type', 'intel_range', 'intelligence_icon'}:
            if field == 'intel_type':
                flags = self.enums['EMapIntelContainerFlag']
                name = norm(text).title()
                value = entry.get('mapIntelContainerFlags')
                if name not in flags or name == 'None':
                    return not_comparable('intel targets', 'wiki is not a known explicit target class', value)
                if type(value) is not int or value & ~flags['All']:
                    return unknown('intel targets', 'no complete mapIntelContainerFlags mask', value)
                return compare_label(name, next(k for k, v in flags.items() if v == value), 'intel targets', 'mapIntelContainerFlags')
            if field == 'intel_range':
                path = 'utilityData.detectionRadius' if kind == 'item' else 'detectionRadius'
                value = numeric(get(entry, path))
                return compare_number(text, value / 100 if value is not None else None, 'm', f'{path} / 100 (cm → m)')
            # The template uses broad art/icon groups; never compare group to subtype.
            wiki = simple_label(text)
            value = entry.get('mapIntelType')
            shared = {'defense', 'artillery'}
            if kind != 'structure' or norm(wiki) not in shared or (value and norm(value) not in shared):
                return not_comparable('map intelligence', 'wiki icon group is not an independently mapped MapIntelligenceType', value)
            return compare_label(wiki, value, 'map intelligence', 'mapIntelType: shared structure icon class')
        if field == 'capacity':
            if kind == 'structure' and re.match(r'^[\d,]+\s*$', text) and 'maintenance' in entry:
                return compare_number(text, get(entry, 'maintenance.stockpileCapacity'), 'Maintenance Supplies', 'dedicated maintenance.stockpileCapacity')
            return not_comparable('stockpile capacity', 'wiki stockpile limit is not inventory slots or a verified dedicated stockpile')
        if field == 'maintenance_amount':
            return compare_number(text, get(entry, 'maintenance.decaySupplyDrain'), 'supplies/hour', 'maintenance.decaySupplyDrain')
        if field in AMMO_FIELDS:
            return self.compare_ammo_stat(entry, field, text, peers)
        if field in {'ammo', 'ammo2', 'ammo3', 'ammo4'}:
            ammo = entry.get('itemAmmo', [])
            if len(ammo) == 1 and field == 'ammo' and not peers.get('ammo2'):
                return self.compare_identifier(text, ammo[0], 'itemAmmo: uniquely linked ammo')
            names = self.identifiers(text)
            if len(names) == 1 and ammo and names <= {code.casefold() for code in ammo}:
                return Result('exact', ', '.join(ammo), 'item code', 'itemAmmo: named ammo supported; no ordering or exhaustiveness claim')
            return unknown('item code', 'wiki ammo variant could not be linked; no comparison by list order', ammo)
        if field in CONE_FIELDS:
            key, units = CONE_FIELDS[field]
            candidates = {f'{group}.{key}': value for group in ('weaponData', 'mountData')
                          if (value := numeric(get(entry, f'{group}.{key}'))) is not None}
            if len(set(candidates.values())) > 1:
                return unknown(units, 'different handheld and mounted values; wiki scope not established', candidates)
            path, value = next(iter(candidates.items()), (f'weaponData/mountData.{key}', None))
            if field == 'stabilitycostpershot' and (get(entry, 'itemTiming.firingMode') == 'Burst' or 'burst' in norm(peers.get('firing_mode', ''))):
                return not_comparable(units, f'{path}: per-round vs per-burst cost not independently established', value)
            return compare_number(text, value, units, path)
        if field == 'fire_rate':
            value = numeric(get(entry, 'itemTiming.shotInterval'))
            if value is None or value <= 0 or get(entry, 'itemTiming.firingMode') != 'Automatic' or get(entry, 'itemTiming.totalShotsFired') not in (None, 1):
                return unknown('rounds/min', 'no verified repeating automatic shot interval; activity duration and burst cadence are not substitutes', value)
            return compare_number(text, 60 / value, 'rounds/min', '60 / itemTiming.shotInterval (raw automatic FiringRate)')
        if field == 'firing_mode':
            mode = get(entry, 'itemTiming.firingMode')
            if re.fullmatch(r'\d+-round burst', norm(text)) and mode == 'Burst':
                return compare_number(text.split('-', 1)[0], get(entry, 'itemTiming.totalShotsFired'), 'rounds', 'itemTiming.totalShotsFired (burst size)')
            if norm(text) == 'automatic' and mode in {'Automatic', 'Burst'}:
                return compare_label(text, mode, 'firing mode', 'itemTiming.firingMode (repeating or burst logic)')
            return not_comparable('firing mode', 'wiki mode mixes action, deployment and fire selection; alternate/implicit modes not inferred', mode)
        if field == 'firing_time':
            return compare_number(text, get(entry, 'mountData.firingDuration'), 's', 'mountData.firingDuration: explicit mounted firing cycle; not an animation surrogate')
        if field in {'range_max', 'range_effective'}:
            limit = numeric(get(entry, 'grenadeData.grenadeRangeLimit'))
            if field == 'range_max' and norm(peers.get('firing_mode', '')) == 'thrown' and limit and limit > 0:
                return compare_number(text, limit / 100, 'm', 'grenadeData.grenadeRangeLimit / 100: explicit hand-thrown range limit')
            return not_comparable('m', 'wiki measured reach/effective falloff is not universally the serialized aiming, reachability or toss limit')
        if field == 'fuze':
            timer = re.fullmatch(rf'({NUMBER})\s*(?:s|seconds?)\s+timer', text.strip(), re.I)
            if timer:
                return compare_number(timer[1], get(entry, 'grenadeData.grenadeFuseTimer'), 's', 'grenadeData.grenadeFuseTimer: simple timed fuze')
            return not_comparable('fuze', 'contact, delay-after-impact and proximity are not a simple timer')
        raise ValueError(f'no comparison handler for {field}')

    def compare(self, code, field, text, peers, template):
        if code not in self.metadata:
            return unknown('', 'exact-code match in pinned audit but code absent in selected game build')
        entry = self.metadata[code]
        if PLACEHOLDER.fullmatch(text.strip()):
            return not_comparable('', 'wiki value is an editorial placeholder')
        if field == 'codename':
            return Result('exact' if text.strip().casefold() == code.casefold() else 'classification drift',
                          code, 'game code', 'exact case-insensitive infobox codename anchor')
        if field in {'name', 'chassisname'}:
            path = 'displayName' if field == 'name' else 'chassisName'
            return compare_label(text, entry.get(path), 'name', path, drift='name drift')
        if template in {'item infobox', 'vehicle infobox', 'structure infobox'} and not template.startswith(entry.get('itemType', '') + ' '):
            return not_comparable('', 'wiki and generated entity classes differ; field semantics not independently established')
        if field in SEMANTIC_GAPS:
            return not_comparable('', SEMANTIC_GAPS[field])
        if field in ENUM_FIELDS:
            path = ENUM_FIELDS[field]
            return compare_label(text, entry.get(path), 'enum', path, enum=True)
        if field in NUMBER_FIELDS:
            path, units = NUMBER_FIELDS[field]
            value = get(entry, path)
            if units == '%' and numeric(value) is not None:
                value *= 100
            return compare_number(text, value, units, path)
        if field in TEXT_FIELDS:
            path = TEXT_FIELDS[field]
            value = get(entry, path)
            if not isinstance(value, str) or not value:
                return unknown('armour class', f'{path}: armour class not recorded')
            wiki = simple_label(text)
            if not re.fullmatch(r'[A-Za-z0-9_]+', wiki):
                return not_comparable('armour class', f'{path}: wiki value is not a single enum label', value)
            return compare_label(wiki, value, 'armour class', path, enum=True)
        if field in SPEED_FIELDS:
            # The wiki Cargo movement table (Template:MovementSpeed rev 128907)
            # labels the underlying infobox speed fields in m/s by load state.
            mode, path, proxy = SPEED_FIELDS[field]
            if (speed := numeric(get(entry, path))) is not None:
                return compare_number(text, speed, 'm/s', f'{path}: game-derived nominal {mode} speed; runtime load/surface/fuel may differ')
            values = {proxy: raw} if proxy and (raw := numeric(get(entry, proxy))) is not None else {}
            if field == 'airspeed' and values:
                values['MaxSpeedFromEngine / 100 (candidate m/s)'] = raw / 100
            return not_comparable('m/s (wiki); candidate raw or unset',
                                  f'{mode} speed: no comparable nominal speed generated; raw caps/physics are not operational speeds', values or None)
        if field == 'crate_amount':
            if template == 'vehicle infobox':
                value = entry.get('vehiclesPerCrateBonus')
                return not_comparable('vehicles/crate', 'vehiclesPerCrateBonus is a bonus, not independently established total crate size', value)
            return compare_number(text, entry.get('quantityPerCrate'), 'items/crate', 'quantityPerCrate')
        if field == 'tier_cost':
            return self.compare_cost(text, entry.get('tierCost'), 'tierCost (veterancy, not base build)')
        if field in {'build_material', 'build_amount'}:
            material = peers.get('build_material')
            labels = self.identifiers(material) if material else set()
            cost = self.game_cost(entry.get('buildCost'))
            if norm(peers.get('construction_type', '')) == 'deployed structure':
                return not_comparable('items by material', 'wiki names the deployment item; generated construction cost is a different operation', cost)
            if code in self.facilities:
                return not_comparable('items by material', 'base facility costs are not validated against the same player construction operation; mod costs are separate', cost)
            if len(labels) != 1 or not cost:
                return unknown('items by material', 'buildCost: no unambiguous wiki build material plus generated material list', cost)
            if len(cost) != 1:
                return not_comparable('items by material', 'buildCost includes several materials; wiki single-material field does not describe full cost', cost)
            if field == 'build_material':
                value = next(iter(cost))
                status = 'exact' if value in labels else 'different'
                return Result(status, self.codes.get(value, value), 'material', 'buildCost: single named construction material')
            quantity = cost.get(next(iter(labels)))
            if quantity is None:
                return not_comparable('items', 'buildCost: different build materials; quantities not compared', cost)
            return compare_number(text, quantity, 'items', 'buildCost: amount of named construction material')
        if field == 'magazine':
            candidates = [(p, get(entry, p)) for p in ('mountData.maxAmmo', 'weaponData.maxAmmo') if numeric(get(entry, p)) is not None]
            if len({v for _, v in candidates}) > 1:
                return unknown('rounds/charges', 'distinct handheld and deployed capacities; wiki context not confirmed', dict(candidates))
            path, value = candidates[0] if candidates else ('mountData.maxAmmo / weaponData.maxAmmo', None)
            return compare_number(text, value, 'rounds' if entry.get('itemAmmo') else 'rounds/charges', path)
        if field == 'reload':
            candidates = [(p, get(entry, p)) for p in ('mountData.reloadDuration', 'itemTiming.reloadDuration', 'itemTiming.reloadTime') if numeric(get(entry, p)) is not None]
            ammo = {a.casefold() for a in entry.get('itemAmmo', [])}
            wiki_ammo = self.identifiers(peers.get('ammo', ''))
            if not candidates:
                state = get(entry, 'itemTiming.reloadActivityDuration')
                if len(ammo) == 1 and wiki_ammo == ammo and numeric(state) is not None and state > 0:
                    return compare_number(text, state, 's', 'itemTiming.reloadActivityDuration: linked single-ammo Reloading activity, not a runtime test')
                return unknown('s', 'no explicit reload time or unambiguous single-ammo Reloading activity', state)
            if len({v for _, v in candidates}) > 1:
                return unknown('s', 'distinct reload timings; wiki context not confirmed', dict(candidates))
            path, value = candidates[0]
            if path.startswith('mountData'):
                if len(wiki_ammo) != 1 or not wiki_ammo <= ammo:
                    return unknown('s', 'deployed component reload is not linked to the wiki ammo/armament')
            return compare_number(text, value, 's', path)
        if match := MOUNT_FIELD.fullmatch(field):
            return self.compare_mount(entry, field, text, peers, match)
        return self.compare_extended(entry, field, text, peers, template)


def read_tsv(path):
    with path.open(encoding='utf-8', newline='') as stream:
        return list(csv.DictReader(stream, delimiter='\t'))


def pinned_inputs(fields_path, matches_path):
    matches = {}
    for row in read_tsv(matches_path):
        code = row['codeName']
        if code in matches:
            raise ValueError(f'duplicate match row: {code}')
        matches[code] = row
    pinned = {code: row for code, row in matches.items() if row['match'] in VERIFIED}
    boxes = defaultdict(dict)
    for row in read_tsv(fields_path):
        code, field = row['codeName'], row['wiki_field']
        match = pinned.get(code)
        if not match or not match['revision'].isdigit() or row['revision'] != match['revision']:
            raise ValueError(f'field row is not anchored to a verified match and revision: {code} {field}')
        title = unquote(match['wiki_url'].split('/wiki/', 1)[-1]).replace('_', ' ')
        if title != row['wiki_title'].replace('_', ' '):
            raise ValueError(f'title differs from pinned match: {code} {field}')
        if field in boxes[code]:
            raise ValueError(f'duplicate field row inside verified infobox: {code} {field}')
        boxes[code][field] = row
    for code in pinned:
        wiki_code = boxes[code].get('codename', {}).get('wiki_value', '')
        if wiki_code.strip().casefold() != code.casefold():
            raise ValueError(f'verified match has no corresponding exact infobox codename: {code}')
    return matches, pinned, boxes


def selected(field):
    return any(field in group for group in (NUMBER_FIELDS, TEXT_FIELDS, SPEED_FIELDS, OTHER_FIELDS,
                                             ENUM_FIELDS, CONE_FIELDS, AMMO_FIELDS, FUEL_FIELDS, SEMANTIC_GAPS)) or bool(MOUNT_FIELD.fullmatch(field))


def upgrades(text):
    """Return name/cost pairs for vertical-cell Upgrades tables with known headers."""
    contents = re.split(r'^={2,}\s*Upgrades\s*={2,}\s*$', text, maxsplit=1, flags=re.M | re.I)
    if len(contents) != 2:
        return None
    section = re.split(r'^={2,}[^=\n].*?={2,}\s*$', contents[1], maxsplit=1, flags=re.M)[0]
    table = re.search(r'^\{\|[^\n]*\n(.*?)^\|}', section, re.M | re.S)
    if not table:
        return None
    heading, *rows = re.split(r'^\|-.*\n', table[1], flags=re.M)
    headers = [s.strip().casefold() for s in re.findall(r'^!([^\n]+)', heading, re.M)]
    if 'name' not in headers or 'cost' not in headers:
        return None
    result = []
    for row in rows:
        if not row.strip():  # A final |- before |} is legal wikitext.
            continue
        cells = re.split(r'^\|(?![|+{}-])', row, flags=re.M)[1:]
        if len(cells) < len(headers):
            raise ValueError('unsupported facility upgrades table row layout')
        name = re.sub(r'<!--.*?-->', '', cells[headers.index('name')], flags=re.S).strip()
        cost = re.sub(r'<!--.*?-->', '', cells[headers.index('cost')], flags=re.S).strip()
        if name and cost:
            result.append((name, cost))
    return result


def facility_rows(comparison, boxes, pages_dir):
    if pages_dir is None:
        return [], 'Disabled (pass `--pages-dir` for the cached pinned Upgrades pages).'
    if not pages_dir.is_dir():
        raise ValueError(f'pages directory does not exist: {pages_dir}')
    pages = {}
    for path in sorted(pages_dir.glob('*.json')):
        page = read_json(path)
        if isinstance(page, dict) and all(key in page for key in ('title', 'revid', 'text')):
            pages[page['title'], str(page['revid'])] = page['text']
    out, tally = [], Counter()
    for code, facility in sorted(comparison.facilities.items()):
        mods = facility.get('modifications', {})
        if not mods or code not in boxes:
            continue
        tally['eligible'] += 1
        anchor = boxes[code]['codename']
        page = pages.get((anchor['wiki_title'], anchor['revision']))
        if page is None:
            tally['uncached'] += 1
            continue
        try:
            rows = upgrades(page)
        except ValueError:
            tally['unsupported'] += 1
            continue
        if not rows:
            tally['no parseable Upgrades cost rows'] += 1
            continue
        tally['parsed'] += 1
        for name, text in rows:
            matches = [k for k, mod in mods.items() if norm(simple_label(name)) == norm(mod.get('displayName') or '')]
            costs = mods[matches[0]].get('buildCostsByTier') if len(matches) == 1 else None
            if not costs:
                reason = 'upgrade name does not resolve to a unique game modification' if len(matches) != 1 else 'no game-backed modification build cost at any fort tier'
                result = unknown('items by material', reason)
            elif len(costs) != 1 and any(cost != next(iter(costs.values())) for cost in costs.values()):
                result = not_comparable('items by material', 'wiki cost row does not specify which differing game fort tier applies', costs)
            else:
                result = comparison.compare_cost(text, next(iter(costs.values())), f'recipes.facilities.{code}.modifications.{matches[0]}.buildCostsByTier ({", ".join(sorted(costs))})')
            out.append(outcome(anchor, 'facility Upgrades table', f'mod_build_cost:{name}', text, result, boxes[code]))
    detail = ', '.join(f'{n} {reason}' for reason, n in sorted(tally.items()) if reason not in ('eligible', 'parsed'))
    return out, f'{tally["parsed"]}/{tally["eligible"]} exact-match facility pages with generated modifications supplied parseable revision-pinned Upgrades costs' + (f' ({detail}).' if detail else '.')


COLUMNS = ('codeName', 'wiki_title', 'revision', 'wiki_template', 'field', 'wiki_value', 'game_value', 'units',
           'status', 'reason', 'wiki_version_tag')


def outcome(anchor, kind, field, text, result, box):
    return dict(zip(COLUMNS, (anchor['codeName'], anchor['wiki_title'], anchor['revision'], kind, field, text,
                              fmt(result.game), result.units, result.status, result.reason,
                              box.get('version', {}).get('wiki_value', ''))))


def save_tsv(path, rows):
    with path.open('w', encoding='utf-8', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=COLUMNS, delimiter='\t', lineterminator='\n')
        writer.writeheader()
        writer.writerows(rows)


def family(row):
    field = row['field']
    if field.startswith('mod_build_cost:'):
        return 'facility modification build cost'
    if match := MOUNT_FIELD.fullmatch(field):
        return 'linked mount ' + MOUNT_FIELDS[match[2]][2]
    return field


def scope_of(field):
    if re.match(r'prd\d', field, re.I):
        return 'PRD slots (separate audit)'
    if re.match(r'(?:\w*image(?:override)?\d*|aliases|version|variants)$', field):
        return 'presentation / editorial metadata'
    return 'unselected (no verified comparison rule)'


def summarize(args, rows, matches, pinned, boxes, metadata, mod_note):
    count = Counter(row['status'] for row in rows)
    groups = defaultdict(Counter)
    for row in rows:
        groups[family(row)][row['status']] += 1
    tested = {row['codeName'] for row in rows if row['status'] in COMPARED and row['field'] not in {'codename', 'entity_class'}}
    class_rows = [row for row in rows if row['field'] == 'entity_class']
    infobox_rows = [row for row in rows if row['wiki_template'] != 'facility Upgrades table' and row['field'] != 'entity_class']
    infobox_total = sum(map(len, boxes.values()))
    unchecked = Counter(scope_of(field) for box in boxes.values() for field in box if not selected(field))
    stored = {(code, field) for code, box in boxes.items() for field, r in box.items() if r.get('presence_status') == 'stored'}
    covered_stored = sum((r['codeName'], r['field']) in stored and r['status'] in COMPARED for r in infobox_rows)
    infobox_compared = sum(r['status'] in COMPARED for r in infobox_rows)
    distinct_compared = len({(r['wiki_template'], family(r)) for r in infobox_rows if r['status'] in COMPARED})
    articles = len({r['wiki_url'] for r in pinned.values()})
    in_build = len(metadata.keys() & pinned.keys())
    exact = count['exact']
    rounded = count['precision-compatible']
    different = count['different']
    summary = [
        f'# Pinned wiki comparison — {args.phase}', '',
        'This is a post-generation value check, not the earlier field-presence/raw-evidence audit. Wiki data is used only as a comparison, never as a generator input.', '',
        f'- Wiki identity: **{len(pinned)}/{len(matches)}** audit-census codes verified by code (`code` or `code+title`), across **{articles}** articles. Title-only, related and tier-context matches are excluded.',
        f'- Generated metadata: **{len(metadata)}** entries; **{in_build}/{len(pinned)}** verified codes present in this build. At least one equivalent value was compared for **{len(tested)}/{len(pinned)}** verified codes.',
        f'- Selected infobox occurrences: **{len(infobox_rows):,}/{infobox_total:,}**; **{infobox_compared:,}** comparable ({infobox_compared - sum(r["field"] == "codename" and r["status"] in COMPARED for r in infobox_rows):,} excluding codename anchors), across **{distinct_compared}** template/field families.',
        f'- Unselected occurrences: ' + '; '.join(f'**{n:,}** {label}' for label, n in sorted(unchecked.items())) + '. These are not missing or discrepant.',
        f'- Earlier presence ledger (`stored`, not a verified comparability denominator): **{covered_stored:,}/{len(stored):,}** occurrences now have an equivalent comparison. Additional comparisons use fields not marked `stored` by that earlier audit.',
        f'- Entity class supplement: **{len(class_rows)}** code-anchored infobox/entity-type conflicts (not counted as infobox properties).',
        f'- Facility supplement: {mod_note} This adds **{len(rows)-len(infobox_rows)-len(class_rows)}** upgrade cost rows; no broader production recipe parity is claimed.',
        f'- Total comparable: **{sum(count[s] for s in COMPARED):,}/{len(rows):,}** selected rows including supplements. **{exact:,}** exact, **{rounded:,}** precision-compatible, **{different:,}** value differences, **{count["name drift"]:,}** name drift, **{count["classification drift"]:,}** classification drift; **{count["unconfirmed"]:,}** unconfirmed, **{count["not comparable"]:,}** not comparable.',
        '', '## By field', '',
        '| Field | Selected | Compared | Exact | Precision-compatible | Value differences | Name drift | Classification drift | Unconfirmed | Not comparable |',
        '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    ]
    for name, counts in sorted(groups.items()):
        cells = ' | '.join(str(counts[s]) for s in (*COMPARED, 'unconfirmed', 'not comparable'))
        summary.append(f'| `{name}` | {sum(counts.values())} | {sum(counts[s] for s in COMPARED)} | {cells} |')
    differences = [r for r in rows if r['status'] == 'different']
    if differences:
        summary.extend(['', '## Examples to review', ''])
        examples = [r for r in differences if r['field'] == 'husk_hp'][:3]
        for group in ('husk_decay_duration', 'disable_chance_tracks', 'speed', 'linked mount reload', 'armour_hp', 'crate_amount'):
            if sample := next((r for r in differences if family(r) == group), None):
                examples.append(sample)
        for r in examples:
            link = f'https://foxhole.wiki.gg/wiki/Special:PermanentLink/{r["revision"]}'
            summary.append(f'- [`{r["codeName"]}`]({link}) `{r["field"]}`: wiki `{r["wiki_value"]}`, generated `{r["game_value"]}` ({r["units"]}).')
    summary.extend([
        '', '## Interpretation', '',
        '- **Different** means comparable values differ; **name drift** and **classification drift** are separate (including code-anchored class conflicts, editorial names, raw enum/flag differences). The wiki revision date is not a game version; even a `devbranch` tag may refer to another build. No automatic wiki or site edits.',
        '- **Precision-compatible** means a continuous value agrees at the wiki’s printed precision (at least one decimal except decay/RPM). Decimal decay, speed and vehicle disable thresholds may also differ by less than one last-place digit due to truncation/ceiling. HP, items, and rounds are compared exactly.',
        '- **Unconfirmed** covers absent or ambiguous links, omitted/inherited values and missing data. Zero is compared when explicitly present and comparable; omitted equipped weights or subsystem values are not assumed zero.',
        '- **Not comparable** covers unit/operational uncertainty, scope or wiki syntax. Only generated nominal `vehicleSpeed` values are compared with the wiki’s m/s fields ([MovementSpeed template revision 128907](https://foxhole.wiki.gg/wiki/Special:PermanentLink/128907)). This compares nominal data, not live runs under particular load, surface, or fuel.',
        '- Armament slots are linked by resolvable ammunition and, where needed, exact weapon labels. No wiki slot is matched by game array index; competing slots, unlinked ammo, and modular/payload candidates are not forced.',
        '- `built_with` is one tool **or** a placement item/material ([Structure Infobox rev 137161](https://foxhole.wiki.gg/wiki/Special:PermanentLink/137161), [Construction rev 135767](https://foxhole.wiki.gg/wiki/Special:PermanentLink/135767)). Named tools test membership of their `EBuildTool` bit in `ValidBuildTools`; extra game tools are not discrepancies. Materials, deployment and world-structure rebuilding are excluded.',
        '- `trigger_mines` tests only the documented named profile flag; “No” is not a verified complete flag set. `intel_type` compares a target mask, not an icon group. See [vehicle template documentation rev 129705](https://foxhole.wiki.gg/wiki/Special:PermanentLink/129705) (also defines the inverse `MinorDamagePercent` disable threshold).',
        '- Item cadence uses a verified automatic `FiringRate` interval only ([Item Infobox rev 136723](https://foxhole.wiki.gg/wiki/Special:PermanentLink/136723) uses rounds/min); reload may use a uniquely linked Reloading activity. Operational and datamined damage are not mixed when the wiki provides both. Liquid volume and pallet limits use raw transport provenance (or liquid component capacity); legacy values without independent game provenance are not checked.',
        '- Vehicle fuel uses dynamic tank capacity and generated fuel consumption, including explicit boost/water rates and water-only basis; raw Coal capacity and unmatched structure operating inputs are not treated as liquid equivalents.',
        '- `storable` checks public-depot compatibility only (or named depot membership), not private reserves. `packable` Yes/No checks convertibility; Reservable checks the separate post-packing reserve flag.',
        '- Facility modification costs use only generated `buildCostsByTier` and exact-name joins to revision-matched page tables, not existing wiki-sourced overrides, recipe inputs, or base facility build costs.',
        '', '## Files', '',
        '- [discrepancies.tsv](discrepancies.tsv): comparable value differences only.',
        '- [name-drift.tsv](name-drift.tsv) and [classification-drift.tsv](classification-drift.tsv): comparable name and classification changes, separate from value differences.',
        '- [unconfirmed.tsv](unconfirmed.tsv) and [not-comparable.tsv](not-comparable.tsv): review candidates, not discrepancies.',
        '- [precision-compatible.tsv](precision-compatible.tsv): numeric display-rounding cases.',
        '- [values.tsv](values.tsv): all selected occurrences with wiki title/revision, raw wiki text, comparable value or candidate, units and provenance/caveat.',
        '', '## Input fingerprints (SHA-256)', '',
    ])
    for key in ('fields', 'matches', 'metadata', 'recipes'):
        path = getattr(args, key)
        summary.append(f'- {key}: `{path}` — `{sha256(path.read_bytes()).hexdigest()}`')
    summary.append(f'- enum definitions: `{GAME_ENUMS.relative_to(ROOT)}` — `{sha256(GAME_ENUMS.read_bytes()).hexdigest()}`')
    if args.pages_dir:
        summary.append(f'- page cache: `{args.pages_dir}` (cost rows identified by title + revision in the TSVs).')
    return '\n'.join(summary) + '\n'


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--fields', type=Path, default=AUDIT / 'fields.tsv')
    parser.add_argument('--matches', type=Path, default=AUDIT / 'matches.tsv')
    parser.add_argument('--metadata', type=Path, default=ROOT / 'parser/data/metadata.json')
    parser.add_argument('--recipes', type=Path, default=ROOT / 'parser/data/recipes.json')
    parser.add_argument('--output', '--out', type=Path, default=AUDIT / 'after')
    parser.add_argument('--pages-dir', type=Path, help='optional revision-pinned MediaWiki JSON cache for facility Upgrades tables')
    parser.add_argument('--phase', default='post-build', help='label for game version/build under comparison')
    args = parser.parse_args(argv)
    try:
        matches, pinned, boxes = pinned_inputs(args.fields, args.matches)
        metadata, recipes = read_json(args.metadata), read_json(args.recipes)
        comparison = Comparison(metadata, recipes)
        rows = []
        for code, box in boxes.items():
            peers = {field: row['wiki_value'] for field, row in box.items()}
            anchor = box['codename']
            kind = anchor['wiki_template'].removesuffix(' infobox')
            actual = metadata.get(code, {}).get('itemType')
            if actual and kind in {'item', 'structure', 'vehicle'} and kind != actual:
                result = Result('classification drift', actual, 'entity class', 'infobox template family vs metadata itemType; remaining class-dependent fields skipped')
                rows.append(outcome(anchor, anchor['wiki_template'], 'entity_class', kind, result, box))
            for field, anchor in box.items():
                if selected(field):
                    text, template = anchor['wiki_value'], anchor['wiki_template']
                    rows.append(outcome(anchor, template, field, text, comparison.compare(code, field, text, peers, template), box))
        mods, note = facility_rows(comparison, boxes, args.pages_dir)
        rows.extend(mods)
        rows.sort(key=lambda r: (r['codeName'].casefold(), r['wiki_template'], r['field']))
        summary = summarize(args, rows, matches, pinned, boxes, metadata, note)
        args.output.mkdir(parents=True, exist_ok=True)
        save_tsv(args.output / 'values.tsv', rows)
        for filename, status in (('discrepancies', 'different'), ('unconfirmed', 'unconfirmed'),
                                 ('not-comparable', 'not comparable'), ('precision-compatible', 'precision-compatible'),
                                 ('name-drift', 'name drift'), ('classification-drift', 'classification drift')):
            save_tsv(args.output / f'{filename}.tsv', [r for r in rows if r['status'] == status])
        (args.output / 'summary.md').write_text(summary, encoding='utf-8')
    except (ValueError, OSError) as error:
        parser.error(str(error))
    print(args.output / 'summary.md')


if __name__ == '__main__':
    main()
