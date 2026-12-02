"""Export the material assignments and textures used by the detail-view card shaders.

Run after export-game-face-web.py, with the same --manifest and --bundles.
"""
import argparse
import json
import re
from collections import defaultdict
from functools import lru_cache
from hashlib import sha256
from importlib import import_module
from io import BytesIO
from pathlib import Path

import UnityPy
from PIL import Image
from game_effects import _read_table

art = import_module('extract-game-art')
BUNDLES = re.compile(rb'mainresourcepackage_assets_art_(?:fcards_(?:\d+|mask_[a-z0-9_]+)|dynloadsprites_[456]|cardsmat|res_effects_textures_\d+)\.bundle')
# The two ordinary programs brighten the illustration and tone-map the frame,
# respectively. The SEC inside program uses a normal map on the card plane.
SHADERS = {'card_CU_inside_mat': 'inside', 'card_R_inside_mat': 'inside',
           'card_R_yellow_inside_mat': 'inside', 'card_test_mat': 'inside',
           'card_R_frame_mat': 'frame', 'card_R_yellow_mat': 'frame',
           'card_SR_frame_mat': 'frame', 'card_SEC_frame_mat': 'frame',
           'card_SEC_P_frame_mat': 'frame', 'card_SEC_inside_mat': 'normal'}


@lru_cache(maxsize=4)
def bundle(path):
    return UnityPy.load(str(path))


def export(manifest, root, output):
    def sources(pattern):
        for name, digest in art.korean_bundles(manifest, pattern).items():
            path = root / digest[:2] / digest / '__data'
            if path.is_file():
                yield name, path

    _, database = next(sources(art.TEXT_DB))
    db = bundle(database).container
    resources, materials = ({r['id']: r for r in _read_table(db, name)}
                            for name in ('card_layer_res', 'card_layer_material'))
    masks, patterns, settings = {}, {}, {}
    for name, path in sources(BUNDLES):
        env = bundle(path)
        for asset, obj in env.container.items():
            key = Path(asset).stem
            if name.endswith('_cardsmat.bundle') and key in SHADERS:
                settings[key] = obj.read().m_SavedProperties
            elif obj.type.name == 'Texture2D':
                location = (path, asset)
                if '_res_effects_textures_' in name:
                    patterns[obj.path_id] = location
                else:
                    masks[key.lower()] = location

    output.mkdir(parents=True, exist_ok=True)
    @lru_cache(maxsize=None)
    def store(location, mask=False):
        path, asset = location
        image = bundle(path).container[asset].read().image.convert('RGBA')
        if mask:
            image.thumbnail((367, 512), Image.Resampling.LANCZOS)
        buf = BytesIO()
        image.save(buf, 'WEBP', lossless=True, method=3)
        data = buf.getvalue()
        filename = sha256(data).hexdigest()[:24] + '.webp'
        if not (output / filename).exists():
            art.atomic_write(output / filename, data)
        return filename

    def profile(name):
        props = settings[name]
        floats, colors = dict(props.m_Floats), dict(props.m_Colors)
        slots = dict(props.m_TexEnvs)
        def texture(slot):
            return store(patterns[slots[slot].m_Texture.m_PathID])
        if SHADERS[name] == 'normal':
            return dict(mode='normal', normal=texture('_NormalTex'), line=texture('_RadioLineTex'),
                        power=[floats['_NormalPower'], floats['_NormalPower2'], floats['_NormalSpeed']],
                        motion=[floats['_RadioSpeedU'], floats['_RadioSpeedV'], floats['_RadioLineStartAngle']],
                        intensity=floats['_RadioIntensity'])
        maps = []
        for i in ('1', '2'):
            slot = '_NoiseMap' + i
            if not slots[slot].m_Texture.m_PathID:
                continue
            speed = colors['_NoiseSpeed' + i]
            scale, offset = slots[slot].m_Scale, slots[slot].m_Offset
            maps.append(dict(src=texture(slot), st=[scale.x, scale.y, offset.x, offset.y],
                             motion=[speed.r * .1, speed.g * .1, floats.get('_NoiseRotation' + i, 0)],
                             intensity=floats['_NoiseIntensity' + i]))
        profile = dict(mode=SHADERS[name], maps=maps)
        # The frame shader samples white when its second texture is unassigned.
        if profile['mode'] == 'frame' and len(maps) == 1:
            profile['defaultSecondIntensity'] = floats['_NoiseIntensity2']
        return profile

    recipes = json.loads((art.CATALOG.parent / 'game-card-web/index.json').read_text())
    profiles, prints = {}, defaultdict(dict)
    for pid in recipes:
        for key, slot in [('card_main', 'art'), ('card_frame', 'frame')]:
            row = materials.get(resources[int(pid)][key])
            if not row or row['matril_name'] in ('', 'card_comm_mat') or not row['texture_mask']:
                continue
            name = row['matril_name']
            location = masks.get(row['texture_mask'].lower())
            if not location:
                print(f"Missing mask: {pid} {slot} {row['texture_mask']}")
                continue
            if name not in profiles:
                profiles[name] = profile(name)
            prints[pid][slot] = dict(material=name, mask=store(location, True))
    art.atomic_write(output / 'index.json', json.dumps(
        dict(materials=profiles, printings=prints), separators=(',', ':')).encode())
    print(f'{len(prints)} printings, {len(profiles)} materials')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest', type=Path, required=True)
    parser.add_argument('--bundles', type=Path, required=True)
    parser.add_argument('--output', type=Path, default=art.CATALOG.parent / 'game-card-foil')
    args = parser.parse_args()
    export(args.manifest.read_bytes(), args.bundles, args.output)
