"""Read the game's per-print card face resources and local-space Unity layout."""
import base64
import gzip
import json

from game_effects import _read_table


def _nodes(entries):
    nodes = []
    for entry in entries:
        transform = [float(value) for value in entry['Transform'].split('_')]
        if len(transform) != 9:
            raise ValueError('게임 카드 레이어의 변환 좌표를 확인할 수 없습니다.')
        size = entry.get('sizeDelta')
        nodes.append({
            'name': entry['name'],
            'active': entry['activeSelf'],
            'position': transform[:3],
            'rotation': transform[3:6],
            'scale': transform[6:],
            'size': [float(value) for value in size.split('_')] if size else None,
            'fontSize': float(entry['fontSize']) if entry['fontSize'] else None,
        })
    # Several child nodes share a name. Preserve the prefab traversal order.
    return nodes


class CardLayers:
    def __init__(self, container):
        def index(table):
            return {row['id']: row for row in _read_table(container, table)}

        self.basic = index('card_basic')
        self.resources = index('card_layer_res')
        self.materials = index('card_layer_material')
        self.full = index('card_layer_full')
        self.fonts = index('card_layer_res_font')
        self.raw_styles = {
            row['id']: json.loads(gzip.decompress(base64.b64decode(row['card_inf'], validate=True)))
            for row in _read_table(container, 'card_layer_style')
        }
        self.styles = {key: _nodes(nodes) for key, nodes in self.raw_styles.items()}
        self.locales = index('language_cfg')
        self.skills = {row['skillid']: row for row in _read_table(container, 'card_skill')}
        self.special_evolution = index('card_special_evo_condition')
        self.evolution = {}
        for row in _read_table(container, 'card_evo_condition'):
            self.evolution.setdefault(row['id'], []).append(row)

    def localized_text(self, card, language):
        """Keep the game's timing marks, colors and explicit line breaks for rendering."""
        def lookup(key):
            return self.locales[key][language]

        regions = {'des1': [], 'des2': [], 'desc_rule': []}
        for field in ('skill1', 'skill2', 'rule'):
            for skill_id in card[field]:
                key = self.skills[skill_id]['skill_desc']
                text = lookup(key)
                if text.strip() in ('', '-', '–', '—'):
                    continue
                if field == 'rule':
                    target = 'desc_rule'
                # The first Korean timing chip identifies the game's lower security box.
                elif field == 'skill2' or '시큐리티</color>' in self.locales[key]['KO'].split('</mark>', 1)[0]:
                    target = 'des2'
                else:
                    target = 'des1'
                regions[target].append(text)
        evo = self.special_evolution.get(card['specialevolutionid'])
        traits = [lookup(f'digimon_type_{key}')
                  for key in (card['form'], card['state']) if key]
        mold = [lookup(f'digimon_type_{key}') for key in card['mold'] if key]
        if mold:
            traits.append('/'.join(mold))
        return {
            'name': lookup(card['name']),
            'traits': ' | '.join(traits),
            'typeLabel': self.locales.get(f'UIbattlefield_{401 + card["type"]}', {}).get(language, ''),
            'rules': {key: '\n'.join(lines) for key, lines in regions.items()},
            'specialEvolution': lookup(evo['desc']) if evo else '',
        }

    def printing(self, print_id):
        """Use the game's numeric print ID (including foil and alternate prints)."""
        print_id = int(print_id)
        resources = self.resources[print_id]
        card = self.basic[print_id]
        return {
            'basic': card,
            'resources': resources,
            'full': self.full.get(print_id),
            'materials': {key: self.materials.get(resources[key]) if resources[key] else None
                          for key in ('card_main', 'card_frame', 'card_bf_main', 'bf_frame')},
            'nodes': self.styles.get(resources['card_type'], []),
            'styleNodes': self.raw_styles.get(resources['card_type'], []),
            'fontOverrides': self.fonts.get(print_id),
            'text': self.localized_text(card, 'KO'),
            'evolution': self.evolution.get(card['evolutionid'], []),
        }

    def add_shared_face_references(self, printings):
        """Share a confirmed face recipe without adding a false scan reference."""
        def except_fields(row, fields):
            return {key: value for key, value in row.items() if key not in fields}

        def same_face(left, right):
            if left not in self.resources or right not in self.resources:
                return False
            resources = self.resources[left]
            if (resources['card_type'] not in self.styles or
                    not self.materials.get(resources['card_main'])):
                return False
            # Retain every face characteristic, including foil/alternate flags,
            # colors, names, numbers, effects, layer IDs and font overrides.
            for table, excluded in (
                (self.resources, {'id', 'card_small'}),
                (self.basic, {'id', 'rare_mapping', 'exchange_group',
                              'compose_item_num', 'decompose_item_num'}),
                (self.fonts, {'id'}),
            ):
                if except_fields(table.get(left, {}), excluded) != except_fields(table.get(right, {}), excluded):
                    return False
            if left in self.full and right in self.full:
                return except_fields(self.full[left], {'id'}) == except_fields(self.full[right], {'id'})
            return True

        for entries in printings.values():
            for entry in entries:
                if entry.get('image'):
                    continue
                matches = [other for other in entries if other.get('image') and
                           other['kind'] == entry['kind'] and same_face(int(entry['id']), int(other['id']))]
                if len(matches) == 1:
                    entry['faceReference'] = matches[0]['id']


def load_card_layers(bundle_path):
    import UnityPy
    return CardLayers(UnityPy.load(str(bundle_path)).container)
