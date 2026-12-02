"""Construct the name, level and lower-effect plates in the game's 367 × 512 face space."""
from functools import lru_cache
from statistics import median

from PIL import Image, ImageDraw

from game_card_symbols import COLORS


# Positions are the corners of the straight bevels on the native plate meshes.
# The regular Digimon effect plate continues below the bottom of the face.
def _layout(recipe):
    card = recipe['basic']
    style = recipe['resources']['card_type']
    color = COLORS[card['color'][0]]
    if card['type'] == 1:
        if style == 2:
            return f'bg_lv6_namebar_{color}', 456.5, None
        if (recipe['full'] or {}).get('lv_bg') == 'BG_Special_card_02':
            return 'bg_special_card_02_ko', 400.75, 441.75
        return f'bg_lv3_namebar_{color}_ko', 400.75, 441.75
    if card['type'] == 4:
        return f'bg_tama_namebar_{color}_ko', 383.75, 424.75
    family = 'tamer' if card['type'] == 2 else 'option'
    traits = '_type' if recipe['text']['traits'] else ''
    return f'bg_{family}_namebar_{color}{traits}_en', 382.25, 425.75


def _select_template(image, reference, textures, name, top, effect):
    regular = textures.get(name)
    if regular is None:
        raise ValueError(f'카드 하단의 원본 색상 리소스가 없습니다: {name}')
    foil = textures.get(name + '_p')
    if reference is None or foil is None:
        return regular

    # Foil/alternate flags also occur on prints with opaque regular plates.
    # Compare the two actual materials against the finished printing, in flat
    # areas of the plates. A median suppresses the reference lettering.
    rows = [int(top + offset) for offset in (4, 8, 23, 26)]
    if effect:
        rows.extend(int(effect + offset) for offset in (6, 24, 46, 60))
    points = [(x, y) for y in rows for x in range(90, 331, 19)]

    def color_at(im, x, y):
        return im.getpixel((int((x + .5) * im.width / 367), int((y + .5) * im.height / 512)))[:3]

    samples = [(x, y, color_at(image, x, y), color_at(reference, x, y)) for x, y in points]

    def error(template):
        errors = []
        for x, y, background, target in samples:
            *rgb, alpha = template.getpixel((x, y))
            errors.append(sum(abs((p * alpha + b * (255 - alpha)) / 255 - q)
                              for p, b, q in zip(rgb, background, target)))
        return median(errors)
    return min((regular, foil), key=error)


@lru_cache(maxsize=48)
def _plates(width, height, top, effect, has_level, title_fill, stripe_fill, level_fill, effect_fills):
    # Only allocate the strip occupied by the plates. Rasterize the straight
    # edges at 4× their final resolution so they remain smooth at any scale.
    offset_y = max(0, int(top * height / 512) - 3)
    output_height = height - offset_y
    layer = Image.new('RGBA', (width * 4, output_height * 4))
    draw = ImageDraw.Draw(layer)

    def polygon(points, color):
        draw.polygon([(round(x * width * 4 / 367), round((y * height / 512 - offset_y) * 4))
                      for x, y in points], fill=color)

    def octagon(l, t, r, b, bevel, fill):
        polygon([(l + bevel, t), (r - bevel, t), (r, t + bevel), (r, b - bevel),
                 (r - bevel, b), (l + bevel, b), (l, b - bevel), (l, t + bevel)], fill)

    left, right, cut = 20.25, 346.75, 5.75
    bottom, stripe = top + 38.25, top + 29.5
    octagon(left, top, right, bottom, cut, title_fill)
    polygon([(left, stripe), (right, stripe), (right, bottom - cut), (right - cut, bottom),
             (left + cut, bottom), (left, bottom - cut)], stripe_fill)
    if has_level:
        polygon([(left, top + cut), (left + 3, top + 3), (64, top + 3),
                 (70, top + 9), (70, stripe + .1), (left, stripe + .1)], level_fill)

    if effect is not None:
        # The frame's edge consists of a dark outer bevel and progressively
        # lighter inset bands. The source stores different RGBA inks for each.
        effect_bottom = 523 if top > 400 else 494.75
        for inset, fill in enumerate(effect_fills):
            octagon(left + inset, effect + inset, right - inset, effect_bottom - inset,
                    cut - inset * .5, fill)

    return layer.resize((width, output_height), Image.Resampling.LANCZOS), offset_y


def paint_frame(image, recipe, reference, textures):
    """Draw the printing's plates and return its original color template for the security emblem."""
    name, top, effect = _layout(recipe)
    template = _select_template(image, reference, textures, name, top, effect)
    nodes = {node['name']: node for node in recipe['nodes']}
    mesh, group, face = (nodes[key] for key in ('lv_bg', 'render_text_bg', 'render'))
    if not (mesh['active'] and group['active']):
        return template
    width = round(image.width * mesh['scale'][0] * group['scale'][0] / face['scale'][0])
    height = round(image.height * mesh['scale'][2] * group['scale'][2] / face['scale'][2])
    sample = template.getpixel
    title_fill = sample((180, int(top) + 12))
    level_fill = sample((39, int(top) + 16))
    stripe_fill = sample((135, int(top) + 34))
    effect_fills = ()
    if effect is not None:
        first = round(effect)
        effect_fills = tuple(sample((180, first + n)) for n in range(3)) + (sample((180, first + 21)),)
    plate, offset_y = _plates(width, height, top, effect, bool(recipe['basic']['level']),
                              title_fill, stripe_fill, level_fill, effect_fills)

    x = group['position'][0] + mesh['position'][0] * group['scale'][0]
    z = group['position'][2] + mesh['position'][2] * group['scale'][2]
    left = round((image.width - width) / 2 + image.width * x / (10 * face['scale'][0]))
    upper = round((image.height - height) / 2 - image.height * z / (10 * face['scale'][2]))
    image.alpha_composite(plate, (left, upper + offset_y))
    return template
