#!/usr/bin/env python3
"""Audit pinned wiki PRD rows against generated recipes; never emit application data."""
import argparse
import csv
import json
import re
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
AUDIT = ROOT / 'tmp/u68-wiki-audit'
PRD = re.compile(r'prd(\d+)_(\w+)', re.I)
QUEUE_LABELS = {'Heavy Ammunition': 'HeavyAmmo', 'Heavy Arms': 'HeavyArms',
                'Small Arms': 'SmallArms', 'Utility': 'Utility', 'Supplies': 'Supplies',
                'Medical': 'Medical', 'Uniforms': 'Uniforms', 'Resources': 'Resources'}


def load(path):
    with path.open(encoding='utf-8') as f:
        return json.load(f, parse_float=Decimal)


def norm(name):
    return ' '.join(name.translate(str.maketrans('“”‘’', '""\'\'')).split()).casefold()


def number(value):
    if not re.fullmatch(r'\d+(?:\.\d+)?', str(value)):
        raise ValueError(f'unsupported quantity {value!r}')
    return Decimal(value)


class Codes:
    def __init__(self, metadata, boxes):
        self.codes = defaultdict(set)
        self.names = defaultdict(set)
        for code, entry in metadata.items():
            self.codes[code.casefold()].add(code)
            if name := entry.get('displayName'):
                self.names[norm(name)].add(code)
        for box in boxes:
            code = self.canon(box['fields'].get('codename', ''))
            if code and (name := box['fields'].get('name')):
                self.names[norm(name)].add(code)

    def canon(self, code):
        found = self.codes.get(code.casefold(), set())
        return next(iter(found)) if len(found) == 1 else None

    def resolve(self, name):
        found = self.names.get(norm(name), set()) | self.codes.get(name.casefold(), set())
        if len(found) != 1:
            raise ValueError(f'{"ambiguous" if found else "unknown"} item name {name!r}')
        return next(iter(found))


def pinned_groups(audit):
    boxes = load(audit / 'infoboxes.json')
    by_revision = defaultdict(list)
    for box in boxes:
        by_revision[(box['title'], str(box['revid']), box['kind'])].append(box)
    groups, extras = defaultdict(dict), {}
    with (audit / 'fields.tsv').open(encoding='utf-8', newline='') as f:
        for row in csv.DictReader(f, delimiter='\t'):
            key = tuple(row[k] for k in ('codeName', 'wiki_title', 'revision', 'wiki_template'))
            field, value = row['wiki_field'].lower(), row['wiki_value']
            if match := PRD.fullmatch(field):
                recipe = groups[key + (int(match[1]),)]
                if match[2] in recipe:
                    raise ValueError(f'duplicate field {key} {field}')
                recipe[match[2]] = value
            elif field == 'crate_amount':
                extras[key] = value
    checked = set()
    for key, params in sorted(groups.items()):
        code, title, revision, kind, rank = key
        prefix = f'prd{rank}_'
        matches = [box for box in by_revision[title, revision, kind]
                   if box['fields'].get('codename', '').casefold() == code.casefold()
                   and {k.removeprefix(prefix): v.replace('\n', ' ')
                        for k, v in box['fields'].items() if k.startswith(prefix)} == params
                   and box['fields'].get('crate_amount') == extras.get(key[:4])]
        if len(matches) != 1:
            raise ValueError(f'no unique pinned infobox for {key}')
        pid = matches[0]['id']
        if pid not in checked:
            page = load(audit / 'pages' / f'{pid}.json')
            if (page['title'], str(page['revid'])) != (title, revision):
                raise ValueError(f'cached page revision does not match {key}')
            checked.add(pid)
    return boxes, [(key, params, extras.get(key[:4]))
                   for key, params in sorted(groups.items())]


def typed(lines, codes):
    result = Counter()
    for unit, code, qty in lines:
        if code and code != 'None' and qty:
            result[unit, codes.canon(code) or code] += number(qty)
    return result


def flat(lines):
    result = Counter()
    for (_, code), qty in lines.items():
        result[code] += qty
    return result


def generated(recipe, side, codes):
    return typed((('item', line['codeName'], line['quantity']) for line in recipe[side]), codes)


def raw_queues(blueprints, name):
    queues = defaultdict(set)
    for part in load(blueprints / 'Structures' / f'BP{name}.json'):
        for category in (part.get('Properties') or {}).get('ProductionCategories', []):
            for row in category['CategoryItems']:
                queues[row['CodeName']].add(category['Type'].split('::')[-1])
    return queues


def raw_table(blueprints, name):
    records = [row['Rows'] for row in load(blueprints / 'Data' / f'BP{name}DynamicData.json') if 'Rows' in row]
    if len(records) != 1:
        raise ValueError(f'expected one {name} dynamic data table')
    return {k.casefold(): v for k, v in records[0].items()}


def raw_conversion(row, codes):
    return tuple(typed(((unit.lower(), entry['CodeName'], entry['Quantity'])
                        for unit in ('Item', 'Crate', 'Liquid')
                        for entry in row.get(unit + side, [])), codes)
                 for side in ('Input', 'Output'))


def raw_assembly(row, vehicles, structures, codes, frame=False):
    code = row['CodeName']
    dynamic = vehicles.get(code.casefold(), structures.get(code.casefold(), {}))
    alternatives = []
    for field in ('AltResourceAmounts', 'ResourceAmounts'):
        bundle = dynamic.get(field, {})
        alternatives.append([('item', r.get('CodeName'), r.get('Quantity'))
                             for r in [bundle.get('Resource', {}), *bundle.get('OtherResources', [])]
                             if (r.get('Quantity') or 0) > 0])
    parts = alternatives[0] or alternatives[1]
    parts.append(('vehicle', row.get('RequiredCodeName'), 1))
    crate = row.get('CrateCodeName')
    if not (frame and crate == 'AircraftCrate'):
        parts.append(('crate', crate, 1))
    output = codes.canon(code) or code
    return typed(parts, codes), typed([('item', output + ('Frame' if frame else ''), 1)], codes)


def facility_scopes(blueprints, recipes, codes):
    """Prove typed I/O against the raw counterpart, not against wiki amounts."""
    result = defaultdict(list)
    vehicles, structures = (raw_table(blueprints, name) for name in ('Vehicle', 'Structure'))
    for key, facility in recipes.items():
        if facility.get('pseudo'):
            continue
        paths = [blueprints / 'Structures' / folder / f'BP{key}.json'
                 for folder in ('Facilities', 'Forts', '')]
        root = next((p for p in paths if p.is_file()), None)
        if root is None:
            continue
        raw = next((p.get('Properties', {}) for p in load(root)
                    if p.get('Name', '').startswith('Default__') and p.get('Properties', {}).get('CodeName') == key), {})
        mods = {mod['Key'].split('::')[-1]: mod['Value'] for mod in raw.get('Modifications', [])}
        scopes = [('', '', facility['baseRecipes'], raw)] + [
            (modkey, mod.get('displayName') or '', mod['recipes'], mods.get(modkey, {}))
            for modkey, mod in facility.get('modifications', {}).items()]
        for modkey, name, rows, raw_scope in scopes:
            result[facility['displayName'], name].append((key, modkey, rows, raw_scope, vehicles, structures))
    return result


def wiki_io(params, code, source, codes, crate_amount):
    def line(name, amount, unit):
        unit = {'': 'item', 'L': 'liquid'}.get(unit)
        if not unit:
            raise ValueError('unsupported wiki unit')
        return unit, codes.resolve(name), number(amount)

    ins = []
    for idx in range(1, 7):
        prefix = f'inputitem{idx}'
        if any(prefix + suffix in params for suffix in ('', 'amount', 'unit')):
            if prefix not in params or prefix + 'amount' not in params:
                raise ValueError(f'incomplete wiki input slot {idx}')
            ins.append(line(params[prefix], params[prefix + 'amount'], params.get(prefix + 'unit', '')))
    for channel in ('crate', 'vehicle'):
        if name := params.get('input' + channel):
            ins.append((channel, codes.resolve(name), 1))
    # Cargo template defaults to one output, meaning one crate at these two sources.
    outs, error = [], ''
    try:
        qty = number(params.get('outputamount', '1'))
        unit = {'': 'item', 'L': 'liquid'}.get(params.get('outputunit', ''))
        if not unit or 'outputamounthigh' in params:
            raise ValueError('ranged or unsupported-unit wiki output')
        if source == 'Factory':
            if crate_amount is None:
                raise ValueError('no pinned wiki crate_amount; units per crate cannot be checked')
            qty *= number(crate_amount)
        elif source == 'Infantry Kit Factory':
            unit = 'crate'
        outs.append((unit, code, qty))
        for role in ('secondaryoutput', 'tertiaryoutput'):
            if any(role + suffix in params for suffix in ('', 'amount', 'unit')):
                if role not in params or role + 'amount' not in params:
                    raise ValueError(f'incomplete {role}')
                outs.append(line(params[role], params[role + 'amount'], params.get(role + 'unit', '')))
    except ValueError as e:
        error = str(e)
    return typed(ins, codes), None if error else typed(outs, codes), error


def describe(items):
    return ', '.join(f'{code} [{unit}] ×{quantity:f}' for (unit, code), quantity in sorted(items.items())) or '∅'


def select_candidate(candidates, wiki_in, wiki_out):
    if len(candidates) == 1:
        return candidates[0]
    # Only code/channel sets, never amounts or times, may disambiguate.
    signatures = [c for c in candidates if set(c[2]) == set(wiki_in)
                  and (wiki_out is None or set(c[3]) == set(wiki_out))]
    return signatures[0] if len(signatures) == 1 else None


def compare(groups, codes, metadata, recipes, blueprints):
    scopes = facility_scopes(blueprints, recipes['facilities'], codes)
    crate_rows = recipes['factory']['crateRecipes']
    factory, mpf = (raw_queues(blueprints, label) for label in ('Factory', 'MassProduction'))
    raw_items = raw_table(blueprints, 'Item')
    results = []
    for (code, title, revision, template, rank), params, crate_amount in groups:
        source = params.get('source', '')
        category = params.get('productioncategory', '')
        row = dict(codeName=code, wiki_title=title, revision=revision, wiki_template=template,
                   recipe=f'PRD{rank}', source=source, category=category, group='other',
                   status='unresolved', reason='', generated_key='', wiki_input='', generated_input='',
                   input_status='', wiki_output='', generated_output='', output_status='',
                   queue_status='', mpf_status='', duration_status='', evidence='', prd_compared=0,
                   prd_fields=len(params), wiki_fields=json.dumps(params, ensure_ascii=False))
        results.append(row)
        if code not in metadata:
            row['reason'] = 'output code absent from generated metadata'
            continue
        if template not in ('item infobox', 'vehicle infobox', 'structure infobox'):
            row['reason'] = 'unsupported infobox recipe semantics'
            continue
        frame = source == 'Large Assembly Station' and category == 'Aircraft Assembly'
        output = code + 'Frame' if frame else code
        possibilities = []
        if not source:
            row['reason'] = 'no wiki production source (Cargo does not emit this row)'
            continue
        if params.get('productiontype', '').casefold() not in ('', 'timer'):
            row['reason'] = 'explicit non-timer recipe type'
            continue
        queue_status = mpf_status = ''
        if source == 'Factory':
            row['group'] = 'factory'
            raw = raw_items.get(code.casefold(), {})
            recipe = crate_rows.get(code)
            categories = metadata[code].get('productionCategories') or {}
            queue = factory[code]
            if not recipe or len(queue) != 1 or categories.get('factoryQueueType', '').split('::')[-1] not in queue:
                row['reason'] = 'no corroborated Factory queue and generated crate recipe'
                row['evidence'] = (f'raw Factory queue: {", ".join(sorted(queue)) or "none"}; '
                                   f'generated crate recipe: {"present" if recipe else "absent"}')
                continue
            raw_in = typed((('item', x['ItemCodeName'], x['Quantity']) for x in raw.get('CostPerCrate', [])), codes)
            raw_out = typed([('item', code, raw.get('QuantityPerCrate'))], codes)
            if (generated(recipe, 'inputs', codes), generated(recipe, 'outputs', codes)) != (raw_in, raw_out):
                row['reason'] = 'generated crate I/O not corroborated by current export'
                continue
            possibilities = [(f'factory.crateRecipes.{code}', recipe, raw_in, raw_out)]
            if category in QUEUE_LABELS:
                queue_status = 'match' if QUEUE_LABELS[category] in queue else 'different'
            if params.get('ismpfable') in ('0', '1'):
                g_mpf = categories.get('massProductionQueueType', '').split('::')[-1]
                agrees = mpf[code] == ({g_mpf} if g_mpf else set())
                mpf_status = ('match' if bool(g_mpf) == (params['ismpfable'] == '1') else 'different') if agrees else 'unverified'
        else:
            matches = scopes.get((source, category), [])
            if not matches:
                row['reason'] = ('no exact generated modification for wiki category' if any(s == source for s, _ in scopes)
                                 else 'no exact generated facility (build/queue/resource source or tier label)')
                continue
            if len(matches) != 1:
                row['reason'] = 'ambiguous generated facility scope'
                continue
            key, modkey, candidates, raw, vehicles, structures = matches[0]
            assembly = bool(raw.get('AssemblyItems'))
            row['group'] = 'assembly' if assembly else 'conversion'
            if frame and metadata.get(output, {}).get('frameOf') != code:
                row['reason'] = 'missing generated aircraft frame identity'
                continue
            raw_pairs = ([raw_assembly(r, vehicles, structures, codes, frame) for r in raw['AssemblyItems']]
                         if assembly else [raw_conversion(r, codes) for r in raw.get('ConversionEntries', [])])
            raw_pairs = [(i, o) for i, o in raw_pairs if output in flat(o)]
            for idx, recipe in enumerate(candidates):
                g_in, g_out = (flat(generated(recipe, side, codes)) for side in ('inputs', 'outputs'))
                if output not in g_out:
                    continue
                evidence = [(i, o) for i, o in raw_pairs if (flat(i), flat(o)) == (g_in, g_out)]
                if len(evidence) != 1:
                    possibilities = []
                    break
                path = f'facilities.{key}.' + (f'modifications.{modkey}.recipes' if modkey else 'baseRecipes')
                possibilities.append((f'{path}[{idx}]', recipe, *evidence[0]))
            if not possibilities or len(possibilities) != len(raw_pairs):
                row['reason'] = 'no generated output in scope with unique raw typed I/O'
                continue
        try:
            wiki_in, wiki_out, error = wiki_io(params, output, source, codes, crate_amount)
        except ValueError as e:
            row['reason'] = str(e)
            continue
        candidate = select_candidate(possibilities, wiki_in, wiki_out)
        if candidate is None:
            row['reason'] = 'multiple same-output recipes; no unique code/channel signature'
            continue
        row['generated_key'], recipe, gen_in, gen_out = candidate
        row['status'] = 'partial' if error else 'compared'
        row['reason'] = error
        row['queue_status'], row['mpf_status'] = queue_status, mpf_status
        if queue_status == 'different':
            row['evidence'] = f'wiki category {category} vs generated/raw Factory queue {next(iter(queue))}'
        row['wiki_input'], row['generated_input'] = describe(wiki_in), describe(gen_in)
        row['input_status'] = 'match' if wiki_in == gen_in else 'different'
        row['generated_output'] = describe(gen_out)
        if wiki_out is not None:
            row['wiki_output'] = describe(wiki_out)
            row['output_status'] = 'match' if wiki_out == gen_out else 'different'
        if 'productiontime' in params and recipe.get('duration') is not None:
            try:
                row['duration_status'] = 'match' if number(params['productiontime']) == recipe['duration'] else 'different'
                if row['duration_status'] == 'different':
                    note = f'wiki timer {params["productiontime"]} s vs generated timer {recipe["duration"]:g} s'
                    if source == 'Factory':
                        note += f' (raw CrateProductionTime {raw["CrateProductionTime"]:g} s)'
                    row['evidence'] = '; '.join(filter(None, (row['evidence'], note)))
            except ValueError:
                pass
        row['prd_compared'] = sum(
            field == 'source' or field == 'productioncategory' and (source != 'Factory' or bool(row['queue_status']))
            or re.fullmatch(r'input(item[1-6](amount|unit)?|vehicle|crate)', field) is not None
            or bool(row['output_status']) and re.fullmatch(r'(output(amount|unit)|(secondary|tertiary)output(amount|unit)?)', field) is not None
            or field == 'productiontime' and bool(row['duration_status'])
            or field == 'ismpfable' and row['mpf_status'] in ('match', 'different')
            for field in params)
    return results


def report(rows, out, build):
    out.mkdir(parents=True, exist_ok=True)
    with (out / 'recipe-audit.tsv').open('w', encoding='utf-8', newline='') as f:
        writer = csv.DictWriter(f, list(rows[0]), delimiter='\t')
        writer.writeheader()
        writer.writerows(rows)
    identified = [row for row in rows if row['generated_key']]
    grouped = defaultdict(list)
    for row in rows:
        grouped[row['source'] or '(no source)'].append(row)
    lines = [
        '# Pinned wiki production audit', '',
        f'Game export / generated build: `{json.dumps(build)}`.', '',
        f'{len(rows)} wiki PRD groups, {sum(r["prd_fields"] for r in rows):,} PRD fields. '
        f'{len(identified)} groups resolved to {len({r["generated_key"] for r in identified})} distinct generated recipes; '
        f'{len(rows) - len(identified)} unresolved. Comparisons evaluated '
        f'{sum(r["prd_compared"] for r in rows):,} explicit PRD fields (including source/category identity where established).', '',
        '**Coverage units:** one wiki group is one output code, pinned revision, infobox and PRD rank. '
        'A conversion can also be documented on several co-product pages; comparisons below count wiki groups, not distinct generated recipes. '
        'A side matches only when the full aggregate of typed code/amount pairs matches. An empty set is a valid comparison. '
        'Blank status means not compared. `different` is a wiki/generated disagreement, not a diagnosis of which source is right.', '',
        '| Comparison | Match | Different | Not compared |', '|---|---:|---:|---:|',
    ]
    for label, status in [('Input cost', 'input_status'), ('Output quantity / coproducts', 'output_status'),
                          ('Factory queue', 'queue_status'), ('Explicit Factory MPF eligibility', 'mpf_status'),
                          ('Timer duration', 'duration_status')]:
        counts = Counter(row[status] for row in rows)
        lines.append(f'| {label} | {counts["match"]} | {counts["different"]} | {len(rows) - counts["match"] - counts["different"]} |')
    lines += ['', '## Recipe identity and limits', '',
        '- Pinned `fields.tsv` groups are cross-checked with cached infoboxes and page revision IDs. '
        'Output is the pinned infobox code matched to metadata, not a title guess. Ingredient names must map uniquely to a '
        'generated code through exact normalized generated/pinned display names or code; conflicts remain unresolved.',
        '- **Factory:** the wiki source `Factory` means an actual Factory item queue, not all generated `factory.crateRecipes` '
        'and not any row with legacy `CostPerCrate`. The raw `BPFactory` queue and generated metadata queue must agree; '
        'the generated row must agree with raw `BPItemDynamicData` I/O. A positive explicit `IsMPFable` is checked against '
        '`BPMassProduction` and the generated MPF queue; an omitted flag is not a negative assertion. '
        'This verifies the underlying crate cost/output and eligibility, not discounted batch pricing, MPF-only timing or vehicle/structure MPF rules.',
        '- **Facilities:** exact source display name identifies a generated facility code, and the category must identify the exact '
        'modification display name (e.g. `Metalworks Factory / Blast Furnace`), not a queue enum or a global mod search. '
        'Absent category means base only. Within scope a canonical output identifies a recipe; if several recipes yield that '
        'output, a unique typed input/output identity signature can disambiguate without matching any quantity or duration. '
        'The raw blueprint must corroborate generated I/O and preserve item, crate, liquid and prerequisite vehicle channels '
        'that are flattened in generated JSON. Aircraft Assembly matches a generated frame through `frameOf`; the depot/ExtraPart stage is separate.',
        '- **Output basis:** the wiki [Item](https://foxhole.wiki.gg/wiki/Template:Item_Infobox), '
        '[Vehicle](https://foxhole.wiki.gg/wiki/Template:Vehicle_Infobox) and '
        '[Structure](https://foxhole.wiki.gg/wiki/Template:Structure_Infobox) Infobox Cargo stores default `OutputAmount` to 1 and '
        'mark Factory and Infantry Kit Factory crate outputs. Factory generated output is in individual units, '
        'so multiply wiki crate count by pinned `crate_amount`; Infantry Kit Factory raw/generated output is a crate count. '
        'For example, `Radio` produces five individual units per Factory crate, while `SniperRifleW` consumes '
        'one `RifleW` crate and produces one `SniperRifleW` crate on the Special-Issue Firearms Assembly. '
        'Liquids use explicit `L`; output ranges are not compared as fixed numbers.',
        '- **Not equivalent:** Refinery personal queues (`RefinableItems`), hammer-built Garage/Shipyard/Construction Yard, '
        'mine availability ranges, tier-unspecified Engine Room, and other missing generated scopes are not force-matched '
        'to a generic `buildCost`/`crateCost` or another facility. Power, queue limits, MPF batch timers and aircraft extra parts are not compared.',
        '', '## Coverage by wiki source', '',
        '| Wiki source | Groups | I/O compared (both) | Unresolved | PRD fields checked / total |',
        '|---|---:|---:|---:|---:|',
    ]
    for source, items in sorted(grouped.items(), key=lambda x: (-len(x[1]), x[0])):
        lines.append(f'| {source} | {len(items)} | {sum(bool(r["input_status"] and r["output_status"]) for r in items)} | '
                     f'{sum(r["status"] == "unresolved" for r in items)} | '
                     f'{sum(r["prd_compared"] for r in items)} / {sum(r["prd_fields"] for r in items)} |')
    lines += ['', '## Unresolved (not counted as data errors)', '']
    unresolved = Counter(row['reason'] for row in rows if row['status'] == 'unresolved')
    for reason, count in unresolved.most_common(12):
        example = next(row for row in rows if row['reason'] == reason and row['status'] == 'unresolved')
        detail = f' ({example["evidence"]})' if example['evidence'] else ''
        source = example['source'] or '(no source)'
        lines.append(f'- {count} × {reason}: e.g. `{example["codeName"]}` / {example["recipe"]} / {source}{detail}.')
    for row in (r for r in rows if r['status'] == 'partial'):
        lines.append(f'- Partial: `{row["codeName"]}` / {row["recipe"]} / {row["source"]}: {row["reason"]}.')
    lines += ['', '## Concrete disagreements', '']
    for status, desc in [('input_status', 'Input cost'), ('output_status', 'Output'), ('queue_status', 'Factory queue'),
                         ('mpf_status', 'MPF eligibility'), ('duration_status', 'Duration')]:
        mismatched = [r for r in rows if r[status] == 'different']
        if not mismatched:
            continue
        lines += [f'### {desc}', '']
        for r in mismatched[:5]:
            extra = f': {r["evidence"]}' if r['evidence'] else ''
            if status in ('input_status', 'output_status'):
                side = status.split('_')[0]
                extra = f': wiki `{r["wiki_" + side]}` vs generated `{r["generated_" + side]}`'
            lines.append(f'- `{r["codeName"]}` {r["recipe"]} ({r["source"]}; [rev. {r["revision"]}](https://foxhole.wiki.gg/wiki/Special:PermanentLink/{r["revision"]})) → `{r["generated_key"]}`{extra}.')
        lines.append('')
    (out / 'summary.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--audit-dir', type=Path, default=AUDIT,
                     help='collect-wiki.py output directory (fields.tsv, infoboxes.json and pages/)')
    cli.add_argument('--data-dir', type=Path, default=ROOT / 'parser/data',
                     help='generated recipes.json and metadata.json directory')
    cli.add_argument('--export-dir', type=Path, default=ROOT / 'game_data/active-exports',
                     help='matching game export with game-build.json and War/')
    cli.add_argument('--out-dir', type=Path, help='write reports here (default: <audit-dir>/production)')
    args = cli.parse_args()
    recipes = load(args.data_dir / 'recipes.json')
    metadata = load(args.data_dir / 'metadata.json')
    build = load(args.export_dir / 'game-build.json')
    if recipes.get('_gameBuild') != build:
        cli.error('recipes.json and raw export do not have the same game-build marker')
    boxes, groups = pinned_groups(args.audit_dir)
    rows = compare(groups, Codes(metadata, boxes), metadata, recipes, args.export_dir / 'War/Content/Blueprints')
    if not rows:
        cli.error('no pinned PRD fields')
    report(rows, args.out_dir or args.audit_dir / 'production', build)


if __name__ == '__main__':
    main()
