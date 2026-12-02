"""Compare the vector seal with the independent, finished BD1-010 game face."""
from pathlib import Path
from statistics import correlation
import sys
import unittest

from PIL import Image, ImageChops

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))
from game_security_mark import draw_security_mark


class GameSecurityMarkTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with Image.open(SCRIPTS.parent / 'data/game-card-art/BD1-010.webp') as card:
            cls.original = card.convert('RGBA')
        cls.template = cls.original.resize((367, 512), Image.Resampling.BICUBIC)

    def test_original_seal_and_lock_silhouettes_at_multiple_sizes(self):
        # Coordinates on the 183×256 game reference. Its green channel isolates
        # the white seal and lock from the red plate and the heart-shaped opening.
        regions = {
            'heart': (22, 227, 30, 233), 'shackle': (20, 220, 32, 226),
            'north': (21, 214, 31, 220), 'south': (21, 236, 31, 241),
            'west': (12, 223, 18, 233), 'east': (34, 223, 40, 233),
        }
        for size in ((586, 818), (1172, 1636)):
            face = Image.new('RGBA', size, self.template.getpixel((85, 475)))
            draw_security_mark(face, self.template)
            actual = face.resize(self.original.size, Image.Resampling.LANCZOS).getchannel('G')
            expected = self.original.getchannel('G')
            for part, box in regions.items():
                with self.subTest(size=size, part=part):
                    # Correlation allows for brightness variation in the scan.
                    observed = actual.crop(box).tobytes()
                    reference = expected.crop(box).tobytes()
                    self.assertGreater(correlation(observed, reference), .75)

    def test_emblem_preserves_surrounding_art_and_caption(self):
        face = self.template.copy()
        before = face.copy()
        draw_security_mark(face, self.template)
        difference = ImageChops.difference(before.convert('RGB'), face.convert('RGB'))
        self.assertIsNotNone(difference.getbbox())
        difference.paste(0, (24, 428, 80, 482))
        self.assertIsNone(difference.getbbox())


if __name__ == '__main__':
    unittest.main()
