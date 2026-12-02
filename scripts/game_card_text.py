"""Typeset a static Korean card face from its game layout and embedded fonts."""

import io
import re
from functools import lru_cache
from math import ceil, floor

from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageStat, ImageFilter

from game_card_panels import draw_rule_badge
from game_security_mark import draw_security_mark
from game_card_symbols import evolution_badges


def load_card_fonts(manifest, bundles, *, localized=False):
    import UnityPy

    fonts = {}
    specs = [
        ('ko', 'res_fontsubset_game_font1_ko_game', 'font1_ko_game'),
        ('level', 'font', 'font_lv'),
        ('cost', 'res_fontsubset_game_font3_cn_game', 'font3_cn_game'),
    ]
    if localized:
        specs.extend((language, f'res_fontsubset_game_font1_{suffix}_game', f'font1_{suffix}_game')
                     for language, suffix in (('ja', 'jp'), ('zh-Hans', 'cn'), ('zh-Hant', 'tw')))
    for key, bundle, name in specs:
        match = re.search(rb'mainresourcepackage_assets_art_' + bundle.encode() + rb'\.bundle', manifest)
        if match is None:
            raise ValueError(f'카드 글꼴 번들을 찾지 못했습니다: {name}')
        digest = manifest[match.end() + 4:match.end() + 20].hex()
        environment = UnityPy.load(str(bundles / digest[:2] / digest / '__data'))
        for obj in environment.objects:
            if obj.type.name == 'Font':
                data = obj.read()
                if data.m_Name == name:
                    fonts[key] = bytes(data.m_FontData)
                    break
        if key not in fonts:
            raise ValueError(f'게임 글꼴을 찾지 못했습니다: {name}')
    return fonts


@lru_cache(maxsize=128)
def _font(source, size):
    return ImageFont.truetype(io.BytesIO(source), max(1, size), layout_engine=ImageFont.Layout.BASIC)


def _transform(node):
    return [float(value) for value in node['Transform'].split('_')]


def _rich_words(text):
    """Keep TMP timing chips together and preserve visible spacing around them."""
    text = re.sub(r'<alpha=#00>\s*a\s*<alpha=#ff>', '\u200b', text, flags=re.I)
    text = re.sub(r'</?(?:nobr|color(?:=#[a-f0-9]+)?|b|i)>', '', text, flags=re.I)
    text = re.sub(r'<br\s*/?>', '\n', text, flags=re.I)
    for part in re.split(r'(<mark=#[a-fA-F0-9]+>.*?</mark>)', text, flags=re.S):
        chip = re.fullmatch(r'<mark=#([a-fA-F0-9]+)>(.*?)</mark>', part, flags=re.S)
        if chip:
            yield chip[2], chip[1]
        else:
            if '<' in part or '>' in part:
                raise ValueError('지원하지 않는 카드 효과 마크업입니다.')
            for token in re.findall(r'[가-힣]|[^가-힣\s\u200b]+|\u200b|[^\S\n]+|\n', part):
                yield token, None


def _wrap(words, font, width):
    lines = [[]]
    used = 0
    for token, mark in words:
        if token == '\n':
            lines.append([])
            used = 0
            continue
        length = font.getlength(token.replace('\u200b', 'a'))
        if used and not token.isspace() and used + length > width:
            lines.append([])
            used = 0
        if not used and (token.isspace() or token == '\u200b'):
            continue
        if length > width:
            return None
        lines[-1].append((token, mark, used, length))
        used += length
    return lines


def _draw_rule(image, text, root, node, origin, unit, fonts, max_size, reference=None, *, min_x=0):
    z_unit = image.height / 3.33
    root_x, _, root_z, _, _, _, sx, _, sz = _transform(root)
    node_x, _, node_z, *_ = _transform(node)
    width, height = map(float, node['sizeDelta'].split('_'))
    x = origin[0] + (root_x + (node_x - width / 2) * sx) * unit
    y = origin[1] - (root_z + (node_z + height / 2) * sz) * z_unit
    width, height = width * sx * unit, height * sz * z_unit
    left = max(x, min_x)
    return _draw_rich_text(image, text, (left, y, x + width - left, height), fonts, round(max_size * sz * z_unit / 9.6),
                           reference=reference)


def _draw_rich_text(image, text, bounds, fonts, max_size, *, ink='white', reference=None, ink_only=False):
    draw = ImageDraw.Draw(image)
    x, y, width, height = bounds
    words = list(_rich_words(text))
    for size in range(max_size, 0, -1):
        font = _font(fonts['ko'], size)
        space = size * 1.34
        lines = _wrap(words, font, width)
        if lines is not None and (len(lines) - 1) * space + size * 1.35 <= height:
            break
    else:
        raise ValueError('카드 효과가 게임의 텍스트 영역을 넘습니다.')
    # The game draws effect text directly over several full-art backgrounds.
    # Separate the plain glyphs so its dark outline never tints the timing chips.
    top = y - size * .08
    mask_box = (floor(x) - 3, floor(top) - 3, ceil(x + width) + 3,
                ceil(y + len(lines) * space + size * .35) + 3)
    glyphs = Image.new('L', (mask_box[2] - mask_box[0], mask_box[3] - mask_box[1]))
    glyph_draw = ImageDraw.Draw(glyphs)
    right = x
    bottom = y
    for line in lines:
        for token, mark, offset, length in line:
            if token.strip() and token != '\u200b':
                right = max(right, x + offset + length)
                bottom = max(bottom, y + size * 1.35)
            if mark and not ink_only:
                draw_rule_badge(image, x + offset, y - size * .08, length, size * 1.35, mark)
            for word in token.split('\u200b'):
                if word:
                    if mark:
                        if not ink_only:
                            draw.text((x + offset, y + size * .96), word, font=font, fill='white', anchor='ls')
                    else:
                        glyph_draw.text((x + offset - mask_box[0], y + size * .96 - mask_box[1]),
                                        word, font=font, fill=255, anchor='ls')
                offset += font.getlength(word) + font.getlength('a')
        y += space
    if glyphs.getbbox():
        body = image.crop(mask_box)
        if reference is not None:
            luminance = body.convert('L')
            tone = ImageStat.Stat(luminance, glyphs)
            dilation = max(1, round(size * .12))
            outline = glyphs.filter(ImageFilter.MaxFilter(dilation * 2 + 1))
            # Choose between the game's solid panel ink and outlined full-art
            # treatment at the resolution of this printing's reference. On busy
            # art, white unoutlined strokes become indistinguishable from highlights.
            textured = tone.stddev[0] >= 18
            if textured:
                candidates = [('white', 'black'), ('black', 'white')]
            else:
                candidates = [('white' if tone.median[0] < 150 else 'black', None)]
            sx, sy = reference.width / image.width, reference.height / image.height
            lo_box = tuple(round(v * scale) for v, scale in zip(mask_box, (sx, sy, sx, sy)))
            sample = reference.crop(lo_box).convert('L')
            def render(style):
                fill, edge = style
                layer = body.copy()
                if edge:
                    layer.paste(edge, (0, 0, *layer.size), outline)
                layer.paste(fill, (0, 0, *layer.size), glyphs)
                return layer
            def error(layer):
                reduced = layer.convert('L').resize(sample.size, Image.Resampling.LANCZOS)
                return ImageStat.Stat(ImageChops.difference(reduced, sample)).mean[0]
            best = min(candidates, key=lambda style: error(render(style)))
            if ink_only:
                return best
            image.paste(render(best), mask_box[:2])
        else:
            image.paste(ink, mask_box, glyphs)
    if ink_only:
        return ink, None
    return (floor(x), floor(top), ceil(right), ceil(bottom))


def _draw_card_rule(image, text, root, node, fonts):
    """The dedicated rule strip is right-aligned on the two printed TMP badges."""
    runs = list(_rich_words(text))
    if len(runs) != 2 or [mark for _, mark in runs] != ['000004', '000005']:
        raise ValueError('지원하지 않는 카드 룰 띠 서식입니다.')
    x, _, z, _, _, _, sx, _, sz = _transform(root)
    nx, _, nz, *_ = _transform(node)
    w, h = map(float, node['sizeDelta'].split('_'))
    ux, uz = image.width / 2.42, image.height / 3.33
    right = round(image.width / 2 + (x + (nx + w / 2) * sx) * ux)
    center_y = image.height / 2 - (z + nz * sz) * uz
    height = max(1, round(h * sz * uz))
    font = _font(fonts['ko'], max(1, round(height * .88)))
    widths = [ceil(font.getlength(token.replace('\u200b', ' '))) + round(height * .36)
              for token, _ in runs]
    if sum(widths) > w * sx * ux:
        raise ValueError('카드 룰 띠의 가로 크기를 초과했습니다.')
    left = right - sum(widths)
    top = round(center_y - height / 2)
    pen = left
    for (text_run, mark), width in zip(runs, widths):
        is_body = mark == '000005'
        draw_rule_badge(image, pen, top, width, height, mark)
        value = text_run.replace('\u200b', ' ')
        glyph = Image.new('L', (width, height))
        ImageDraw.Draw(glyph).text((width / 2, height * .50), value, font=font,
                                   fill=255, anchor='mm', stroke_width=0)
        if is_body:
            # TMP italic on the body only; shear the glyphs inside the badge.
            glyph = glyph.transform(glyph.size, Image.Transform.AFFINE,
                                    (1, .18, -height * .09, 0, 1, 0), Image.Resampling.BICUBIC)
        image.paste('black' if is_body else 'white', (pen, top, pen + width, top + height), glyph)
        pen += width
    return left, top, right, top + height


def _reference_ink(image, reference, box, pos, value, font, anchor, default, allow_outline):
    sx, sy = reference.width / image.width, reference.height / image.height
    # Use a crop on integer thumbnail boundaries so the resampled masks align.
    x0, y0 = max(0, floor(box[0] * sx) - 1), max(0, floor(box[1] * sy) - 1)
    x1, y1 = min(reference.width, ceil(box[2] * sx) + 1), min(reference.height, ceil(box[3] * sy) + 1)
    if x0 >= x1 or y0 >= y1:
        return default, 0
    crop = (round(x0 / sx), round(y0 / sy), round(x1 / sx), round(y1 / sy))
    background = image.crop(crop).convert('L')
    sample = reference.crop((x0, y0, x1, y1)).convert('L')
    point = (pos[0] - crop[0], pos[1] - crop[1])
    luma = ImageStat.Stat(background)
    if luma.stddev[0] < 42 and not allow_outline:
        if luma.mean[0] < 72:
            return 'white', 0
        if luma.mean[0] > 185:
            return 'black', 0
    other = 'black' if default == 'white' else 'white'
    options = [(default, 0), (other, 0)]
    if allow_outline:
        options += [(color, max(1, round(font.size * .09))) for color in (other, default)]
    def error(option):
        color, stroke = option
        rendered = background.copy()
        ImageDraw.Draw(rendered).text(point, value, font=font, fill=color, anchor=anchor,
                                      stroke_width=stroke, stroke_fill='black' if color == 'white' else 'white')
        reduced = rendered.resize(sample.size, Image.Resampling.LANCZOS)
        return ImageStat.Stat(ImageChops.difference(reduced, sample)).mean[0]
    return min(options, key=error)


def _effect_symbol(image, head, portrait, template, fonts, color):
    """Place the emblem or portrait and its typeset caption on the game's 367 × 512 plate."""
    sx, sy = image.width / 367, image.height / 512
    caption_height = max(1, round(7.5 * sy))
    ink = 'black' if color in (3, 7) else 'white'
    draw = ImageDraw.Draw(image)
    if head['activeSelf']:
        x, _, z, _, _, _, width, _, height = _transform(head)
        cx = image.width * (.5 + x / 2.42)
        cy = image.height * (.5 - z / 3.33)
        w = round(width * image.width * 10 / 2.42)
        h = round(height * image.height * 10 / 3.33)
        left, top = round(cx - w / 2), round(cy - h / 2)
        if portrait is None:
            raise ValueError('진화원 효과의 원본 초상화를 찾지 못했습니다.')
        image.alpha_composite(portrait.resize((w, h), Image.Resampling.LANCZOS), (left, top))
        # Four independent 1 px corner marks at detail-view scale.
        pad = round(1.4 * sx)
        right, bottom = left + w - 1 + pad, top + h - 1 + pad
        left, top = left - pad, top - pad
        corner, stroke = round(7 * sx), max(1, round(image.width / 586))
        for px, dx in ((left, corner), (right, -corner)):
            for py, dy in ((top, corner), (bottom, -corner)):
                draw.line(((px + dx, py), (px, py), (px, py + dy)), fill=ink, width=stroke)
        caption = '진화원효과'
        caption_top = top - round(4 * sy) - caption_height
        caption_width = 46 * sx
    else:
        draw_security_mark(image, template)
        cx, right = 51.5 * sx, 77 * sx
        caption, caption_width = 'Security Effect', 49 * sx
        caption_top = round(485.6 * sy - caption_height / 2)

    # The printed caption is heavier than the regular-weight Korean body text.
    font = _font(fonts['ko'], round(9 * sy))
    stroke = round(sy * .35)
    bounds = font.getbbox(caption, stroke_width=stroke)
    mask = Image.new('L', (bounds[2] - bounds[0], bounds[3] - bounds[1]))
    ImageDraw.Draw(mask).text((-bounds[0], -bounds[1]), caption, font=font, fill=255,
                              stroke_width=stroke)
    mask = mask.resize((round(caption_width), caption_height), Image.Resampling.LANCZOS)
    image.paste(ink, (round(cx - mask.width / 2), caption_top), mask)
    return right + 6 * sx


def draw_card_text(image, recipe, fonts, portrait, template, reference):
    """Typeset the shared panels and the labels that sit over the original art."""
    nodes = {row['name']: row for row in recipe['styleNodes']}
    card = recipe['basic']
    text = recipe['text']
    rules = text['rules']
    draw = ImageDraw.Draw(image)
    origin = (image.width / 2, image.height / 2)
    unit = image.width / 2.42
    regions = {}
    types = {1: 'DIGIMON', 2: 'TAMER', 3: 'OPTION', 4: 'DIGITAMA'}

    def label(key, value, *, margin=(0, 0, 0, 0), face='ko', color='white', right=False):
        node = nodes.get(key)
        if not value or not node or not node['activeSelf']:
            return
        x, _, z, _, _, _, sx, sy, _ = _transform(node)
        width = float(node['sizeDelta'].split('_')[0])
        left, top, end, bottom = margin
        x += ((width / 2 - end) if right else (left - end) / 2) * sx
        z += (bottom - top) / 2 * sy
        size = round(float(node['fontSize'] or 1.3) * sy * unit / 10)
        font = _font(fonts[face], size)
        available = (width - left - end) * sx * unit
        while size > 1 and font.getlength(value) > available:
            size -= 1
            font = _font(fonts[face], size)
        ascent, descent = font.getmetrics()
        baseline = origin[1] - z * image.height / 3.33 + (ascent - descent) / 2
        pos = (origin[0] + x * unit, baseline)
        anchor = 'rs' if right else 'ms'
        box = draw.textbbox(pos, value, font=font, anchor=anchor)
        stroke = 0
        if key in ('card_type2', 'rolename', 'card_id', 'card_type', 'txt_lv'):
            color, stroke = _reference_ink(image, reference, box, pos, value, font, anchor, color, key == 'card_type2')
        draw.text(pos, value, font=font, fill=color, anchor=anchor, stroke_width=stroke,
                  stroke_fill='black' if color == 'white' else 'white')

    # TextMeshPro margins from CardFull.prefab, in the same local units as the style nodes.
    detail_margin = (.07013, .46514, .07560, .17388)
    label('card_type2', text['typeLabel'] or types[card['type']], margin=detail_margin, color='black')
    label('rolename', text['name'], margin=(.54124, .52211, .57254, .22563))
    label('card_id', card['number'], margin=detail_margin, right=True)
    label('card_type', text['traits'], margin=detail_margin, right=True)
    label('txt_lv', f"Lv.{card['level']}", face='level')
    if card['type'] != 4:
        label('txt_cost', str(card['cost']), face='cost')
    for i, (level, cost, colors) in enumerate(evolution_badges(recipe['evolution']), start=1):
        ink = 'black' if colors[0] in (3, 7) else 'white'
        label(f'evo{i}_cost', str(cost), face='cost', color=ink)
        label(f'evo{i}_con_lv', f'Lv.{level}', color=ink)
    if rules.get('des1'):
        root, node = nodes.get('des_root'), nodes.get('des1')
        if not root or not node or not root['activeSelf'] or not node['activeSelf']:
            raise ValueError('효과에 해당하는 게임 텍스트 영역을 찾지 못했습니다.')
        size = (recipe['fontOverrides'] or {}).get('ko_size') or .9
        regions['des1'] = _draw_rule(image, rules['des1'], root, node, origin, unit, fonts, size, reference)
    if rules.get('desc_rule'):
        root, node = nodes.get('rule'), nodes.get('rule_des1')
        if not root or not node or not root['activeSelf'] or not node['activeSelf']:
            raise ValueError('게임 룰 띠 영역을 찾지 못했습니다.')
        regions['desc_rule'] = _draw_card_rule(image, rules['desc_rule'], root, node, fonts)
    root = nodes.get('des_root2')
    if root and root['activeSelf']:
        min_x = _effect_symbol(image, nodes['head'], portrait, template, fonts, card['color'][0])
        size = (recipe['fontOverrides'] or {}).get('ko_size_bottom') or .9
        regions['des2'] = _draw_rule(image, rules['des2'] or '-', root, nodes['des2'], origin, unit,
                                     fonts, size, reference, min_x=min_x)
    return regions
