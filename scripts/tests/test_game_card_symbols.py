"""Run with the same Python environment as render-game-faces.py."""
from pathlib import Path
import sys
import unittest

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from game_card_symbols import evolution_badges, paint_symbols


class GameCardSymbolTests(unittest.TestCase):
    def test_evolution_alternatives_share_a_badge_only_at_the_same_level_and_cost(self):
        rows = [
            {'level': 6, 'cost': 6, 'color': 1}, {'level': 6, 'cost': 6, 'color': 2},
            {'level': 5, 'cost': 6, 'color': 1}, {'level': 6, 'cost': 4, 'color': 2},
        ]
        self.assertEqual(evolution_badges(rows), [(6, 6, [1, 2]), (5, 6, [1]), (6, 4, [2])])

    def test_dp_uses_the_gameplay_value_and_keeps_the_sprite_proportions(self):
        # A stale legacy texture key or a missing one must still produce the
        # same correctly proportioned five-digit DP label on the card face.
        def node(name, scale):
            return {'name': name, 'active': True, 'position': (0, 0, 0), 'scale': scale}

        recipe = {
            'basic': {'type': 1, 'dp': 11000, 'color': []},
            'resources': {'crad_head': '', 'card_type': 1}, 'evolution': [],
            'nodes': [node('render', (1, 1, 1)), node('render_text_bg', (1, 1, 1)),
                      node('dp', (.2, 1, .1)), node('play_cost_bg', (.1, 1, .1))],
        }
        assets = {'Pic_DP_11000': Image.new('RGBA', (40, 10), 'red'),
                  'Bg_Debut_cost_ko': Image.new('RGBA', (10, 10))}
        for legacy in ('Pic_DP_4000', ''):
            with self.subTest(legacy=legacy):
                recipe['full'] = {'card_DP_txt': legacy}
                face = Image.new('RGBA', (100, 100))
                paint_symbols(face, recipe, assets)
                self.assertEqual(face.getbbox(), (30, 45, 70, 55))


if __name__ == '__main__':
    unittest.main()
