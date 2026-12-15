import importlib.util
import json
from pathlib import Path
import unittest

from PIL import Image, ImageDraw

SPEC = importlib.util.spec_from_file_location('terrain_tsekho', Path(__file__).with_name('map-terrain-tsekho.py'))
m = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(m)


class TerrainTests(unittest.TestCase):
    def setUp(self):
        self.atlas = json.loads((m.ROOT / 'public/map/atlas.json').read_text())
        self.atlas['regions'] = [r for r in self.atlas['regions'] if r['id'] in ('DeadLandsHex', 'PipersEnclaveHex')]
        self.centers = {'deadlandshex': [10264, 6352], 'pipersenclavehex': [19504, 8128], 'homeregionw': [1024, 1024]}

    def test_crop_uses_named_center_and_native_dimensions(self):
        self.assertEqual(m.crop_boxes(self.atlas, self.centers), {
            'DeadLandsHex': (9240, 5464, 11288, 7240),
            'PipersEnclaveHex': (18480, 7240, 20528, 9016),
        })

    def test_rejects_misaligned_centers_and_rosters(self):
        with self.assertRaisesRegex(ValueError, 'roster'):
            m.crop_boxes(self.atlas, {'deadlandshex': [10264, 6352]})
        with self.assertRaisesRegex(ValueError, 'upstream image center'):
            m.crop_boxes(self.atlas, dict(self.centers, pipersenclavehex=[19504, 8129]))
        self.atlas['regions'][0]['cx'] += 1
        with self.assertRaisesRegex(ValueError, 'axial grid'):
            m.crop_boxes(self.atlas, self.centers)

    def test_clips_before_resampling_and_applies_layer_alpha(self):
        mask = Image.new('L', (m.TEX_W, m.TEX_H))
        ImageDraw.Draw(mask).rectangle((512, 0, 1535, 1775), fill=255)
        world = Image.new('RGBA', (m.TEX_W + 8, m.TEX_H + 8), (255, 0, 0, 255))
        box = (4, 4, m.TEX_W + 4, m.TEX_H + 4)
        out = m.make_tile(world, box, mask, 64)
        self.assertEqual(out.size, (1536, 1332))
        self.assertEqual(out.getpixel((0, 0)), (0, 0, 0, 0))
        self.assertEqual(out.getpixel((768, 666)), (255, 0, 0, 64))
        world.putpixel((1024, 888), (0, 0, 0, 0))
        with self.assertRaisesRegex(ValueError, 'cover'):
            m.make_tile(world, box, mask, 255, base=True)

    def test_disallows_public_or_build_output(self):
        self.assertEqual(m.local_output(m.SOURCE / 'terrain'), m.SOURCE / 'terrain')
        with self.assertRaisesRegex(ValueError, 'repository tmp/'):
            m.local_output(m.ROOT / 'public/map/terrain')


if __name__ == '__main__':
    unittest.main()
