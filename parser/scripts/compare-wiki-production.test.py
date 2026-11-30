"""Run with python3 parser/scripts/compare-wiki-production.test.py."""
import csv
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('production_audit', Path(__file__).with_name('compare-wiki-production.py'))
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)


class ProductionAuditTest(unittest.TestCase):
    def setUp(self):
        self.meta = {'Cloth': {'displayName': 'Basic Materials'},
                     'Water': {'displayName': 'Water'},
                     'Rifle': {'displayName': 'Rifle'},
                     'Output': {'displayName': 'Output', 'productionCategories': {
                         'factoryQueueType': 'EFactoryQueueType::Utility'}}}
        self.codes = audit.Codes(self.meta, [])

    def test_typed_aggregation_and_order(self):
        params = {'inputitem1': 'Water', 'inputitem1amount': '3', 'inputitem1unit': 'L',
                  'inputitem2': 'Basic Materials', 'inputitem2amount': '40', 'inputcrate': 'Rifle',
                  'inputitem3': 'Cloth', 'inputitem3amount': '10', 'secondaryoutput': 'Water',
                  'secondaryoutputamount': '1', 'secondaryoutputunit': 'L'}
        raw = {'ItemInput': [{'CodeName': 'Cloth', 'Quantity': 50}],
               'LiquidInput': [{'CodeName': 'water', 'Quantity': 3}],
               'CrateInput': [{'CodeName': 'Rifle', 'Quantity': 1}],
               'LiquidOutput': [{'CodeName': 'Water', 'Quantity': 1}],
               'CrateOutput': [{'CodeName': 'Output', 'Quantity': 1}]}
        ins, outs, error = audit.wiki_io(params, 'Output', 'Infantry Kit Factory', self.codes, '5')
        self.assertFalse(error)
        self.assertEqual((ins, outs), audit.raw_conversion(raw, self.codes))
        raw['ItemInput'].extend(raw.pop('CrateInput'))
        self.assertNotEqual(ins, audit.raw_conversion(raw, self.codes)[0])

    def test_crate_basis_missing_capacity_and_ranges(self):
        ins, out, error = audit.wiki_io({'outputamount': '2'}, 'Output', 'Factory', self.codes, '5')
        self.assertEqual(dict(out), {('item', 'Output'): 10})
        self.assertFalse(error)
        self.assertIsNone(audit.wiki_io({}, 'Output', 'Factory', self.codes, None)[1])
        self.assertIsNone(audit.wiki_io({'outputamounthigh': '30'}, 'Output', 'Mine', self.codes, None)[1])

    def test_identity_disambiguation_never_uses_amounts(self):
        out = {('item', 'Output'): 1}
        a = ('generated_a', {}, {('item', 'Cloth'): 10}, out)
        b = ('generated_b', {}, {('item', 'Cloth'): 20}, out)
        c = ('generated_c', {}, {('liquid', 'Water'): 5}, out)
        self.assertIsNone(audit.select_candidate([a, b], b[2], out))
        self.assertIs(audit.select_candidate([a, c], {('item', 'Cloth'): 20}, out), a)

    def test_conflicting_name_does_not_override_code(self):
        resolver = audit.Codes(self.meta, [{'fields': {'codename': 'Cloth', 'name': 'Rifle'}}])
        with self.assertRaisesRegex(ValueError, 'ambiguous'):
            resolver.resolve('Rifle')

    def test_factory_requires_raw_factory_queue_not_mpf_queue(self):
        group = (('Output', 'Output', '120', 'item infobox', 1), {
            'source': 'Factory', 'productioncategory': 'Utility',
            'inputitem1': 'Cloth', 'inputitem1amount': '10'}, '5')
        recipes = {'facilities': {}, 'factory': {'crateRecipes': {'Output': {
            'inputs': [{'codeName': 'Cloth', 'quantity': 10}],
            'outputs': [{'codeName': 'Output', 'quantity': 5}], 'duration': 50}}}}
        tables = {'output': {'CostPerCrate': [{'ItemCodeName': 'Cloth', 'Quantity': 10}], 'QuantityPerCrate': 5}}
        with patch.object(audit, 'raw_queues', side_effect=[{'Output': set()}, {'Output': {'Supplies'}}]), patch.object(audit, 'raw_table', return_value=tables):
            row, = audit.compare([group], self.codes, self.meta, recipes, None)
            self.assertEqual(row['status'], 'unresolved')
        with patch.object(audit, 'raw_queues', return_value={'Output': {'Utility'}}), patch.object(audit, 'raw_table', return_value=tables):
            row, = audit.compare([group], self.codes, self.meta, recipes, None)
            self.assertEqual((row['status'], row['input_status'], row['output_status']), ('compared', 'match', 'match'))
            self.assertFalse(row['mpf_status'])  # Absent wiki flag is not a negative assertion.

    def test_collector_six_column_fields_and_revision_check(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            fields = {'codename': 'Output', 'crate_amount': '5', 'prd1_source': 'Factory'}
            page = {'id': 19, 'title': 'Output', 'revid': 120}
            (root / 'pages').mkdir()
            path = root / 'pages/19.json'
            path.write_text(json.dumps(page), encoding='utf-8')
            (root / 'infoboxes.json').write_text(json.dumps([
                {**page, 'kind': 'item infobox', 'fields': fields}]), encoding='utf-8')
            with (root / 'fields.tsv').open('w', newline='', encoding='utf-8') as f:
                writer = csv.writer(f, delimiter='\t')
                writer.writerow(['codeName', 'wiki_title', 'revision', 'wiki_template', 'wiki_field', 'wiki_value'])
                writer.writerows(('Output', 'Output', 120, 'item infobox', k, v) for k, v in fields.items())
            _, groups = audit.pinned_groups(root)
            self.assertEqual(groups[0][1:], ({'source': 'Factory'}, '5'))
            path.write_text(json.dumps({**page, 'revid': 121}), encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'cached page revision'):
                audit.pinned_groups(root)


if __name__ == '__main__':
    unittest.main()
