"""Bake the detail card's assigned Spine loops. Requires npm ci, FFmpeg and the face exporter's Python environment."""
import argparse
import json
from importlib import import_module
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from game_card_layers import load_card_layers
from game_card_pose import transform_point

cards = import_module('render-game-faces')


def skeleton_node(node, parents=()):
    components = [p.component for p in node.m_Component]
    chain = (next(p for p in components if p.type.name == 'Transform').read(), *parents)
    for pointer in components:
        if pointer.type.name == 'MonoBehaviour':
            fields = pointer.read_typetree()
            if fields.get('skeletonDataAsset'):
                yield pointer, fields, chain
    for child in chain[0].m_Children:
        obj = child.read().m_GameObject.read()
        if obj.m_IsActive:
            yield from skeleton_node(obj, chain)


def prepare(recipe, textures, directory):
    poses = textures.poses
    prefab = poses.prefabs[recipe['resources']['effect_bag'].lower()]
    (pointer, config, chain), = skeleton_node(prefab.read())
    def resolve(asset, ref):
        if ref['m_FileID']:
            cabinet = Path(asset.externals[ref['m_FileID'] - 1].path).name
            asset = poses.materials(poses.atlas_index[cabinet])[cabinet]
        return asset.objects[ref['m_PathID']]

    data = resolve(pointer.assetsfile, config['skeletonDataAsset'])
    skeleton = data.read_typetree()
    def text(obj, fields, key):
        return resolve(obj.assets_file, fields[key]).read().m_Script
    (directory / 'skeleton.json').write_text(text(data, skeleton, 'skeletonJSON'))
    atlas = resolve(data.assets_file, skeleton['atlasAssets'][0])
    fields = atlas.read_typetree()
    (directory / 'atlas.txt').write_text(text(atlas, fields, 'atlasFile'))
    # Each atlas material references one page in atlas order.
    pages = []
    for i, ref in enumerate(fields['materials']):
        material = resolve(atlas.assets_file, ref)
        main = dict(material.read().m_SavedProperties.m_TexEnvs)['_MainTex'].m_Texture
        texture = resolve(material.assets_file, {'m_FileID': main.file_id, 'm_PathID': main.path_id}).read()
        name = f'atlas-{i}.png'
        texture.image.save(directory / name)
        pages.append(name)

    face = next(n for n in recipe['nodes'] if n['name'] == 'render')
    def project(x, y):
        v = (x, y, 0)
        for tr in chain:
            v = transform_point(v, tr)
        return [367 * (.5 + v[0] / (10 * face['scale'][0])), 512 * (.5 - v[2] / (10 * face['scale'][2]))]
    background = textures.get(recipe['materials']['card_main']['texture_main'])
    background.save(directory / 'background.png')
    settings = dict(pages=pages, scale=skeleton['scale'], animation=config['_animationName'],
                    timeScale=config['timeScale'], origin=project(0, 0), x=project(1, 0), y=project(0, 1))
    (directory / 'settings.json').write_text(json.dumps(settings))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest', type=Path, required=True)
    parser.add_argument('--bundles', type=Path, required=True)
    args = parser.parse_args()
    manifest = args.manifest.read_bytes()
    db_hash, = cards.game_art.korean_bundles(manifest, cards.game_art.TEXT_DB).values()
    db = load_card_layers(args.bundles / db_hash[:2] / db_hash / '__data')
    textures = cards.Textures(manifest, args.bundles)
    index = json.loads((cards.DATA / 'game-card-web/index.json').read_bytes())
    output = cards.DATA / 'game-card-motion'
    output.mkdir(exist_ok=True)
    for pid in index:
        recipe = db.printing(pid)
        if 'spine' not in recipe['resources']['effect_bag'].lower():
            continue
        with TemporaryDirectory(dir=output) as tmp:
            folder = Path(tmp)
            prepare(recipe, textures, folder)
            subprocess.run(['node', str(Path(__file__).with_name('render-game-motion.mjs')), tmp], check=True)
            (folder / 'loop.webm').replace(output / f'{pid}.webm')
            print(pid, flush=True)


if __name__ == '__main__':
    main()
