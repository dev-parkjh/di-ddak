"""Rebuild Korean card faces using per-print Unity textures and their finished reference."""
import argparse
from functools import lru_cache
from importlib import import_module
import io
import json
from pathlib import Path
import re
import tempfile

from PIL import Image, ImageChops, ImageFilter, ImageStat
import UnityPy

from game_card_frame import paint_frame
from game_card_layers import load_card_layers
from game_card_text import draw_card_text, load_card_fonts
from game_card_symbols import COLORS, has_printed_cost, paint_symbols
from game_card_pose import CardPoses, PREFAB, ATLASES

game_art = import_module('extract-game-art')
DATA = game_art.CATALOG.parent
ART_BUNDLES = re.compile(rb'mainresourcepackage_assets_art_(?:fcards_\d+|cards_head_[a-z0-9_]+|dynloadsprites_[456])\.bundle')
FONTS = re.compile(rb'mainresourcepackage_assets_art_(?:res_fontsubset_game_font1_ko_game|res_fontsubset_game_font3_cn_game|font)\.bundle')
RESAMPLE = Image.Resampling.LANCZOS


class Textures:
    def __init__(self, manifest, bundles):
        def cached_paths(pattern):
            files = [bundles / digest[:2] / digest / '__data'
                     for digest in game_art.korean_bundles(manifest, pattern).values()]
            return [path for path in files if path.is_file()]
        self.poses = CardPoses(cached_paths(PREFAB), cached_paths(ATLASES))
        self.by_name = {}
        for digest in game_art.korean_bundles(manifest, ART_BUNDLES).values():
            path = bundles / digest[:2] / digest / '__data'
            if not path.is_file():
                continue
            for asset, obj in self.bundle(path).items():
                if '/dynloadsprites/' in asset.lower() and '/cardtest/' not in asset.lower():
                    continue
                if obj.type.name == 'Texture2D':
                    self.by_name[Path(asset).stem.lower()] = path, asset

    @staticmethod
    @lru_cache(maxsize=6)
    def bundle(path):
        return UnityPy.load(str(path)).container

    @lru_cache(maxsize=40)
    def get(self, name):
        entry = self.by_name.get(name.lower())
        if entry is None:
            return None
        path, asset = entry
        return self.bundle(path)[asset].read().image.convert('RGBA')


def source_art_layers(recipe, textures, reference):
    materials = recipe['materials']
    art = materials['card_main'] or {}
    base = textures.get(art.get('texture_main', ''))
    if 'spine' in recipe['resources']['effect_bag'].lower():
        if base is None or recipe['basic']['type'] != 1:
            return None
        base = textures.poses.apply(base, recipe)
        if base is None:
            return None
    full = recipe['full'] or {}
    frame = (materials['card_frame'] or {}).get('texture_main', '')
    # Some prints have an illustrated foreground in the frame slot. Use the
    # frame named by the full-card recipe underneath this foreground.
    names = [full.get('picture' + str(i), '').split(',')[0] for i in range(1, 6)]
    frames = [name for name in names if name.lower().startswith('frame_')]
    named_frame = frame.lower().startswith('frame_')
    frame_options = [frames] if frames and not named_frame else []
    card = recipe['basic']
    if card['type'] in (2, 3, 4) and not (frames or named_frame):
        color = COLORS[card['color'][0]]
        family = {2: 'tamer', 3: 'option', 4: 'tama'}[card['type']]
        standard = f'Frame_{family}' if card['type'] == 3 else f'Frame_{family}_{color}'
        foil = f'Frame_option_{color}_s' if card['type'] == 3 else standard + '_s'
        frame_options = [[standard], [foil]]
    return native_layers(base, frame, frame_options, textures, reference)


def composite(sources):
    picture = sources[0]
    for layer in sources[1:]:
        picture = Image.alpha_composite(picture, layer if layer.size == picture.size
                                        else layer.resize(picture.size, RESAMPLE))
    return picture


def compose_layers(recipe, textures, reference):
    sources = source_art_layers(recipe, textures, reference)
    picture = composite(sources) if sources else None
    if picture is not None and has_printed_cost(recipe):
        # This special printing embeds the cost symbols in its upper texture.
        # Use that artwork above the title and draw the panels independently.
        symbols = textures.get('BG_Special_card_02_ko')
        if symbols is None:
            return None
        symbols = symbols.resize(picture.size, RESAMPLE)
        picture = picture.copy()
        picture.alpha_composite(symbols.crop((0, 0, picture.width, round(picture.height * .45))))
    return picture


def native_layers(base, frame, frame_options, textures, reference):
    """Compare the printing's native artwork and foreground to its reference."""
    if base is None or base.height < 400 or not .49 <= base.width / base.height <= .74:
        return None
    if frame and textures.get(frame) is None:
        return None
    # A narrow 256×512 texture (ST3-02) still covers the same mesh UV range.
    width, height = base.size
    if width / height < .69:
        width = round(height * 367 / 512)
    root = base.resize((width, height), RESAMPLE) if width != base.width else base
    art_bounds = (0, 0, reference.width, round(reference.height * .73))
    ref_rgb = reference.crop(art_bounds).convert('RGB').filter(ImageFilter.BoxBlur(1))

    def distance(image):
        reduced = image.resize(reference.size, RESAMPLE).crop(art_bounds).convert('RGB').filter(ImageFilter.BoxBlur(1))
        difference = ImageChops.difference(reduced, ref_rgb)
        return sum(ImageStat.Stat(difference).mean)

    # Keep the printing's authoritative foreground in both candidates, including
    # card-specific cutouts. Only vary the generic frame underneath it.
    foreground = textures.get(frame) if frame else None
    trim = [foreground] if foreground else []
    choices = [[root, *trim]]
    for frame_set in frame_options:
        layers = [textures.get(name) for name in frame_set]
        choices.append([root, *(layer for layer in layers if layer is not None), *trim])
    return min(choices, key=lambda layers: distance(composite(layers))) if len(choices) > 1 else choices[0]


def native_art_matches(candidate, reference):
    """Reject a missing character or unrelated art in the central illustration."""
    size = reference.size
    small = candidate.resize(size, RESAMPLE)
    bounds = (round(size[0] * .22), round(size[1] * .16),
              round(size[0] * .95), round(size[1] * .55))
    blur = ImageFilter.GaussianBlur(1)
    actual = small.convert('RGB').crop(bounds).filter(blur)
    target = reference.convert('RGB').crop(bounds).filter(blur)
    diff = ImageChops.difference(target, actual)
    # A local region that differs drastically can conceal a missing part even
    # if the rest of a high-contrast illustrated background lines up.
    red, green, blue = diff.split()
    error = ImageChops.lighter(red, ImageChops.lighter(green, blue))
    histogram = error.histogram()
    return ImageStat.Stat(error).mean[0] <= 30 and sum(histogram[80:]) < sum(histogram) * .12


def typeset(layers, recipe, fonts, textures, reference):
    # Draw shapes and glyphs at detail-view scale, independent of the art texture.
    height = max(1636, layers.height)
    size = round(height * 586 / 818), height
    canvas = layers.resize(size, RESAMPLE)
    paint_symbols(canvas, recipe, textures)
    template = paint_frame(canvas, recipe, reference, textures)
    portrait = textures.get(recipe['resources']['crad_head'])
    regions = draw_card_text(canvas, recipe, fonts, portrait, template, reference)
    return canvas, regions


def generate(manifest, bundles, output, selected):
    digest, = game_art.korean_bundles(manifest, game_art.TEXT_DB).values()
    db = load_card_layers(bundles / digest[:2] / digest / '__data')
    textures = Textures(manifest, bundles)
    fonts = load_card_fonts(manifest, bundles)
    registry = json.loads((DATA / 'game-card-display/printings.json').read_text())
    known = set(registry) | {entry['id'] for rows in registry.values() for entry in rows}
    if selected - known:
        raise ValueError('도감에 없는 카드 또는 가공: ' + ', '.join(sorted(selected - known)))
    count = 0
    skipped = []
    output.mkdir(exist_ok=True, parents=True)
    for card, printings in registry.items():
        for entry in printings:
            pid = entry['id']
            if selected and card not in selected and pid not in selected:
                continue
            if entry.get('faceReference'):
                continue
            reference_path = DATA / entry['image'] if entry.get('image') else None
            recipe = db.printing(pid)
            if game_art.canonical(recipe['basic']['number']) != card:
                raise ValueError(f'가공과 카드 번호가 일치하지 않습니다: {pid}, {card}')
            face = None
            if reference_path:
                with Image.open(reference_path) as ref:
                    reference = ref.convert('RGBA')
                layers = compose_layers(recipe, textures, reference)
                if layers is not None:
                    try:
                        candidate, regions = typeset(layers, recipe, fonts, textures, reference)
                    except (ValueError, RuntimeError) as error:
                        print(f'{pid}: {error}')
                    else:
                        rules = recipe['text']['rules']
                        if (all(not text or key in regions for key, text in rules.items())
                                and not recipe['text']['specialEvolution']
                                and native_art_matches(candidate, reference)):
                            face = candidate
            if face is None:
                (output / (pid + '.webp')).unlink(missing_ok=True)
                skipped.append(pid)
                continue
            with io.BytesIO() as buffer:
                face.save(buffer, 'WEBP', quality=96, method=3)
                game_art.atomic_write(output / (pid + '.webp'), buffer.getvalue())
            count += 1
    print(f'게임 카드 재구성 가공 {count}종 · 원본 참조 또는 대응 레이어 부족 {len(skipped)}종')
    if skipped:
        print('보류:', ' '.join(skipped))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest', type=Path)
    parser.add_argument('--bundles', type=Path)
    parser.add_argument('--serial')
    parser.add_argument('--output', type=Path, default=DATA / 'game-card-hd')
    parser.add_argument('--card', action='append', help='카드 번호 또는 가공 ID (여러 번 지정 가능)')
    args = parser.parse_args()
    if bool(args.manifest) != bool(args.bundles) or (args.serial and args.manifest):
        parser.error('기기 또는 매니페스트와 번들 폴더를 지정하세요.')
    with tempfile.TemporaryDirectory() as tmp:
        if args.manifest:
            manifest, bundles = args.manifest.read_bytes(), args.bundles
        else:
            manifest, bundles = game_art.from_device(args.serial, 'adb', tmp, (ART_BUNDLES, game_art.TEXT_DB, FONTS, PREFAB, ATLASES))
        generate(manifest, bundles, args.output, set(args.card or []))


if __name__ == '__main__':
    main()
