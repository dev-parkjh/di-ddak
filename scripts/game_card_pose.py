"""Draw the bind-pose mesh stored in a Spine card-face prefab onto its background."""
from functools import cached_property, lru_cache
from math import ceil, floor
from pathlib import Path
import re

from PIL import Image, ImageChops, ImageDraw
import UnityPy
from UnityPy.helpers.MeshHelper import MeshHandler

PREFAB = re.compile(rb'mainresourcepackage_assets_art_prefab_effects_card_cardface\.bundle')
ATLASES = re.compile(rb'mainresourcepackage_assets_art_res_effects_spine_\d+\.bundle')


def transform_point(point, transform):
    s, q, t = transform.m_LocalScale, transform.m_LocalRotation, transform.m_LocalPosition
    x, y, z = point[0] * s.x, point[1] * s.y, point[2] * s.z
    # Rotate the scaled vector with the stored unit quaternion.
    a, b, c = 2 * (q.y*z - q.z*y), 2 * (q.z*x - q.x*z), 2 * (q.x*y - q.y*x)
    return (t.x + x + q.w*a + q.y*c - q.z*b, t.y + y + q.w*b + q.z*a - q.x*c,
            t.z + z + q.w*c + q.x*b - q.y*a)


def meshes(node, parents=()):
    components = {entry.component.type.name: entry.component for entry in node.m_Component}
    transform = components['Transform'].read()
    chain = (transform, *parents)
    if 'MeshFilter' in components and 'MeshRenderer' in components:
        renderer = components['MeshRenderer'].read()
        if renderer.m_Enabled:
            yield components['MeshFilter'].read().m_Mesh.read(), renderer.m_Materials, chain
    for child in transform.m_Children:
        game_object = child.read().m_GameObject.read()
        if game_object.m_IsActive:
            yield from meshes(game_object, chain)


def draw_triangle(target, texture, points, uvs, tint):
    x = max(0, floor(min(p[0] for p in points)))
    y = max(0, floor(min(p[1] for p in points)))
    w = min(target.width, ceil(max(p[0] for p in points))) - x
    h = min(target.height, ceil(max(p[1] for p in points))) - y
    if w <= 0 or h <= 0 or not tint[3]:
        return
    local = [(px - x, py - y) for px, py in points]
    (ax, ay), (bx, by), (cx, cy) = local
    det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
    if abs(det) < 1e-6:
        return

    def coefficients(a, b, c):
        u = ((b - a) * (cy - ay) - (c - a) * (by - ay)) / det
        v = ((c - a) * (bx - ax) - (b - a) * (cx - ax)) / det
        return u, v, a - u * ax - v * ay

    affine = coefficients(*(p[0] for p in uvs)) + coefficients(*(p[1] for p in uvs))
    patch = texture.transform((w, h), Image.Transform.AFFINE, affine, Image.Resampling.BILINEAR)
    if tint != (255, 255, 255, 255):
        patch = ImageChops.multiply(patch, Image.new('RGBA', patch.size, tint))
    mask = Image.new('L', (w, h))
    ImageDraw.Draw(mask).polygon(local, fill=255)
    patch.putalpha(ImageChops.multiply(patch.getchannel('A'), mask))
    target.alpha_composite(patch, (x, y))


class CardPoses:
    def __init__(self, prefab_paths, atlas_paths):
        self.prefab_paths = prefab_paths
        self.atlas_paths = atlas_paths

    @cached_property
    def prefabs(self):
        return {Path(key).stem.lower(): obj for path in self.prefab_paths
                for key, obj in UnityPy.load(str(path)).container.items()
                if obj.type.name == 'GameObject'}

    @cached_property
    def atlas_index(self):
        return {asset.name: path for path in self.atlas_paths for asset in UnityPy.load(str(path)).assets}

    @staticmethod
    @lru_cache(maxsize=2)
    def materials(path):
        return {asset.name: asset for asset in UnityPy.load(str(path)).assets}

    def apply(self, background, recipe):
        effect = recipe['resources']['effect_bag'].lower()
        prefab = self.prefabs.get(effect)
        face = next((n for n in recipe['nodes'] if n['name'] == 'render'), None)
        if prefab is None or not face:
            return None
        result = background.copy()
        painted = False
        for mesh, slots, chain in meshes(prefab.read()):
            handler = MeshHandler(mesh)
            handler.process()
            triangles = handler.get_triangles()
            if len(slots) != len(triangles):
                return None
            points = []
            for vertex in handler.m_Vertices:
                for transform in chain:
                    vertex = transform_point(vertex, transform)
                points.append((result.width * (.5 + vertex[0] / (10 * face['scale'][0])),
                               result.height * (.5 - vertex[2] / (10 * face['scale'][2]))))
            textures = {}
            for slot, indices in zip(slots, triangles):
                if not slot.file_id:
                    return None
                cabinet = Path(slot.assetsfile.externals[slot.file_id - 1].path).name
                path = self.atlas_index.get(cabinet)
                if path is None:
                    return None
                assets = self.materials(path)[cabinet].objects
                mat = assets[slot.path_id].read()
                main = next((env.m_Texture for key, env in mat.m_SavedProperties.m_TexEnvs if key == '_MainTex'), None)
                if not main:
                    return None
                tex_cabinet = Path(main.assetsfile.externals[main.file_id - 1].path).name if main.file_id else cabinet
                atlas_path = self.atlas_index.get(tex_cabinet)
                if atlas_path is None:
                    return None
                texture_key = tex_cabinet, main.path_id
                if texture_key not in textures:
                    atlas = self.materials(atlas_path)[tex_cabinet]
                    textures[texture_key] = atlas.objects[main.path_id].read().image.convert('RGBA')
                tex = textures[texture_key]
                uvs = [(u * tex.width, (1-v) * tex.height) for u, v in handler.m_UV0]
                layer = Image.new('RGBA', result.size)
                for tri in indices:
                    tint = tuple(round(sum(handler.m_Colors[i][k] for i in tri) / 3) for k in range(4))
                    draw_triangle(layer, tex, [points[i] for i in tri], [uvs[i] for i in tri], tint)
                mode = mat.m_Name.lower()
                if 'screen' in mode or 'additive' in mode:
                    blend = ImageChops.screen if 'screen' in mode else ImageChops.add
                    color = blend(result.convert('RGB'), layer.convert('RGB')).convert('RGBA')
                    color.putalpha(layer.getchannel('A'))
                    layer = color
                result.alpha_composite(layer)
                painted = True
        return result if painted else None
