"""Run with python3 parser/scripts/compare-wiki.test.py."""
from decimal import Decimal
from pathlib import Path
import runpy
import unittest


MODULE = runpy.run_path(Path(__file__).with_name('compare-wiki.py'))
Comparison = MODULE['Comparison']
compare_number = MODULE['compare_number']
upgrades = MODULE['upgrades']


class WikiComparisonTests(unittest.TestCase):
    def test_precision_is_not_a_discrepancy_or_exact(self):
        self.assertEqual(compare_number('32.08', Decimal('32.083336'), 'h', 'decay').status, 'precision-compatible')
        self.assertEqual(compare_number('75.001', Decimal('75.00001'), 'h', 'decay').status, 'precision-compatible')
        self.assertEqual(compare_number('3.27', Decimal('3.26477'), 'm/s', 'off-road').status, 'precision-compatible')
        self.assertEqual(compare_number('4.62', Decimal('4.5325'), 'm/s', 'off-road').status, 'different')
        self.assertEqual(compare_number('6', Decimal('5.5'), 's', 'reload').status, 'different')
        self.assertEqual(compare_number('12', Decimal('12.0001'), 'HP', 'health').status, 'different')

    def test_explicit_zero_is_not_missing(self):
        self.assertEqual(compare_number('0', 0, 'rounds', 'magazine').status, 'exact')
        self.assertEqual(compare_number('0', None, 'rounds', 'magazine').status, 'unconfirmed')
        self.assertEqual(compare_number('0', Decimal('0.001'), 's', 'reload').status, 'different')
        self.assertEqual(compare_number('0', False, 'rounds', 'magazine').status, 'unconfirmed')

    def test_costs_never_compare_partially_parsed_materials(self):
        comp = Comparison({'Cloth': {'displayName': 'Basic Materials'}}, {})
        expected = '10 x {{Disp|bmats|onlyImage=1}}<br>2 x {{Disp|Basic Materials}}'
        self.assertEqual(comp.compare_cost(expected, {'Cloth': 12}, 'cost').status, 'exact')
        self.assertEqual(comp.compare_cost(expected + ' and 1 wire', {'Cloth': 12}, 'cost').status, 'not comparable')
        self.assertEqual(comp.compare_cost(expected, {'Cloth': 10}, 'cost').status, 'different')

    def test_weapon_slots_use_ammo_identity_and_never_mount_order(self):
        comp = Comparison({
            'Ammunition1': {'displayName': 'Ammo 1'},
            'Ammunition2': {'displayName': 'Ammo 2'},
            'Vehicle': {'itemType': 'vehicle', 'armaments': [
                {'kind': 'mount', 'ammoCodeNames': ['Ammunition2'], 'reloadSeconds': 7},
                {'kind': 'mount', 'ammoCodeNames': ['Ammunition1'], 'reloadSeconds': 3},
            ]},
        }, {})
        peers = {'a1_ammoname': 'Ammo 1', 'a1_reloadtime': '3', 'a2_ammoname': 'Ammo 2'}
        compare = lambda: comp.compare('Vehicle', 'a1_reloadtime', '3', peers, 'vehicle infobox')
        self.assertEqual(compare().status, 'exact')
        peers['a2_ammoname'] = 'Ammo 1'
        self.assertEqual(compare().status, 'unconfirmed')
        peers['a2_ammoname'] = 'Ammo 2'
        comp.metadata['Vehicle']['armaments'][1]['reloadSeconds'] = 0
        self.assertEqual(compare().status, 'unconfirmed')
        self.assertEqual(compare().game, 0)

    def test_mount_traverse_requires_link_and_a_nonwrapped_explicit_interval(self):
        mount = {'kind': 'mount', 'ammoCodeNames': ['Ammo'], 'minYawDegrees': -30, 'maxYawDegrees': 60, 'maxRangeMeters': 40}
        comp = Comparison({'V': {'itemType': 'vehicle', 'armaments': [mount]}, 'Ammo': {}}, {})
        compare = lambda field, text: comp.compare('V', field, text, {'a1_ammoname': 'Ammo'}, 'vehicle infobox').status
        self.assertEqual(compare('a1_traverse', '90°'), 'exact')
        self.assertEqual(compare('a1_traverse', '0'), 'not comparable')
        mount['maxYawDegrees'] = 360
        self.assertEqual(compare('a1_traverse', '360°'), 'not comparable')
        self.assertEqual(compare('a1_rangemax', '45'), 'not comparable')

    def test_speeds_require_comparable_nominal_value(self):
        entry = {'itemType': 'vehicle', 'airData': {'MaxSpeedFromEngine': 2200}}
        comp = Comparison({'Plane': entry}, {})
        compare = lambda text: comp.compare('Plane', 'airspeed', text, {}, 'vehicle infobox')
        self.assertEqual(compare('22').status, 'not comparable')
        entry['vehicleSpeed'] = {'air': 22}
        self.assertEqual(compare('22 m/s').status, 'exact')
        self.assertEqual(compare('22 km/h').status, 'not comparable')

    def test_identity_names_and_classes_are_distinct(self):
        entry = {'itemType': 'item', 'displayName': 'The “Name”', 'chassisName': 'Frame',
                 'itemCategory': 'Supplies', 'itemProfileType': 'RawResource',
                 'equipmentSlot': 'Primary', 'techId': 'UnlockFrame', 'warden': False}
        comp = Comparison({'Code': entry}, {})
        compare = lambda field, value: comp.compare('Code', field, value, {}, 'item infobox').status
        self.assertEqual(compare('codename', 'code'), 'exact')
        self.assertEqual(compare('name', 'The "Name"'), 'exact')
        self.assertEqual(compare('name', 'Other Name'), 'name drift')
        self.assertEqual(compare('name', 'TBD Mk I'), 'not comparable')
        self.assertEqual(compare('chassisname', 'Frame'), 'exact')
        self.assertEqual(compare('itemcategory', 'Materials'), 'classification drift')
        self.assertEqual(compare('itemprofiletype', 'RawResource'), 'exact')
        self.assertEqual(compare('equipmentslot', 'Secondary'), 'classification drift')
        self.assertEqual(compare('techid', 'UnlockFrame'), 'exact')
        self.assertEqual(compare('slot', '1'), 'not comparable')
        self.assertEqual(compare('faction', 'Col'), 'exact')
        self.assertEqual(compare('faction', 'War'), 'classification drift')
        self.assertEqual(compare('faction', 'Both'), 'not comparable')
        del entry['warden']
        self.assertEqual(compare('faction', 'Col'), 'unconfirmed')
        self.assertEqual(comp.compare('Code', 'itemcategory', 'Supplies', {}, 'vehicle infobox').status, 'not comparable')
        self.assertFalse(MODULE['selected']('prd10_inputitem1'))

    def test_exact_item_flags_set_and_explicit_zero(self):
        entry = {'itemType': 'item', 'itemFlags': {'mask': 2049, 'unknownMask': 0, 'names': ['Default', 'RawResource']}}
        comp = Comparison({'Item': entry}, {})
        compare = lambda text: comp.compare('Item', 'itemflags', text, {}, 'item infobox').status
        self.assertEqual(compare('RawResource, Default'), 'exact')
        self.assertEqual(compare('Default'), 'classification drift')
        self.assertEqual(compare('UnknownFlag'), 'not comparable')
        entry['itemFlags'] = {'mask': 0, 'unknownMask': 0, 'names': []}
        self.assertEqual(compare('None'), 'exact')
        entry['itemFlags']['unknownMask'] = 65536
        self.assertEqual(compare('None'), 'unconfirmed')

    def test_build_tools_are_membership_not_mask_equality_or_material(self):
        entry = {'itemType': 'structure', 'validBuildToolsMask': 49, 'validBuildTools': ['Hammer', 'AdvancedVehicle', 'ConstructionEquipment']}
        comp = Comparison({'Building': entry}, {})
        compare = lambda text, **peers: comp.compare('Building', 'built_with', text, peers, 'structure infobox').status
        self.assertEqual(compare('[[Hammer]]'), 'exact')
        self.assertEqual(compare('Advanced Construction Vehicle'), 'exact')
        self.assertEqual(compare('Construction Vehicle'), 'classification drift')
        self.assertEqual(compare('Metal Beam'), 'not comparable')
        self.assertEqual(compare('Hammer', construction_type='Deployed Structure'), 'not comparable')
        self.assertEqual(compare('Hammer', construction_type='World Structure'), 'not comparable')
        self.assertEqual(compare('Hammer / Shovel'), 'not comparable')
        entry['validBuildToolsMask'] = 0
        self.assertEqual(compare('Hammer'), 'classification drift')
        del entry['validBuildToolsMask']
        self.assertEqual(compare('Hammer'), 'unconfirmed')

    def test_verified_fire_interval_and_single_ammo_reload(self):
        entry = {'itemType': 'item', 'itemAmmo': ['Ammo'], 'itemTiming': {'firingActivityDuration': 1, 'reloadActivityDuration': Decimal('2.25')}}
        comp = Comparison({'Item': entry, 'Ammo': {'displayName': 'Ammo Label'}}, {})
        compare = lambda field, text, **peers: comp.compare('Item', field, text, peers, 'item infobox').status
        self.assertEqual(compare('fire_rate', '60'), 'unconfirmed')
        entry['itemTiming'].update(shotInterval=Decimal('.35'), firingMode='Automatic')
        self.assertEqual(compare('fire_rate', '171 rpm'), 'precision-compatible')
        entry['itemTiming'].update(totalShotsFired=3, firingMode='Burst')
        self.assertEqual(compare('fire_rate', '171'), 'unconfirmed')
        self.assertEqual(compare('firing_mode', '3-round burst'), 'exact')
        self.assertEqual(compare('reload', '2.25', ammo='Ammo Label'), 'exact')
        self.assertEqual(compare('reload', '2.25', ammo='Other'), 'unconfirmed')
        self.assertEqual(compare('reload', '2.25'), 'unconfirmed')

    def test_ammo_units_and_operational_damage_stay_separate(self):
        entry = {'itemType': 'item', 'ammoData': {'damage': 450, 'explosionRadius': 200},
                 'ammoPenetration': {'applyTankArmourMechanics': False, 'tankArmourPenetrationFactor': Decimal('1.5')}}
        comp = Comparison({'Item': entry}, {})
        compare = lambda field, text, **peers: comp.compare('Item', field, text, peers, 'item infobox').status
        self.assertEqual(compare('damage', '407', damage_no_bug='450'), 'not comparable')
        self.assertEqual(compare('damage_no_bug', '450'), 'exact')
        self.assertEqual(compare('explosion_radius_outer', '2 m'), 'exact')
        self.assertEqual(compare('explosion_radius_outer', '200'), 'not comparable')
        self.assertEqual(compare('bapplytankarmourmechanics', 'No'), 'exact')
        self.assertEqual(compare('tankarmourpenetrationfactor', '1.5x'), 'exact')
        self.assertEqual(compare('tankarmourpenetrationfactor', '?'), 'not comparable')
        entry['grenadeData'] = {'grenadeFuseTimer': 4}
        self.assertEqual(compare('fuze', '4s timer'), 'exact')
        self.assertEqual(compare('fuze', '4s after contact'), 'not comparable')

    def test_volume_prefers_game_component_and_weight_keeps_explicit_zero(self):
        entry = {'itemType': 'item', 'volumeLiters': 100, 'utilityData': {'fuelCapacity': 50}, 'equippedEncumbrance': 0}
        comp = Comparison({'Item': entry}, {})
        compare = lambda field, text, **peers: comp.compare('Item', field, text, peers, 'item infobox').status
        self.assertEqual(compare('volume', '50 L', unit='L'), 'exact')
        self.assertEqual(compare('volume', '50', unit='gal'), 'not comparable')
        del entry['utilityData']['fuelCapacity']
        self.assertEqual(compare('volume', '100'), 'not comparable')
        self.assertEqual(compare('encumbrance_worn', '0'), 'exact')
        self.assertEqual(compare('encumbrance', '0'), 'unconfirmed')
        entry['palletAmount'] = 60
        self.assertEqual(compare('pallet_amount', '60'), 'not comparable')
        entry['transportSources'] = {'palletAmount': 'War/Content/Blueprints/Structures/BPMaterialPlatform:Stockpile.TotalQuantityLimit'}
        self.assertEqual(compare('pallet_amount', '60'), 'exact')

    def test_mines_and_intel_only_compare_explicit_classes(self):
        vehicle = {'itemType': 'vehicle', 'vehicleProfile': {'canTriggerMine': True, 'canTriggerInfantryMine': False}}
        structure = {'itemType': 'structure', 'mapIntelType': 'Watchtower', 'mapIntelContainerFlags': 3, 'detectionRadius': 8000}
        comp = Comparison({'V': vehicle, 'S': structure}, {})
        mine = lambda text: comp.compare('V', 'trigger_mines', text, {}, 'vehicle infobox').status
        intel = lambda field, text: comp.compare('S', field, text, {}, 'structure infobox').status
        self.assertEqual(mine('Mine'), 'exact')
        self.assertEqual(mine('InfantryMine'), 'different')
        self.assertEqual(mine('WaterMine'), 'unconfirmed')
        self.assertEqual(mine('No'), 'not comparable')
        self.assertEqual(intel('intelligence_icon', 'Structure'), 'not comparable')
        self.assertEqual(intel('intel_type', 'all'), 'exact')
        self.assertEqual(intel('intel_type', 'ground'), 'classification drift')
        self.assertEqual(intel('intel_range', '80'), 'exact')

    def test_vehicle_basic_properties_and_fuel_scopes(self):
        entry = {'itemType': 'vehicle', 'vehicleData': {'minorDamagePercent': Decimal('.7'), 'fuelCapacity': 350, 'itemHolderCapacity': 8},
                 'vehicleFuel': {'perMinute': 21, 'waterPerMinute': 42}, 'fuelTank': {'FuelCapacity': 325}}
        comp = Comparison({'Vehicle': entry}, {})
        compare = lambda field, text, **peers: comp.compare('Vehicle', field, text, peers, 'vehicle infobox').status
        self.assertEqual(compare('disable', '30%'), 'exact')
        self.assertEqual(compare('fuelcap', '350'), 'exact')
        self.assertEqual(compare('fuelrate', '21 L/min'), 'exact')
        self.assertEqual(compare('fuelrate_water', '42'), 'exact')
        del entry['vehicleFuel']['waterPerMinute']
        self.assertEqual(compare('fuelrate_water', '21', mobility='Ship'), 'unconfirmed')
        entry['vehicleProfileType'] = 'BeachableShip'
        self.assertEqual(compare('fuelrate_water', '21'), 'exact')
        entry['vehicleFuel']['codeName'] = 'Coal'
        self.assertEqual(compare('fuelcap', '100', fueltype='Coal'), 'not comparable')
        self.assertEqual(compare('fuelrate', '21', fueltype='Coal'), 'exact')
        self.assertEqual(compare('slots', '8'), 'exact')
        self.assertEqual(compare('slots', '7', a1_armamentname='Gun'), 'not comparable')

    def test_public_depot_eligibility_and_item_packing(self):
        vehicle = {'itemType': 'vehicle', 'vehicleStockpile': {'publicDepots': ['StorageFacility', 'Seaport']}}
        item = {'itemType': 'item', 'cratePacking': {'convertible': True}}
        comp = Comparison({'V': vehicle, 'I': item}, {})
        depot = lambda text: comp.compare('V', 'storable', text, {}, 'vehicle infobox').status
        pack = lambda text: comp.compare('I', 'packable', text, {}, 'item infobox').status
        self.assertEqual(depot('Public'), 'exact')
        self.assertEqual(depot('Yes'), 'exact')
        self.assertEqual(depot('Seaport'), 'exact')
        self.assertEqual(depot('Private'), 'not comparable')
        self.assertEqual(depot('Aircraft'), 'different')
        vehicle['vehicleStockpile']['publicDepots'] = []
        self.assertEqual(depot('No'), 'exact')
        del vehicle['vehicleStockpile']['publicDepots']
        self.assertEqual(depot('No'), 'unconfirmed')
        self.assertEqual(pack('yes'), 'exact')
        self.assertEqual(pack('reservable'), 'unconfirmed')
        item['cratePacking']['reservableWhenPacked'] = False
        self.assertEqual(pack('reservable'), 'different')
        self.assertEqual(pack('yes'), 'exact')

    def test_upgrades_table_validates_named_columns(self):
        table = ('=== Upgrades ===\n{| class="wikitable"\n!Image\n!Name\n!Cost\n|-\n'
                 '|[[File:Upgrade.png|75px]]\n|Workshop\n|50 x {{Disp|bmats|onlyImage=1}}\n|-\n|}\n')
        self.assertEqual(upgrades(table), [('Workshop', '50 x {{Disp|bmats|onlyImage=1}}')])
        self.assertIsNone(upgrades(table.replace('!Cost', '!Production resource')))


if __name__ == '__main__':
    unittest.main()
