import csv
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('sheet_coverage_audit', Path(__file__).with_name('sheet-coverage-audit.py'))
checker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checker)


class SheetCoverageTest(unittest.TestCase):
    def test_distinguishes_blank_unjoined_and_missing_on_a_joined_row(self):
        with tempfile.TemporaryDirectory(dir='tmp') as root:
            cache = Path(root)
            (cache / 'tabs').write_text('123\tMaps\n', encoding='utf-8')
            with (cache / '123.csv').open('w', newline='', encoding='utf-8') as file:
                csv.writer(file).writerows([
                    ['', 'Name', 'bIsIsland', 'Map Image Path', 'bCanOceanTravel'],
                    ['Foo', 'Sample, Map', 'FALSE', '/Game/Texture', ''],
                    ['Bar', '', 'True', '', ''],
                    ['Unjoined', 'Not in catalog', 'FALSE', '', ''],
                ])
            (cache / 'world.json').write_text(json.dumps({'maps': [
                {'codeName': 'Foo', 'displayName': 'Sample, Map', 'isIsland': False, 'imageObjectPath': 'War/Content/Texture'},
                {'codeName': 'Bar'},
            ]}), encoding='utf-8')
            tab = checker.audit(cache, cache)['sheets'][0]
            self.assertEqual((tab['joined'], tab['rows']), (2, 3))
            name, island, image, ocean = tab['columns'][1:]
            self.assertEqual((name['equal'], name['blank'], name['unjoinedNonempty']), (1, 1, 1))
            self.assertEqual((island['equal'], island['missing'], island['unjoinedNonempty']), (1, 1, 1))
            self.assertEqual(image['equal'], 1)
            self.assertEqual(ocean['status'], 'unsupported')
            self.assertEqual(ocean['blank'], 3)

    def test_standalone_mods_are_not_recipes(self):
        row = {'': 'Pole[EFortModificationType::Light]'}
        self.assertEqual(checker.join_mod(row, {}, {'Pole': {'Light': {'displayName': 'Lamp'}}}),
                         {'displayName': 'Lamp', 'parent': 'Pole'})
        self.assertIsNone(checker.join_mod(row, {'Pole': {'modifications': {'Light': {}}}}, {'Pole': {'Light': {}}}))

    def test_anonymous_seat_flags_use_multiplicity_not_ordinals(self):
        combat = {'mountSeatTemplates': {'Vehicles/BPTemplate': [
            {'mountCodeName': 'Mount', 'isExposed': True}, {'mountCodeName': 'Mount'},
        ]}}
        rows = [{'Parent': 'Template', 'Mount': 'Mount', 'bCanFireWeapon': '', 'bIsWoundable': '', 'bIsExposed': exposed}
                for exposed in ('', 'TRUE')]
        matched, flags = checker.seat_occurrences(rows, checker.seat_index(combat))
        self.assertEqual(matched, {('template', 'mount')})
        self.assertEqual(flags, {(id(rows[1]), 'bIsExposed'): 'equal'})
        self.assertEqual(checker.seat_occurrences(rows[:1], checker.seat_index(combat)), (set(), {}))

    def test_raw_definition_does_not_count_actor_attribute_as_missing(self):
        with tempfile.TemporaryDirectory(dir='tmp') as root:
            cache = Path(root)
            (cache / 'tabs').write_text('123\tStructures (Other)\n', encoding='utf-8')
            with (cache / '123.csv').open('w', newline='', encoding='utf-8') as file:
                csv.writer(file).writerows([['', 'Name', 'Max Health'], ['Foo', 'Display Name', '42']])
            (cache / 'logistics-definitions.json').write_text(json.dumps({'structures': {'Foo': {'maxHealth': 42}}}))
            result = checker.audit(cache, cache)
            tab = result['sheets'][0]
            self.assertEqual(tab['logisticsDefinitionOnlyKeys'], ['Foo'])
            self.assertEqual((tab['joined'], tab['rows']), (1, 1))
            self.assertEqual(result['cellTotals']['scopeExcludedNonempty'], 1)
            self.assertEqual(result['cellTotals']['equal'], 1)
            self.assertNotIn('missing', result['cellTotals'])

    def test_mpf_native_pack_compares_cost_and_size_not_pack_duration(self):
        with tempfile.TemporaryDirectory(dir='tmp') as root:
            cache = Path(root)
            (cache / 'tabs').write_text('123\tItems (MPF)\n', encoding='utf-8')
            with (cache / '123.csv').open('w', newline='', encoding='utf-8') as file:
                csv.writer(file).writerows([
                    ['', 'Name', 'Type', 'BMat', 'QuantityPerCrate', 'CrateProductionTime'],
                    ['Foo', 'Vehicle', 'EVehicleBuildType::VehicleFactory', 30, 3, 1500],
                ])
            (cache / 'metadata.json').write_text(json.dumps({'Foo': {'itemType': 'vehicle', 'displayName': 'Vehicle',
                'buildCost': [{'codeName': 'Cloth', 'quantity': 10}]}}))
            (cache / 'definitions.json').write_text(json.dumps({'mpfPacks': {'Foo': {
                'queueType': 'Vehicles', 'buildType': 'VehicleFactory', 'basePackSize': 3,
                'baseInputs': [{'codeName': 'Cloth', 'quantity': 30}], 'baseWorkSeconds': 1500,
            }}}))
            cells = checker.audit(cache, cache)['cellTotals']
            self.assertEqual((cells['equal'], cells['scopeExcludedNonempty']), (4, 1))

    def test_icon_package_and_struct_vector_keep_scope(self):
        self.assertEqual(checker.compare('/Game/Foo.0', 'War/Content/Foo.png', package_path=True), 'equal')
        self.assertEqual(checker.compare("{'X': 1.0, 'Y': 0.0}", {'x': 1, 'y': 0}), 'equal')
        self.assertEqual(checker.compare("{'X': 1.0}", {'x': 1, 'y': 0}), 'different')

    def test_icon_audit_uses_only_direct_same_build_provenance(self):
        with tempfile.TemporaryDirectory(dir='tmp') as root:
            cache = Path(root)
            (cache / 'tabs').write_text('123\tLogistics Items\n', encoding='utf-8')
            with (cache / '123.csv').open('w', newline='', encoding='utf-8') as file:
                csv.writer(file).writerows([
                    ['', 'Icon.ObjectPath'], ['Exact', '/Game/T/Foo.0'], ['Donor', '/Game/T/Foo.0'],
                ])
            (cache / 'metadata.json').write_text(json.dumps({key: {'itemType': 'item'} for key in ('Exact', 'Donor')}))
            build = {'steamBuildId': '123'}
            (cache / 'recipes.json').write_text(json.dumps({'_gameBuild': build}))
            path = cache / 'icons.json'
            icon = {'package': 'War/Content/T/Foo', 'state': 'ok', 'output': 'ok'}
            path.write_text(json.dumps({'gameBuild': build, 'resolved': {'Exact': icon, 'Donor': icon | {'donor': 'Exact'}}}))
            cells = checker.audit(cache, cache, path)['cellTotals']
            self.assertEqual((cells['equal'], cells['scopeExcludedNonempty']), (1, 1))
            path.write_text(json.dumps({'gameBuild': {'steamBuildId': '456'}}))
            with self.assertRaisesRegex(ValueError, 'same public build'):
                checker.audit(cache, cache, path)

    def test_recipe_identity_does_not_depend_on_compared_quantities(self):
        sheet = {'Process Structure': 'A', 'Process Mod': 'Default', 'Input Mat. 1 Name': 'X',
                 'Input Mat. 1 Quantity': '3', 'Input Mat. 1 Limit': '15'}
        entry = {'inputs': [{'codeName': 'X', 'quantity': 7, 'limit': 15}], 'outputs': [], 'duration': 10}
        records = {'A': {'baseRecipes': [entry]}}
        self.assertEqual(checker.join_process(sheet, records)['comparison']['Input Mat. 1 Quantity'], 7)
        records['A']['baseRecipes'].append(entry.copy())
        self.assertIsNone(checker.join_process(sheet, records))


if __name__ == '__main__':
    unittest.main()
