"""Render the security emblem traced from the game's 367×512 namebar artwork."""

from PIL import Image, ImageDraw


def draw_security_mark(image, template):
    """Use the printing's original inks and scale the contours to the card face."""
    sx, sy = image.width / 367, image.height / 512
    left, top = round(24 * sx), round(428 * sy)
    width, height = round(80 * sx) - left, round(482 * sy) - top
    samples = 4
    emblem = Image.new('RGBA', (width * samples, height * samples))
    draw = ImageDraw.Draw(emblem)

    def point(x, y):
        return (x * sx - left) * samples, (y * sy - top) * samples

    def ink(x, y):
        return template.getpixel((int(x * template.width / 367), int(y * template.height / 512)))

    def rim(half_size, shoulder, tip, corner, fill):
        # One side of the four-pointed, chamfered seal, rotated about its center.
        side = [(-corner, -half_size)]
        if shoulder:
            side += [(-shoulder, -half_size), (-.7, -tip), (.7, -tip), (shoulder, -half_size)]
        side.append((corner, -half_size))
        contour = []
        for _ in range(4):
            contour.extend(point(52 + x, 455.55 + y) for x, y in side)
            side = [(-y, x) for x, y in side]
        draw.polygon(contour, fill=fill)

    rim(21, 5.45, 25.5, 15.15, ink(27, 455))
    rim(19.05, 4.65, 23.35, 14.4, ink(31, 455))
    rim(19.05, 0, 0, 14.4, ink(33, 455))

    # Sample the shaded inner bevel from its edge toward its flat center.
    stops = [ink(67, 446), ink(36, 446), ink(37, 446), ink(38, 446), ink(51, 459)]
    for step in range(33):
        amount = step / 8
        index = min(int(amount), 3)
        fraction = amount - index
        color = tuple(round(a + (b - a) * fraction) for a, b in zip(stops[index], stops[index + 1]))
        draw.rounded_rectangle((point(35.1 + amount, 438.55 + amount),
                                point(68.9 - amount, 472.55 - amount)),
                               radius=(4.4 - amount * .75) * min(sx, sy) * samples, fill=color)

    def curve(path, control1, control2, end):
        path.curve(*point(*control1), *point(*control2), *point(*end))

    # The shackle is a separate arch with a narrow gap above the lock body.
    lock = ink(45, 462)
    shackle = ImageDraw.Outline()
    shackle.move(*point(43.2, 450.3))
    curve(shackle, (43.2, 445.3), (47.15, 441.4), (52, 441.4))
    curve(shackle, (56.85, 441.4), (60.8, 445.3), (60.8, 450.3))
    shackle.line(*point(56.75, 450.3))
    curve(shackle, (56.6, 447.6), (54.6, 445.5), (52, 445.5))
    curve(shackle, (49.4, 445.5), (47.4, 447.6), (47.25, 450.3))
    shackle.close()
    draw.shape(shackle, fill=lock)
    draw.rectangle((point(40.8, 452.3), point(63, 468.65)), fill=lock)

    heart = ImageDraw.Outline()
    heart.move(*point(52, 456.7))
    curve(heart, (49.8, 453.9), (46.4, 455.5), (46.55, 458.65))
    curve(heart, (46.6, 461.15), (49.9, 463.95), (52, 465.15))
    curve(heart, (54.1, 463.95), (57.4, 461.15), (57.45, 458.65))
    curve(heart, (57.6, 455.5), (54.2, 453.9), (52, 456.7))
    heart.close()
    draw.shape(heart, fill=ink(51, 459))
    image.alpha_composite(emblem.resize((width, height), Image.Resampling.LANCZOS), (left, top))
