"""Export native illustration layers, fonts, text and layout for the web card face."""

import argparse
import json
import os
import re
import tempfile
from collections import defaultdict
from hashlib import sha256
from importlib import import_module
from io import BytesIO
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from game_card_frame import _layout, paint_frame
from game_card_layers import load_card_layers
from game_card_symbols import evolution_badges, has_printed_cost, symbol_layers
from game_card_text import (
    _draw_rich_text,
    _font,
    _reference_ink,
    _rich_words,
    load_card_fonts,
)
from PIL import Image, ImageChops, ImageDraw

cards = import_module('render-game-faces')
game_art = cards.game_art
W, H = 367, 512
# Keep subpixel positions when measuring a glyph or comparing to a thumbnail.
SCALE = 3
LANGUAGES = {'ko': 'KO', 'en': 'EN', 'ja': 'JP', 'zh-Hans': 'CN', 'zh-Hant': 'TW'}
EXTRA_FONTS = re.compile(rb'mainresourcepackage_assets_art_res_fontsubset_game_font1_(?:jp|cn|tw)_game\.bundle')


def save_json(path, data):
    path.parent.mkdir(exist_ok=True, parents=True)
    game_art.atomic_write(path, json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode())


def box(x, y, w, h):
    return {'x': round(x, 3), 'y': round(y, 3), 'w': round(w, 3), 'h': round(h, 3)}


class TextureFiles:
    """Share a native texture even when game bundles use different names for it."""

    def __init__(self, root, installed=None):
        self.root = root
        self.installed = installed
        self.files = set()
        (root / 'textures').mkdir(exist_ok=True, parents=True)

    def store(self, image):
        digest = sha256(f'{image.mode}:{image.size}:'.encode() + image.tobytes()).hexdigest()[:24]
        name = f'textures/{digest}.webp'
        if name not in self.files:
            self.files.add(name)
            if self.installed is None or not (self.installed / name).is_file():
                buffer = BytesIO()
                image.save(buffer, 'WEBP', quality=96, method=4)
                game_art.atomic_write(self.root / name, buffer.getvalue())
        return name


def plate(recipe, nodes, template):
    _, top, effect = _layout(recipe)
    group, mesh, face = (nodes[k] for k in ('render_text_bg', 'lv_bg', 'render'))
    sx = group['scale'][0] * mesh['scale'][0] / face['scale'][0]
    sy = group['scale'][2] * mesh['scale'][2] / face['scale'][2]
    x = group['position'][0] + group['scale'][0] * mesh['position'][0]
    z = group['position'][2] + group['scale'][2] * mesh['position'][2]

    def ink(xy):
        return '#' + bytes(template.getpixel(xy)).hex()

    result = {
        'top': top,
        'effect': effect,
        'title': ink((180, int(top) + 12)),
        'stripe': ink((135, int(top) + 34)),
        'level': ink((39, int(top) + 16)) if recipe['basic']['level'] else None,
        'edge': [],
        'sx': sx,
        'sy': sy,
        'x': round(W * (0.5 - sx / 2 + x / (10 * face['scale'][0])), 3),
        'y': round(H * (0.5 - sy / 2 - z / (10 * face['scale'][2])), 3),
    }
    if effect is not None:
        result['edge'] = [ink((180, round(effect) + n)) for n in (0, 1, 2, 21)]
    if nodes['des_root2']['active'] and not nodes['head']['active']:
        result['seal'] = [
            ink(p)
            for p in [
                (27, 455),
                (31, 455),
                (33, 455),
                (67, 446),
                (36, 446),
                (37, 446),
                (38, 446),
                (51, 459),
                (45, 462),
            ]
        ]
    return result


def labels(recipe, nodes, fonts, background, reference):
    card, text = recipe['basic'], recipe['text']
    details = (0.07013, 0.46514, 0.07560, 0.17388)
    result = []

    def add(key, value, font='ko', ink='white', margin=(0, 0, 0, 0), end=False, compare=False):
        n = nodes.get(key)
        if not value or not n or not n['active']:
            return
        x, _, z = n['position']
        sx, sy, _ = n['scale']
        width = n['size'][0]
        left, top, right, bottom = margin
        x += ((width / 2 - right) if end else (left - right) / 2) * sx
        z += (bottom - top) * sy / 2
        max_w = (width - left - right) * sx * W / 2.42
        size = max(1, round((n['fontSize'] or 1.3) * sy * W * SCALE / 24.2))
        source = fonts[font]
        face = _font(source, size)
        while size > 1 and face.getlength(value) > max_w * SCALE:
            size -= 1
            face = _font(source, size)
        ascent, descent = face.getmetrics()
        pos = ((0.5 + x / 2.42) * W * SCALE, (0.5 - z / 3.33) * H * SCALE + (ascent - descent) / 2)
        anchor = 'rs' if end else 'ms'
        stroke = 0
        if compare:
            bounds = ImageDraw.Draw(background).textbbox(pos, value, font=face, anchor=anchor)
            ink, stroke = _reference_ink(
                background, reference, bounds, pos, value, face, anchor, ink, key == 'card_type2'
            )
        item = {
            'key': key,
            'text': value,
            'x': round(pos[0] / SCALE, 3),
            'y': round(pos[1] / SCALE, 3),
            'size': round(size / SCALE, 3),
            'align': 'end' if end else 'middle',
            'font': font,
            'fill': ink,
            'maxWidth': round(max_w, 3),
            'width': round(face.getlength(value) / SCALE, 3),
        }
        if stroke:
            item.update(
                stroke='black' if ink == 'white' else 'white', strokeWidth=round(2 * stroke / SCALE, 3)
            )
        result.append(item)

    types = ('DIGIMON', 'TAMER', 'OPTION', 'DIGITAMA')
    add('card_type2', text['typeLabel'] or types[card['type'] - 1], ink='black', margin=details, compare=True)
    add('rolename', text['name'], margin=(0.54124, 0.52211, 0.57254, 0.22563), compare=True)
    add('card_id', card['number'], margin=details, end=True, compare=True)
    add('card_type', text['traits'], margin=details, end=True, compare=True)
    add('txt_lv', f'Lv.{card["level"]}', font='level', compare=True)
    if card['type'] != 4:
        add('txt_cost', str(card['cost']), font='cost')
    for i, (lv, cost, colors) in enumerate(evolution_badges(recipe['evolution']), 1):
        ink = 'black' if colors[0] in (3, 7) else 'white'
        add(f'evo{i}_cost', str(cost), 'cost', ink)
        add(f'evo{i}_con_lv', f'Lv.{lv}', ink=ink)
    return result


def fitted_label(key, value, bounds, source, family, ink, outline=None, stroke_width=0):
    """Use the measured ink box on the original sprite, with live glyphs at that location."""
    x, y, width, height = bounds
    face = _font(source, 1000)
    _, top, _, bottom = face.getbbox(value, anchor='ls')
    size = height * 1000 / (bottom - top)
    result = {
        'key': key,
        'text': value,
        'x': round(x + width / 2, 3),
        'y': round(y - top * size / 1000, 3),
        'size': round(size, 3),
        'fill': ink,
        'align': 'middle',
        'font': family,
        'width': round(width, 3),
        'maxWidth': round(width, 3),
    }
    if outline:
        result.update(stroke=outline, strokeWidth=round(stroke_width, 3))
    return result


def dp_labels(dp, texture, pos, fonts):
    # Each native DP sprite has the large thousands on the left and the small
    # DP/000 block on the right. Measure the dark glyphs without their white rim.
    mask = ImageChops.multiply(
        texture.convert('L').point(lambda x: 255 if x < 80 else 0),
        texture.getchannel('A').point(lambda x: 255 if x > 150 else 0),
    )
    width, height = texture.size
    split = width - 82
    result = []
    for key, value, area in [
        ('dp_thousands', str(dp // 1000), (0, 0, split, height)),
        ('dp_unit', 'DP', (split, 0, width, 36)),
        ('dp_remainder', f'{dp % 1000:03}', (split, 36, width, height)),
    ]:
        x, y, r, b = mask.crop(area).getbbox()
        sx, sy = pos['w'] / width, pos['h'] / height
        bounds = (pos['x'] + (area[0] + x) * sx, pos['y'] + (area[1] + y) * sy, (r - x) * sx, (b - y) * sy)
        result.append(fitted_label(key, value, bounds, fonts['cost'], 'cost', '#231b18', 'white', sy * 7))
    return result


def special_plate(recipe, textures, fonts, files):
    # The retro BT1-114 printing localizes these four lines inside a single
    # transparent plate. Preserve its metal and gold surrounds as artwork.
    im = textures.get('BG_Special_card_02_ko').crop((0, 0, W, round(H * 0.45)))

    def clear_band(rect, sample_x):
        x, y, r, b = rect
        im.paste(im.crop((sample_x, y, sample_x + 1, b)).resize((r - x, b - y)), (x, y))

    clear_band((36, 33, 75, 73), 35)
    clear_band((94, 46, 260, 62), 92)
    clear_band((37, 81, 76, 95), 34)
    level, cost, colors = evolution_badges(recipe['evolution'])[0]
    color = ('레드', '블루', '옐로', '그린', '블랙', '퍼플', '화이트')[colors[0] - 1]
    values = [
        ('retro_cost_name', '등장코스트', (36, 34, 39, 7.5), 'ko', '#4d3414'),
        ('retro_cost', str(recipe['basic']['cost']), (46, 44, 19, 27), 'cost', '#231b18'),
        (
            'retro_condition',
            f'진화조건 : {color}인 Lv.{level}에서 코스트 {cost} 지불한다',
            (95, 49, 163, 9),
            'ko',
            '#221918',
        ),
        ('retro_form', recipe['text']['traits'].split(' | ')[0], (39, 82, 32, 11), 'ko', 'white'),
    ]
    return (
        {'src': files.store(im), **box(0, 0, *im.size)},
        [fitted_label(k, s, b, fonts[f], f, ink) for k, s, b, f, ink in values],
    )


def runs(text):
    parts = []
    for word, mark in _rich_words(text):
        if not mark and parts and 'mark' not in parts[-1]:
            parts[-1]['text'] += word
        else:
            part = {'text': word}
            if mark:
                part['mark'] = mark
            parts.append(part)
    return parts


def effect_rules(recipe, nodes, background, reference, fonts, min_x):
    result = []
    rules = recipe['text']['rules']
    for kind, root_key, key, raw, override in (
        ('main', 'des_root', 'des1', rules['des1'], 'ko_size'),
        ('rule', 'rule', 'rule_des1', rules['desc_rule'], None),
        ('lower', 'des_root2', 'des2', rules['des2'] or '-', 'ko_size_bottom'),
    ):
        root, n = nodes.get(root_key), nodes.get(key)
        if not raw:
            continue
        if not root or not root['active'] or not n or not n['active']:
            if rules[key]:
                raise ValueError(f'{recipe["basic"]["number"]}: 효과 영역을 찾을 수 없습니다: {key}')
            continue
        sx, _, sz = root['scale']
        dw, dh = n['size']
        nx, _, nz = n['position']
        x = W * (0.5 + (root['position'][0] + (nx - dw / 2) * sx) / 2.42)
        y = H * (0.5 - (root['position'][2] + (nz + dh / 2) * sz) / 3.33)
        w, h = dw * sx * W / 2.42, dh * sz * H / 3.33
        if kind == 'lower':
            left = max(x, min_x)
            w, x = x + w - left, left
        if kind == 'rule':
            size, fill, stroke = h * 0.88, 'white', None
        else:
            size = ((recipe['fontOverrides'] or {}).get(override) or 0.9) * sz * H / (3.33 * 9.6)
            fill, stroke = _draw_rich_text(
                background,
                raw,
                tuple(v * SCALE for v in (x, y, w, h)),
                fonts,
                round(size * SCALE),
                reference=reference,
                ink_only=True,
            )
        item = dict(kind=kind, **box(x, y, w, h), size=round(size, 3), fill=fill, runs=runs(raw))
        if stroke:
            item['stroke'] = stroke
        result.append(item)
    return result


def web_face(recipe, reference, textures, fonts, files):
    layers = cards.source_art_layers(recipe, textures, reference)
    if not layers or recipe['text']['specialEvolution']:
        return None
    base = cards.composite(layers)
    if not cards.native_art_matches(base, reference):
        return None
    nodes = {n['name']: n for n in recipe['nodes']}
    canvas_size = (W * SCALE, H * SCALE)
    # Plate material and text ink are sampled against the finished game's face.
    # The comparison canvas is discarded. Only original layers are written.
    background = base.resize(canvas_size, cards.RESAMPLE)
    template = paint_frame(background, recipe, reference, textures)
    frame = plate(recipe, nodes, template)
    text = labels(recipe, nodes, fonts, background, reference)
    symbols = [{'src': files.store(layer), **box(0, 0, W, H)} for layer in layers[1:]]
    if has_printed_cost(recipe):
        symbol, live_labels = special_plate(recipe, textures, fonts, files)
        symbols.append(symbol)
        text.extend(live_labels)
    for node, name, texture, (cx, cy), (w, h), rotation in symbol_layers(canvas_size, recipe, textures):
        pos = box((cx - w / 2) / SCALE, (cy - h / 2) / SCALE, w / SCALE, h / SCALE)
        if node == 'dp':
            text.extend(dp_labels(recipe['basic']['dp'], texture, pos, fonts))
            continue
        symbol = {'src': files.store(texture), **pos}
        if rotation:
            symbol['angle'] = rotation
        symbols.append(symbol)
    face = {
        'art': files.store(layers[0]),
        'symbols': symbols,
        'frame': frame,
        'labels': text,
        'color': recipe['basic']['color'][0],
    }
    min_x = 83
    if nodes['head']['active'] and nodes['des_root2']['active']:
        head = nodes['head']
        cx = W * (0.5 + head['position'][0] / 2.42)
        cy = H * (0.5 - head['position'][2] / 3.33)
        w, h = head['scale'][0] * W * 10 / 2.42, head['scale'][2] * H * 10 / 3.33
        texture = textures.get(recipe['resources']['crad_head'])
        if texture is None:
            raise ValueError('진화원 이미지가 없습니다.')
        face['portrait'] = {'src': files.store(texture), **box(cx - w / 2, cy - h / 2, w, h)}
        min_x = cx + w / 2 + 1.4 + 6
    face['rules'] = effect_rules(recipe, nodes, background, reference, fonts, min_x)
    return face


def save_font(directory, key, source, chars):
    font = TTFont(BytesIO(source), recalcTimestamp=False)
    options = subset.Options()
    options.name_IDs = ['*']
    sub = subset.Subsetter(options=options)
    sub.populate(text=''.join(sorted(chars)))
    sub.subset(font)
    font.flavor = 'woff2'
    buffer = BytesIO()
    font.save(buffer)
    game_art.atomic_write(directory / f'{key}.woff2', buffer.getvalue())


def write_fonts(root, sources, used):
    directory = root / 'fonts'
    directory.mkdir(exist_ok=True)
    chars = set(used)
    chars.update(chr(c) for c in range(32, 127))
    chars.update('가진화원효과Security Effect')
    for key in ('ko', 'level', 'cost'):
        save_font(directory, key, sources[key], chars)
    face = _font(sources['ko'], 1000)
    advance_chars = {c for c in chars if c == '가' or not ('가' <= c <= '힣')}
    save_json(
        directory / 'ko-advances.json',
        {c: face.getlength(c) / 1000 for c in sorted(advance_chars) if c not in ('\n', '\u200b')},
    )


def write_localizations(stage, registry, db, textures, fonts, files):
    used = {language: set() for language in LANGUAGES}

    def record(printing):
        card = db.basic[int(printing['id'])]
        result = {}
        for language, column in LANGUAGES.items():
            text = db.localized_text(card, column)
            name = re.sub(r'<size=\d+%>|</size>', '', text['name'])
            if not name:
                continue
            parts = {kind: runs(text['rules'][field]) for kind, field in
                     (('main', 'des1'), ('rule', 'desc_rule'), ('lower', 'des2')) if text['rules'][field]}
            result[language] = dict(name=name, traits=text['traits'], typeLabel=text['typeLabel'],
                                    rules=parts, lowerKind='inherited' if card['skill2'] else 'security')
            used[language].update(name + text['traits'] + text['typeLabel'])
            for section in parts.values():
                for part in section:
                    used[language].update(part['text'])
        return result

    records, variants, retro = {}, {}, None
    for number, printings in registry.items():
        base = record(printings[0])
        records[number] = base
        for printing in printings:
            localized = record(printing)
            if localized != base:
                variants[printing['id']] = localized
            if retro is None:
                recipe = db.printing(printing['id'])
                if has_printed_cost(recipe):
                    retro = special_plate(recipe, textures, fonts, files)[0]['src']

    def localized_texture(name, suffix, *, crop=False):
        texture = textures.get(name + suffix)
        if texture is None:
            raise ValueError(f'카드 언어 이미지 없음: {name}{suffix}')
        return files.store(texture.crop((0, 0, W, round(H * .45))) if crop else texture)

    symbols = {}
    suffixes = {'en': '_en', 'ja': '_jp', 'zh-Hans': '', 'zh-Hant': '_jp'}
    for name in ('Bg_Debut_cost', 'Bg_use_cost', 'Bg_Evolutionary_cost'):
        base = localized_texture(name, '_ko')
        symbols[base] = {language: localized_texture(name, suffix) for language, suffix in suffixes.items()}
    if retro:
        symbols[retro] = {language: localized_texture('BG_Special_card_02', suffix, crop=True)
                          for language, suffix in suffixes.items()}
    ui = {}
    for language, column in LANGUAGES.items():
        ui[language] = {
            'playCost': db.locales['UIbattlefield_02'][column],
            'useCost': db.locales['UIbattlefield_01'][column],
            'evolutionCost': db.locales['UIBattleField1'][column],
            'colors': {color: db.locales[f'UIbattlefield_{40 + i}'][column]
                       for i, color in enumerate(('Black', 'Blue', 'Green', 'Purple', 'Red', 'Yellow', 'White'))},
        }
    save_json(stage / 'localizations.json', dict(cards=records, printings=variants, symbols=symbols, ui=ui))

    directory = stage / 'fonts'
    directory.mkdir(exist_ok=True)
    captions = {'en': 'Inherited Effect Security Effect', 'ja': '進化元効果 セキュリティ効果',
                'zh-Hans': '进化源效果 安防效果', 'zh-Hant': '進化源効果 安全效果'}
    advances = {}
    for language in suffixes:
        source = fonts['ko' if language == 'en' else language]
        chars = used[language] | set(captions[language]) | {chr(c) for c in range(32, 127)}
        chars -= {'\n', '\r', '\u200b'}
        save_font(directory, language, source, chars)
        font = _font(source, 1000)
        cmap = TTFont(BytesIO(source)).getBestCmap()
        advances[language] = {c: font.getlength(c) / 1000 for c in sorted(chars) if ord(c) in cmap}
    save_json(directory / 'localized-advances.json', advances)


def build(manifest, bundles, stage, output, *, localizations_only=False):
    (digest,) = game_art.korean_bundles(manifest, game_art.TEXT_DB).values()
    db = load_card_layers(bundles / digest[:2] / digest / '__data')
    textures = cards.Textures(manifest, bundles)
    fonts = load_card_fonts(manifest, bundles, localized=True)
    files = TextureFiles(stage, output)
    registry = json.loads((cards.DATA / 'game-card-display/printings.json').read_text())
    write_localizations(stage, registry, db, textures, fonts, files)
    if localizations_only:
        install(stage, output, ('textures', 'fonts', 'localizations.json'))
        print(f'게임 언어 자료 {len(registry)}종, {len(LANGUAGES)}개 언어')
        return
    by_set = defaultdict(dict)
    index, used = {}, set()
    for card, printings in registry.items():
        group = card.split('-')[0]
        for entry in printings:
            if not entry.get('image') or entry.get('faceReference'):
                continue
            pid = entry['id']
            recipe = db.printing(pid)
            if game_art.canonical(recipe['basic']['number']) != card:
                raise ValueError(f'카드 번호와 가공 불일치: {pid}, {card}')
            with Image.open(cards.DATA / entry['image']) as image:
                reference = image.convert('RGBA')
            face = web_face(recipe, reference, textures, fonts, files)
            if face is None:
                print('재구성 자료 미확인:', pid, flush=True)
                continue
            by_set[group][pid] = face
            index[pid] = group
            for label in face['labels']:
                used.update(label['text'])
            for rule in face['rules']:
                for run in rule['runs']:
                    used.update(run['text'])
    previous = output / 'index.json'
    if previous.exists():
        registered = {entry['id'] for rows in registry.values() for entry in rows}
        missing = (set(json.loads(previous.read_text())) & registered) - set(index)
        if missing:
            raise ValueError('기존 가공의 소스가 누락되어 갱신을 중단합니다: ' + ', '.join(sorted(missing)))
    if not index:
        raise ValueError('재구성할 카드 소스를 찾지 못했습니다.')
    for group, faces in by_set.items():
        save_json(stage / 'recipes' / f'{group}.json', faces)
    write_fonts(stage, fonts, used)
    save_json(stage / 'index.json', index)
    # All fallible extraction and font subsetting finishes before replacing live
    # records. Content-addressed textures arrive first, then recipes and index.
    install(stage, output, ('textures', 'fonts', 'recipes', 'localizations.json', 'index.json'))
    for path in (output / 'textures').glob('*.webp'):
        if path.relative_to(output).as_posix() not in files.files:
            path.unlink()
    for path in (output / 'recipes').glob('*.json'):
        if path.stem not in by_set:
            path.unlink()
    print(f'웹 카드 소스 가공 {len(index)}종, 공유 텍스처 {len(files.files)}개, 카드 세트 {len(by_set)}개')


def install(stage, output, entries):
    for name in entries:
        source = stage / name
        target = output / name
        if source.is_dir():
            target.mkdir(parents=True, exist_ok=True)
            for path in sorted(source.iterdir()):
                os.replace(path, target / path.name)
        else:
            os.replace(source, target)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest', type=Path)
    parser.add_argument('--bundles', type=Path)
    parser.add_argument('--serial')
    parser.add_argument('--output', type=Path, default=cards.DATA / 'game-card-web')
    parser.add_argument('--localizations-only', action='store_true')
    args = parser.parse_args()
    if bool(args.manifest) != bool(args.bundles) or (args.serial and args.manifest):
        parser.error('기기 또는 매니페스트와 번들 폴더를 지정하세요.')
    with tempfile.TemporaryDirectory() as tmp:
        if args.manifest:
            manifest, bundles = args.manifest.read_bytes(), args.bundles
        else:
            manifest, bundles = game_art.from_device(
                args.serial,
                'adb',
                tmp,
                (cards.ART_BUNDLES, game_art.TEXT_DB, cards.FONTS, EXTRA_FONTS, cards.PREFAB, cards.ATLASES),
            )
        with (
            game_art.locked_output(args.output),
            tempfile.TemporaryDirectory(dir=args.output.parent) as stage,
        ):
            build(manifest, bundles, Path(stage), args.output, localizations_only=args.localizations_only)


if __name__ == '__main__':
    main()
