"""Composite card-face mesh textures using the game's local-space style transforms."""
from PIL import Image

COLORS = {1: 'red', 2: 'blue', 3: 'yellow', 4: 'green', 5: 'black', 6: 'purple', 7: 'white'}


def evolution_badges(conditions):
    """The game combines equal level/cost alternatives on one two-color badge."""
    badges = {}
    for row in conditions:
        colors = badges.setdefault((row['level'], row['cost']), [])
        if row['color'] not in colors:
            colors.append(row['color'])
    return [(level, cost, colors) for (level, cost), colors in badges.items()]


def has_printed_cost(recipe):
    return (recipe['resources']['card_type'] == 8
            and (recipe['full'] or {}).get('lv_bg') == 'BG_Special_card_02'
            and recipe['basic']['cost'] == 8
            and evolution_badges(recipe['evolution']) == [(4, 3, [1])])


def symbol_layers(size, recipe, assets):
    """Resolve the original upper symbols to textures and centered face-plane bounds."""
    face_width, face_height = size
    layers = []
    nodes = {entry['name']: entry for entry in recipe['nodes']}
    card_type = recipe['basic']['type']
    is_digimon = card_type == 1
    is_egg = card_type == 4
    full = recipe['full'] or {}
    face = nodes.get('render')
    group = nodes.get('render_text_bg')
    if not face or not group or not group['active']:
        raise ValueError('카드의 기호 배치 정보가 없습니다.')
    # Both the card and the symbols are Unity's ten-unit horizontal plane.
    # The face scale cancels that common size when converting to image pixels.
    unit_x = face_width / (10 * face['scale'][0])
    unit_z = face_height / (10 * face['scale'][2])

    def overlay(node_name, texture_name, parent=None, *, required=False):
        node = nodes.get(node_name)
        texture = assets.get(texture_name) if texture_name else None
        if not node or not node['active'] or texture is None:
            if required:
                raise ValueError(f'카드 표시에 필요한 리소스가 없습니다: {node_name} / {texture_name}')
            return
        x, _, z = node['position']
        sx, _, sz = node['scale']
        rotation = 0
        if parent:
            # Each badge plane faces the camera with a 180-degree Y rotation.
            # Coordinates stored for its children are in that reversed frame.
            x = parent['position'][0] - x * parent['scale'][0]
            z = parent['position'][2] - z * parent['scale'][2]
            sx *= parent['scale'][0]
            sz *= parent['scale'][2]
            rotation = node['rotation'][1]
        x = group['position'][0] + x * group['scale'][0]
        z = group['position'][2] + z * group['scale'][2]
        width = round(unit_x * 10 * sx * group['scale'][0])
        height = round(unit_z * 10 * sz * group['scale'][2])
        if node_name == 'dp':
            # The sprite is centered on a fixed-height mesh. Its width varies
            # from about 135 to 171 texels between four- and five-digit DP.
            width = round(height * texture.width / texture.height)
        if min(width, height) <= 0:
            return
        center = (face_width / 2 + unit_x * x, face_height / 2 - unit_z * z)
        layers.append((node_name, texture_name, texture, center, (width, height), rotation))


    # This single localized special frame already contains the printed cost
    # and its red Lv.4 evolution line. Keep the card-data checks on both.
    printed_cost = has_printed_cost(recipe)
    cost = full.get('debut_cost_bg') or 'Bg_Debut_cost'
    # Legacy beast-tamer rows use the standard localized debut orb
    # in their finished Korean textures. The legacy skin is absent in the cache.
    if cost == 'Bg_Beast_Tamer_Common_Debut_cost01':
        cost = 'Bg_Debut_cost'
    if card_type == 3:
        cost = 'Bg_use_cost'
    if is_egg:
        overlay('play_cost_bg', 'tama_cost', required=True)
    elif not printed_cost:
        overlay('play_cost_bg', cost + '_ko', required=True)
    play = nodes.get('play_cost_bg')
    if play and play['active']:
        for color in recipe['basic']['color']:
            name = COLORS[color]
            overlay('bian_' + name + '_p', 'CC_' + name, play, required=is_digimon)
    dp = 'Pic_DP_' + str(recipe['basic']['dp']) if is_digimon else full.get('card_DP_txt')
    overlay('dp', dp, required=is_digimon)
    if printed_cost:
        return layers
    for index, (_, _, colors) in enumerate(evolution_badges(recipe['evolution']), start=1):
        key = 'evo_bg' + str(index)
        evo = nodes.get(key)
        overlay(key, 'Bg_Evolutionary_cost_ko', required=is_digimon)
        if not evo or not evo['active']:
            continue
        if len(colors) > 2 and is_digimon:
            raise ValueError('게임 진화 코스트의 색을 확인할 수 없습니다.')
        left, right = COLORS[colors[-1]], COLORS[colors[0]]
        overlay('color_di_left', f'Bg_Evolutionary_cost_{left}_b', evo, required=is_digimon)
        overlay('color_di_right', f'Bg_Evolutionary_cost_{right}_d', evo, required=is_digimon)
        for code in colors:
            color = COLORS[code]
            overlay('bian_' + color, 'CC_' + color, evo, required=is_digimon)
    return layers

def paint_symbols(canvas, recipe, assets):
    """Paint the resolved symbols over the native illustration for offline inspection."""
    for _, _, texture, (cx, cy), size, rotation in symbol_layers(canvas.size, recipe, assets):
        image = texture.resize(size, Image.Resampling.LANCZOS)
        if rotation:
            image = image.rotate(-rotation, Image.Resampling.BICUBIC, expand=True)
        canvas.alpha_composite(image, (round(cx - image.width / 2), round(cy - image.height / 2)))
    return canvas
