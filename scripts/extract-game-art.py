"""Read Korean card textures from the installed game's local YooAsset cache."""
import argparse
from collections import Counter
from contextlib import contextmanager
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

PACKAGE = "com.bandai.digimonalysionw"
REMOTE = f"/sdcard/Android/data/{PACKAGE}/files/yoo/MainResourcePackage"
BUNDLE = re.compile(rb'mainresourcepackage_assets_art_smallsize_ko_[a-z0-9_]+\.bundle')
ILLUSTRATION_BUNDLE = re.compile(rb'mainresourcepackage_assets_art_fcards_\d+\.bundle')
TEXT_DB = re.compile(rb'mainresourcepackage_assets_art_db_chinese_bytes\.bundle')
MANIFEST_NAME = re.compile(r'MainResourcePackage_(\d+(?:\.\d+)*)\.bytes')
TEXTURE = re.compile(r'Assets/Art/Smallsize/KO/[A-Za-z0-9_]+/([A-Z]+\d*-\d+)-(\d+)-KO\.png')
ILLUSTRATION = re.compile(r'Assets/Art/fcards/[^/]+/([A-Z]+\d*-\d+)D_main1\.png')
CATALOG = Path(__file__).resolve().parents[1] / 'data' / 'card-details.json'


def user_directory():
    if os.getenv('DI_DDAK_USER_DATA'):
        return Path(os.environ['DI_DDAK_USER_DATA'])
    if sys.platform == 'darwin':
        return Path.home() / 'Library' / 'Application Support' / '디딱'
    if sys.platform == 'win32':
        return Path(os.environ.get('APPDATA', Path.home() / 'AppData' / 'Roaming')) / '디딱'
    return Path(os.environ.get('XDG_CONFIG_HOME', Path.home() / '.config')) / '디딱'


def canonical(card):
    group, number = card.split('-')
    if group.startswith(('BD', 'SD')):
        group = group[:2] + str(int(group[2:]))
        return f'{group}-{int(number):0{3 if group.startswith("BD") else 2}d}'
    return card


def korean_bundles(manifest, pattern=BUNDLE):
    # YooAsset v2 bundle entries store a 4-byte CRC and then the 16-byte file hash.
    if not manifest.startswith(b'OOY\x00') or len(manifest) > 32 * 1024**2:
        raise ValueError('지원하는 YooAsset 매니페스트 형식을 확인할 수 없습니다.')
    found = {}
    for match in pattern.finditer(manifest):
        pos = match.end() + 4
        if len(manifest) >= pos + 16:
            found[match[0].decode('ascii')] = manifest[pos:pos + 16].hex()
    if not found and pattern is BUNDLE:
        raise ValueError('매니페스트에서 한국어 카드 번들을 찾지 못했습니다.')
    return found


def from_device(serial, command, temporary, patterns=(BUNDLE, TEXT_DB)):
    adb = [command] + (['-s', serial] if serial else [])
    def run(*args):
        result = subprocess.run(adb + list(args), capture_output=True, timeout=120)
        if result.returncode:
            raise ValueError(result.stderr.decode(errors='replace').strip() or 'ADB 명령에 실패했습니다.')
        return result.stdout
    names = run('shell', 'ls', REMOTE + '/ManifestFiles').decode().splitlines()
    versions = [(tuple(map(int, match[1].split('.'))), name) for name in names
                if (match := MANIFEST_NAME.fullmatch(name))]
    if not versions:
        raise ValueError('폰에서 게임의 리소스 매니페스트를 찾지 못했습니다.')
    name = max(versions)[1]
    manifest = run('exec-out', 'cat', f'{REMOTE}/ManifestFiles/{name}')
    cached = set(run('shell', 'find', REMOTE + '/BundleFiles', '-name', '__data').decode().splitlines())
    directory = Path(temporary)
    needed = {digest for pattern in patterns for digest in korean_bundles(manifest, pattern).values()}
    for digest in needed:
        rel = f'{digest[:2]}/{digest}/__data'
        remote = f'{REMOTE}/BundleFiles/{rel}'
        if remote in cached:
            file = directory / rel
            file.parent.mkdir(parents=True, exist_ok=True)
            run('pull', remote, str(file))
    return manifest, directory


@contextmanager
def locked_output(output):
    """Serialize writes to the same export directory across desktop platforms."""
    output.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (output.parent / ('.' + output.name + '.lock')).open('a+b') as lock:
        try:
            if os.name == 'nt':
                import msvcrt
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            raise ValueError('같은 폴더로 게임 파일을 가져오는 중입니다.') from error
        yield


def atomic_write(path, content):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        try:
            temp.write(content)
            temp.close()
            os.replace(temp.name, path)
        finally:
            Path(temp.name).unlink(missing_ok=True)


def illustration_key(card):
    group, number = card.split('-')
    kind, edition = re.fullmatch(r'([A-Z]+)(\d*)', group).groups()
    return kind, int(edition or 0), int(number)


def export_illustrations(manifest, bundles, output, known):
    import UnityPy
    from PIL import Image, ImageChops

    ids = {illustration_key(card): card for card in known}
    if len(ids) != len(known):
        raise ValueError('원화와 대조할 카드 번호가 중복됩니다.')
    images = {}
    for digest in korean_bundles(manifest, ILLUSTRATION_BUNDLE).values():
        bundle = bundles / digest[:2] / digest / '__data'
        if not bundle.is_file():
            continue
        for path, obj in UnityPy.load(str(bundle)).container.items():
            match = ILLUSTRATION.fullmatch(path)
            if obj.type.name != 'Texture2D' or not match:
                continue
            card = ids.get(illustration_key(match[1]))
            if not card:
                continue
            texture = obj.read()
            if min(texture.m_Width, texture.m_Height) < 200:
                continue
            if card in images:
                raise ValueError(f'대표 원화가 여러 장입니다: {card}')
            art = texture.image.convert('RGBA')
            white = Image.new('RGBA', art.size, 'white')
            picture = Image.alpha_composite(white, art).convert('RGB')
            matte = ImageChops.difference(picture, white.convert('RGB')).convert('L')
            crop = matte.point(lambda value: 255 if value > 12 else 0).getbbox()
            if crop and crop[2] - crop[0] >= art.width * .7 and crop[3] - crop[1] >= art.height * .55:
                picture = picture.crop(crop)
            with io.BytesIO() as buffer:
                picture.save(buffer, 'WEBP', quality=94, method=4)
                images[card] = buffer.getvalue()
    missing = sorted(set(known) - images.keys())
    if missing:
        raise ValueError(f'대표 원화를 찾지 못한 카드 {len(missing)}종: {", ".join(missing[:12])}')
    output.mkdir(mode=0o755, parents=True, exist_ok=True)
    for card, image in sorted(images.items()):
        atomic_write(output / f'{card}.webp', image)
    print(f'웹 상세용 대표 원화 {len(images)}종 저장 · {output}')


def export_card_display(manifest, bundles, output, known):
    import UnityPy
    from game_effects import read_card_display
    from game_card_layers import load_card_layers

    data_bundle = next((bundles / digest[:2] / digest / '__data'
                        for digest in korean_bundles(manifest, TEXT_DB).values()), None)
    if data_bundle is None or not data_bundle.is_file():
        raise ValueError('카드 표시용 수치가 들어 있는 테이블 번들을 찾지 못했습니다.')
    display, printings = read_card_display(data_bundle, known)
    missing = sorted(set(known) - display.keys())
    if missing:
        raise ValueError('수치를 찾지 못한 카드: ' + ', '.join(missing[:12]))
    entries = {(card, entry['id']): entry for card, records in printings.items() for entry in records}
    primary_foils = set()
    for card, records in printings.items():
        foil = next((entry for entry in records if entry['kind'] == 'foil'), None)
        if foil:
            primary_foils.add((card, foil['id']))
    images = {}
    for digest in korean_bundles(manifest).values():
        bundle = bundles / digest[:2] / digest / '__data'
        if not bundle.is_file():
            continue
        for path, obj in UnityPy.load(str(bundle)).container.items():
            match = TEXTURE.fullmatch(path)
            if obj.type.name != 'Texture2D' or not match:
                continue
            card = canonical(match[1])
            key = card, match[2]
            entry = entries.get(key)
            if not entry:
                continue
            if 'image' in entry:
                raise ValueError(f'같은 가공 이미지가 여러 장입니다: {key}')
            if entry['kind'] == 'base' and entry == printings[card][0]:
                entry['image'] = f'game-card-art/{card}.webp'
                continue
            name = f'{card}.webp' if key in primary_foils else f'{card}_{match[2]}.webp'
            entry['image'] = f'game-card-display/{name}'
            with io.BytesIO() as buffer:
                obj.read().image.save(buffer, 'WEBP', lossless=True, method=2)
                images[name] = buffer.getvalue()
    missing = sorted(card for card, print_id in primary_foils if 'image' not in entries[card, print_id])
    if missing:
        raise ValueError('포일 원본을 찾지 못한 카드: ' + ', '.join(missing[:12]))
    if any('image' not in entry for entry in entries.values()):
        load_card_layers(data_bundle).add_shared_face_references(printings)
    output.mkdir(mode=0o755, parents=True, exist_ok=True)
    for name, image in sorted(images.items()):
        atomic_write(output / name, image)
    for name, records in [('cards.json', display), ('printings.json', printings)]:
        payload = json.dumps(records, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
        atomic_write(output / name, payload.encode('utf-8') + b'\n')
    print(f'카드 수치 {len(display)}종 · 가공 원본 {len(images)}종 · {output}')


def extract(manifest, bundles, output, known):
    import UnityPy
    output.mkdir(mode=0o700, parents=True, exist_ok=True)
    previous = {}
    if any(output.iterdir()):
        marker = output / 'manifest.json'
        previous = json.loads(marker.read_text('utf-8')) if marker.exists() else {}
        if (previous.get('format'), previous.get('package'), previous.get('language')) != ('di-ddak-game-art-v1', PACKAGE, 'ko'):
            raise ValueError('새 폴더 또는 이전에 디딱으로 추출한 폴더를 선택하세요.')
    choices = {}
    seen = set()
    missing_bundles = []
    sizes = Counter()
    for label, digest in sorted(korean_bundles(manifest).items()):
        source = bundles / digest[:2] / digest / '__data'
        if not source.is_file():
            missing_bundles.append(label)
            continue
        with source.open('rb') as stream:
            if stream.read(8) != b'UnityFS\0':
                raise ValueError(f'{label} 파일의 형식을 읽을 수 없습니다.')
        env = UnityPy.load(str(source))
        for key, obj in env.container.items():
            match = TEXTURE.fullmatch(key)
            if obj.type.name != 'Texture2D' or not match:
                continue
            card = canonical(match[1])
            seen.add(card)
            if card not in known:
                continue
            # A six-digit print number is the base printing. Longer ones are variants.
            rank = (len(match[2]), int(match[2]), key)
            if card in choices and choices[card][0] <= rank:
                continue
            image = obj.read().image
            if image.width < 80 or not 0.64 <= image.width / image.height <= 0.8:
                continue
            with io.BytesIO() as buffer:
                image.save(buffer, 'WEBP', lossless=True, method=2)
                data = buffer.getvalue()
            choices[card] = (rank, {'file': card + '.webp', 'sha256': hashlib.sha256(data).hexdigest(),
                                     'width': image.width, 'height': image.height}, data)
    if not choices:
        raise ValueError('현재 도감과 일치하는 한국어 카드 그림을 찾지 못했습니다.')
    records = {card: record for card, record in previous.get('cards', {}).items()
               if card in known and record.get('file') == card + '.webp' and (output / record['file']).is_file()}
    index = {'format': 'di-ddak-game-art-v1', 'package': PACKAGE, 'language': 'ko',
             'manifestSha256': hashlib.sha256(manifest).hexdigest(), 'cards': records}
    if not previous:
        atomic_write(output / 'manifest.json', json.dumps(index).encode())
    effects = {}
    effect_error = None
    for digest in korean_bundles(manifest, TEXT_DB).values():
        db = bundles / digest[:2] / digest / '__data'
        if db.is_file():
            from game_effects import read_effects
            try:
                effects = read_effects(db, known)
            except (ValueError, KeyError, OSError) as error:
                effect_error = str(error)
            break
    for card, (_, record, data) in sorted(choices.items()):
        if card in effects:
            record['effects'] = effects[card]
        atomic_write(output / record['file'], data)
        records[card] = record
        sizes[(record['width'], record['height'])] += 1
    atomic_write(output / 'manifest.json', json.dumps(index, ensure_ascii=False, indent=2).encode() + b'\n')
    print(f'도감 {len(known)}종 중 {len(choices)}종 저장 · 확인된 게임 이미지 번호 {len(seen)}종')
    print('해상도:', ', '.join(f'{w}×{h} ({n}종)' for (w,h),n in sorted(sizes.items())))
    if effects:
        print(f'한국어 효과 {sum(bool(s) for s in effects.values())}종 · 효과 없음 {sum(not s for s in effects.values())}종')
    elif effect_error:
        print('한국어 효과 판독 보류 · ' + effect_error)
    if missing_bundles:
        print(f'현재 캐시에 없는 한국어 번들 {len(missing_bundles)}개')
    if known - choices.keys():
        print('미확인 카드:', ', '.join(sorted(known - choices.keys())))
    print(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--serial', help='ADB Android 기기 시리얼')
    parser.add_argument('--adb-command', default='adb', help=argparse.SUPPRESS)
    parser.add_argument('--manifest', type=Path, help='이미 복사한 게임 매니페스트')
    parser.add_argument('--bundles', type=Path, help='매니페스트와 함께 복사한 BundleFiles 폴더')
    parser.add_argument('--output', type=Path)
    exports = parser.add_mutually_exclusive_group()
    exports.add_argument('--illustrations', action='store_true', help='웹 상세용 대표 원화를 저장')
    exports.add_argument('--card-display', action='store_true', help='카드 수치와 가공별 원본을 저장')
    args = parser.parse_args()
    if bool(args.manifest) != bool(args.bundles) or (args.serial and args.manifest):
        parser.error('--manifest 및 --bundles를 같이 제공하거나 USB 기기를 선택하세요.')
    known = json.loads(CATALOG.read_text('utf-8'))['cards'].keys()
    if args.illustrations:
        output = args.output or CATALOG.parent / 'game-card-illustrations'
        run_export = export_illustrations
    elif args.card_display:
        output = args.output or CATALOG.parent / 'game-card-display'
        run_export = export_card_display
    else:
        output = args.output or user_directory() / 'game-card-art'
        run_export = extract
    patterns = (ILLUSTRATION_BUNDLE,) if args.illustrations else (BUNDLE, TEXT_DB)
    with tempfile.TemporaryDirectory() as tmp:
        manifest, bundles = (args.manifest.read_bytes(), args.bundles) if args.manifest else from_device(args.serial, args.adb_command, tmp, patterns)
        with locked_output(output):
            run_export(manifest, bundles, output, known)


if __name__ == '__main__':
    try:
        main()
    except (ImportError, OSError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(f'게임 이미지 추출 실패: {error}')
