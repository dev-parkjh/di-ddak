"""Draw the game’s timing, keyword and rule badges at the output resolution."""

from PIL import Image, ImageColor, ImageDraw


# Vertical color stops measured from the Korean sp_skill_bg sprites. The caps
# keep their height-based proportions as each badge grows to fit its text.
BADGE_STOPS = {
    '000000': ((0, '#a23102'), (.30, '#ae3b05'), (.55, '#bd4e0a'), (1, '#cb6110')),
    '000001': ((0, '#0a050a'), (.23, '#0c0d1f'), (.50, '#1b214e'),
               (.72, '#243072'), (1, '#0a5ba2')),
    '000002': ((0, '#550047'), (.15, '#550047'), (.50, '#860455'),
               (.84, '#a91366'), (1, '#b72171')),
}


def _badge_shape(mark, size):
    """Trace the two boundaries of the original nine-sliced skill sprite."""
    w, h = size
    layer = Image.new('RGBA', size)
    draw = ImageDraw.Draw(layer)
    if mark == '000005':
        # The rule body uses the solid white strip between its transparent margins.
        draw.rectangle((0, 0, w - 1, h - 1), fill='white')
        return layer
    if mark == '000004':
        end = max(1, w - round(h * .25))
        rim = max(1, round(h * .05))
        draw.rectangle((end - rim, h * .25, w - 1, h * .75 - 1), fill='white')
        draw.rounded_rectangle((0, 0, end - 1, h - 1), radius=h * .10, fill='white')
        draw.rounded_rectangle((rim, rim, max(rim, end - rim - 1), h - rim - 1),
                               radius=h * .06, fill='black')
        draw.polygon(((end - rim - 1, h * .30), (w - rim - 1, h * .51),
                      (end - rim - 1, h * .76)), fill='black')
        return layer

    def boundary(target, inset, fill):
        left, top = inset, inset
        right, bottom = w - inset - 1, h - inset - 1
        if mark == '000000':
            cut = min((right - left) / 2, h * .38 - inset * .55)
            target.polygon(((left + cut, top), (right - cut, top), (right, h * .51),
                            (right - cut, bottom), (left + cut, bottom), (left, h * .51)), fill=fill)
        elif mark == '000003':
            cut = min((right - left) / 2, h * .26 - inset * .55)
            target.polygon(((left + cut, top), (right - cut, top), (right, top + cut),
                            (right, bottom - cut), (right - cut, bottom), (left + cut, bottom),
                            (left, bottom - cut), (left, top + cut)), fill=fill)
        else:
            radius = h * (.36 if mark == '000001' else .5) - inset
            target.rounded_rectangle((left, top, right, bottom), radius=max(0, radius), fill=fill)

    rim = max(1, min((w - 1) // 2, round(h * (.075 if mark == '000001' else .09))))
    if mark == '000003':
        # The metallic border brightens from its side caps toward the centre.
        mask = Image.new('L', size)
        boundary(ImageDraw.Draw(mask), 0, 255)
        for x in range(w):
            t = min(1, max(0, (min(x, w - 1 - x) / h - .19) / .42))
            value = round(143 + 71 * t)
            draw.line((x, 0, x, h - 1), fill=(value, value, value))
        layer.putalpha(mask)
        boundary(draw, rim, '#221815')
        return layer

    boundary(draw, 0, '#000000' if mark == '000002' else '#171717')
    mask = Image.new('L', size)
    boundary(ImageDraw.Draw(mask), rim, 255)
    gradient = Image.new('RGB', (1, h))
    stops = [(fraction, ImageColor.getrgb(color)) for fraction, color in BADGE_STOPS[mark]]
    for (start, first), (end, last) in zip(stops, stops[1:]):
        y0, y1 = [rim + round(t * (h - 2 * rim - 1)) for t in (start, end)]
        for y in range(y0, y1 + 1):
            t = (y - y0) / max(1, y1 - y0)
            gradient.putpixel((0, y), tuple(round(v + (u - v) * t) for v, u in zip(first, last)))
    layer.paste(gradient.resize(size), (0, 0), mask)
    return layer


def draw_rule_badge(image, x, y, width, height, mark):
    left, top = round(x), round(y)
    size = max(1, round(x + width) - left), max(1, round(y + height) - top)
    scale = 4
    badge = _badge_shape(mark, (size[0] * scale, size[1] * scale))
    image.alpha_composite(badge.resize(size, Image.Resampling.LANCZOS), (left, top))
