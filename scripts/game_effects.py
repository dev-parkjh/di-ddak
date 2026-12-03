"""Read Korean card rules from the game's locally cached localization tables."""
import html
import re
import struct


class TableReader:
    """Reader for the DC v1 data tables used in the local TextAsset bundle."""

    def __init__(self, data):
        if not data.startswith(b'DC\x01') or len(data) > 64 * 1024 * 1024:
            raise ValueError('지원하는 게임 테이블 형식이 아닙니다.')
        self.data = data
        self.pos = 3

    def integer(self):
        value = 0
        for shift in range(0, 64, 7):
            if self.pos >= len(self.data):
                break
            byte = self.data[self.pos]
            self.pos += 1
            value |= (byte & 127) << shift
            if byte < 128:
                return (value >> 1) ^ -(value & 1)
        raise ValueError('게임 테이블의 정수 필드가 잘렸습니다.')

    def count(self, maximum):
        value = self.integer()
        if not 0 <= value <= maximum:
            raise ValueError('게임 테이블의 항목 개수를 읽을 수 없습니다.')
        return value

    def string(self):
        size = self.count(len(self.data) - self.pos)
        end = self.pos + size
        if end > len(self.data):
            raise ValueError('게임 테이블의 문자열이 잘렸습니다.')
        value = self.data[self.pos:end].decode('utf-8')
        self.pos = end
        return value

    def value(self, descriptor):
        kind, marker, _ = descriptor.partition('#')
        array = kind.endswith('[]')
        base = kind.removesuffix('[]')
        if base not in ('string', 'int', 'float'):
            raise ValueError('지원하지 않는 게임 테이블 열 형식입니다.')
        # string#... is an enum reference, serialized as a numeric index.
        read = self.string if base == 'string' and not marker else self.integer
        if base == 'float':
            read = self.floating
        return [read() for _ in range(self.count(10000))] if array else read()

    def floating(self):
        # DC's "float" fields are little-endian IEEE 754 doubles.
        if self.pos + 8 > len(self.data):
            raise ValueError('게임 테이블의 실수 필드가 잘렸습니다.')
        value = struct.unpack_from('<d', self.data, self.pos)[0]
        self.pos += 8
        return value

    def rows(self):
        schemas = [[(self.string(), self.string()) for _ in range(self.count(256))]
                   for _ in range(self.count(64))]
        remaining = self.count(200000)
        while remaining:
            fields = schemas[self.count(len(schemas) - 1)]
            size = self.count(remaining)
            if not size:
                raise ValueError('게임 테이블 블록이 비어 있습니다.')
            for _ in range(size):
                yield {name: self.value(kind) for name, kind in fields}
            remaining -= size
        if self.pos != len(self.data):
            raise ValueError('게임 테이블 끝을 확인할 수 없습니다.')


def _canonical(number):
    match = re.fullmatch(r'(BD|SD)(\d+)-(\d+)', number)
    if not match:
        return number
    family, set_no, index = match.groups()
    return f'{family}{int(set_no)}-{int(index):0{3 if family == "BD" else 2}d}'


def _plain_text(text):
    # The invisible 'a' characters are layout padding around colored timing chips.
    text = re.sub(r'<alpha=#00>\s*a\s*<alpha=#ff>', '', text, flags=re.I)
    text = re.sub(r'<br\s*/?>', '\n', text, flags=re.I)
    text = re.sub(r'<mark=#[\da-f]+>', '【', text, flags=re.I).replace('</mark>', '】')
    text = re.sub(r'</?(?:nobr|i|b|color(?:=#[\da-f]+)?)>', '', text, flags=re.I)
    if re.search(r'<[^>]*>', text):
        # An unknown sprite or markup could carry a rule. Prefer the public fallback.
        return None
    text = re.sub(r'】(?=[\w【「])', '】 ', html.unescape(text))
    return '\n'.join(re.sub(r'[^\S\n]+', ' ', line).strip() for line in text.splitlines()).strip()


def _sections(card, skills, locales):
    labels = ('카드 효과', '진화원 효과', '시큐리티 효과')
    sections = {label: [] for label in labels}
    for field in ('skill1', 'skill2', 'rule'):
        for skill_id in card[field]:
            skill = skills.get(skill_id)
            if skill is None or skill['skill_desc'] not in locales:
                return None
            text = _plain_text(locales[skill['skill_desc']])
            if text is None:
                return None
            if not text:
                # Name-matching exceptions are language-specific. Their KO column
                # is intentionally blank when only another language has an exception.
                if field == 'rule' and skill['type'] == 5 and skill['skill_desc'].startswith('name_desc_'):
                    continue
                return None
            if text in ('-', '–', '—'):
                continue
            if field == 'skill2':
                section = '진화원 효과'
            elif text.startswith('【시큐리티】'):
                section = '시큐리티 효과'
                text = text.removeprefix('【시큐리티】').strip()
                if not text:
                    return None
            else:
                section = '카드 효과'
            sections[section].append(text)
    return [{'label': label, 'text': '\n'.join(lines)} for label, lines in sections.items() if lines]


def _read_table(container, name):
    matches = [obj for path, obj in container.items()
               if path.rsplit('/', 1)[-1] == name + '.bytes' and obj.type.name == 'TextAsset']
    if len(matches) != 1:
        raise ValueError('게임 카드 테이블을 확인할 수 없습니다: ' + name)
    data = matches[0].read().m_Script
    if isinstance(data, str):
        data = data.encode('utf-8', 'surrogateescape')
    return TableReader(data).rows()


# Surface appearance is independent of the Korean finish name. Both gloss and
# spectrum can be labeled Shine, while alternate illustrations can use gloss.
FOIL_SURFACES = {1: 'gloss', 2: 'spectrum', 3: 'prism'}


def printing_finish(row):
    # card_basic processing flags and the Korean Card Details terminology.
    parallel = {1: '패러렐', 10: '디럭스 패러렐', 11: '프리미엄 패러렐'}
    if row['alter_card'] == 99:
        return '샤인+'
    return parallel.get(row['alter_card']) or ('샤인' if row['foil_card'] in (1, 2) else None)


def read_card_display(bundle_path, known_ids):
    import UnityPy
    container = UnityPy.load(str(bundle_path)).container
    colors = {1: 'Red', 2: 'Blue', 3: 'Yellow', 4: 'Green', 5: 'Black', 6: 'Purple', 7: 'White'}
    types = {1: 'Digimon', 2: 'Tamer', 3: 'Option', 4: 'Digi-Egg'}
    bases = {}
    printings = {}
    known = set(known_ids)
    for row in _read_table(container, 'card_basic'):
        card = _canonical(row['number'])
        # Some unused alternate records have a display ID but no rarity.
        if card not in known or not row['showid'] or row['rare_mapping'] == 42 or not row['rare']:
            continue
        kind = ('promo' if row['alter_card'] == 99 else 'alternate' if row['alter_card']
                else 'foil' if row['foil_card'] else 'base')
        printings.setdefault(card, []).append({
            'id': str(row['id']), 'kind': kind, 'rarity': row['rare'],
            **({'surface': FOIL_SURFACES[row['foil_card']]}
               if row['foil_card'] in FOIL_SURFACES else {}),
            **({'finishPack': row['source_id'].removeprefix('source_name_')}
               if kind == 'promo' and row['source_id'].startswith('source_name_BD-') else {}),
            **({'finish': finish} if (finish := printing_finish(row)) else {}),
        })
        if kind == 'base' and (card not in bases or row['id'] < bases[card]['id']):
            bases[card] = row
    names = {row['name'] for row in bases.values()}
    localized = {row['id']: row['KO'] for row in _read_table(container, 'language_cfg') if row['id'] in names}
    evolution = {}
    for row in _read_table(container, 'card_evo_condition'):
        entry = {'color': colors[row['color']], 'level': row['level'], 'cost': row['cost']}
        evolution.setdefault(row['id'], []).append(entry)
    display = {}
    for card, row in bases.items():
        record = {
            'name': localized.get(row['name'], '').strip(),
            'type': types[row['type']],
            'colors': [colors[color] for color in row['color']],
            'rarity': row['rare'],
            'level': row['level'] or None,
            'cost': row['cost'] if row['type'] != 4 else None,
            'dp': row['dp'] if row['type'] == 1 else None,
            'evolution': evolution.get(row['evolutionid'], [])
        }
        display[card] = record
    order = ('base', 'foil', 'alternate', 'promo')
    for entries in printings.values():
        entries.sort(key=lambda entry: (order.index(entry['kind']), int(entry['id'])))
    return display, printings


def read_effects(bundle_path, known_ids):
    """Return confirmed KO sections keyed by canonical game card number.

    An empty section list is a confirmed local card with no Korean rules.
    Missing references and unknown display markup leave the card out.
    """
    import UnityPy
    container = UnityPy.load(str(bundle_path)).container

    skills = {row['skillid']: row for row in _read_table(container, 'card_skill')}
    locales = {row['id']: row['KO'] for row in _read_table(container, 'language_cfg')}
    cards = {}
    known_ids = set(known_ids)
    for row in _read_table(container, 'card_basic'):
        number = _canonical(row['number'])
        if number in known_ids and (number not in cards or row['id'] < cards[number]['id']):
            # The base printing has the lowest numeric print ID. Alternate and
            # later product prints of the same card number can have extra notes.
            cards[number] = row
    result = {}
    for number, card in cards.items():
        sections = _sections(card, skills, locales)
        if sections is not None:
            result[number] = sections
    return result
