#!/usr/bin/env python3
"""Inventory Alysion's installed or saved Android packages, without executing them."""
import argparse
import collections
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import zipfile

PACKAGE = 'com.bandai.digimonalysionw'
MIB = 1024 * 1024
MAX_ARCHIVE = 2 * 1024 * MIB
MAX_SESS_BYTES = 4 * 1024 * MIB
CARD = r'(?:BT|EX|ST|SD|BD|LM|P|RB|PB)\d{0,3}-\d{2,4}'
# A numbered printing or a locale can follow the ID. Icons, frame fragments and masks cannot.
CARD_FILE = re.compile(rf'(?P<id>{CARD})(?:[-_]\d{{4,12}})?(?:[-_](?:KO|KR|JP|JA|EN|CN|ZH))?', re.I)
METADATA_NAME = re.compile(rb'(?<![A-Za-z0-9_-])(' + CARD.encode() +
                           rb'(?:[-_]\d{4,12})?(?:[-_](?:KO|KR|JP|JA|EN|CN|ZH))?\.(?:png|webp|jpe?g))\b', re.I)
LOCALE = re.compile(r'(?:^|[/._-])(ko|kr|ja|jp|en|zh|cn)(?=$|[/._-])', re.I)
IMAGE_SUFFIXES = {'.png', '.jpg', '.jpeg', '.webp'}
LANGUAGES = {'ko': 'ko', 'kr': 'ko', 'ja': 'ja', 'jp': 'ja', 'en': 'en', 'zh': 'zh', 'cn': 'zh'}


def locale_hint(name):
    found = {LANGUAGES[match.lower()] for match in LOCALE.findall(name)}
    return next(iter(found)) if len(found) == 1 else 'unknown'


def image_type(head):
    if head.startswith(b'\x89PNG\r\n\x1a\n') and head[12:16] == b'IHDR':
        return 'png'
    if head.startswith(b'\xff\xd8\xff'):
        return 'jpg'
    if head.startswith(b'RIFF') and head[8:12] == b'WEBP' and head[12:16] in (b'VP8 ', b'VP8L', b'VP8X'):
        return 'webp'
    return None


def safe_name(member):
    parts = member.filename.split('/')
    return (len(member.filename) <= 1024 and not any(p in ('', '.', '..') for p in parts)
            and not any(ord(c) < 32 or c in '\\:' for c in member.filename)
            and not stat.S_ISLNK(member.external_attr >> 16) and not member.flag_bits & 1)


def check_directory_size(path):
    # zipfile materializes the central directory when opened. Bound it before that allocation.
    size = path.stat().st_size
    if size > MAX_ARCHIVE:
        raise ValueError(f'패키지가 2 GiB를 초과합니다: {path.name}')
    with path.open('rb') as handle:
        handle.seek(max(0, size - 65557))
        tail = handle.read()
    marker = tail.rfind(b'PK\x05\x06')
    if marker < 0 or marker + 22 > len(tail):
        raise ValueError(f'ZIP 디렉터리가 없습니다: {path.name}')
    _, disk, start_disk, _, count, length, _, _ = struct.unpack_from('<4s4H2LH', tail, marker)
    if disk or start_disk or count > 60000 or length > 20 * MIB:
        raise ValueError(f'패키지 디렉터리 한도를 초과했거나 분할 ZIP입니다: {path.name}')


class Inventory:
    def __init__(self, scratch, export):
        self.scratch = scratch
        self.export = export
        self.archives = []
        self.expanded = 0
        self.entries = 0
        self.manifest_bytes = 0
        self.export_bytes = 0
        self.exports = 0

    def scan(self, path, label, nested=False):
        check_directory_size(path)
        if len(self.archives) >= 256:
            raise ValueError('패키지 개수가 256개를 초과합니다.')
        report = {'package': label, 'counts': collections.Counter(), 'candidates': [],
                  'unityFS': [], 'metadata': [], 'bundleNameHints': [], 'skipped': collections.Counter()}
        self.archives.append(report)
        with zipfile.ZipFile(path) as archive:
            self.entries += len(archive.infolist())
            if self.entries > 120000:
                raise ValueError('압축 파일의 전체 항목 수가 120,000개를 초과합니다.')
            for entry in archive.infolist():
                if entry.is_dir():
                    continue
                if not safe_name(entry):
                    report['skipped']['unsafeOrEncrypted'] += 1
                    continue
                name = entry.filename
                suffix = PurePosixPath(name).suffix.lower()
                if entry.file_size > MAX_ARCHIVE or entry.file_size > 20 * MIB and entry.file_size > max(1, entry.compress_size) * 300:
                    report['skipped']['sizeOrCompression'] += 1
                    continue
                with archive.open(entry) as stream:
                    head = stream.read(64)
                    if not nested and suffix in {'.apk', '.obb'} and head.startswith(b'PK\x03\x04'):
                        self.expanded += entry.file_size
                        if self.expanded > MAX_SESS_BYTES:
                            raise ValueError('내부 패키지 합계 크기가 4 GiB를 초과합니다.')
                        with tempfile.TemporaryDirectory(dir=self.scratch) as d:
                            inner = Path(d) / 'split.apk'
                            with inner.open('xb') as out:
                                out.write(head)
                                shutil.copyfileobj(stream, out, MIB)
                            self.scan(inner, label + '!' + name, True)
                        report['counts']['nestedPackage'] += 1
                    elif head.startswith(b'UnityFS\x00'):
                        report['counts']['unityFS'] += 1
                        report['unityFS'].append(name)
                    elif head[:12] == b'\0' * 11 + b'\x16' and len(head) >= 48 and int.from_bytes(head[24:32], 'big') == entry.file_size:
                        report['counts']['unitySerializedFileV22'] += 1
                    elif image_type(head):
                        self.image(report, entry, head, stream)
                    elif suffix in {'.json', '.xml', '.bytes', '.txt', '.csv'}:
                        if entry.file_size > 16 * MIB or self.manifest_bytes + entry.file_size > 128 * MIB:
                            report['skipped']['metadataReadLimit'] += 1
                            continue
                        self.manifest_bytes += entry.file_size
                        names = {m.group(1).decode('ascii') for m in METADATA_NAME.finditer(head + stream.read())}
                        if names:
                            report['metadata'].append({
                                'member': name, 'imageNameReferences': len(names),
                                'distinctCardIds': len({CARD_FILE.fullmatch(PurePosixPath(n).stem).group('id').upper() for n in names}),
                                'localeFilenameHints': dict(collections.Counter(locale_hint(n) for n in names)),
                                'examples': sorted(names)[:8]
                            })
                        report['counts']['metadataChecked'] += 1
                    else:
                        if suffix in {'.bundle', '.unity3d', '.obb', '.assets', '.ress'}:
                            report['bundleNameHints'].append(name)
                        report['counts']['other'] += 1

    def image(self, report, entry, head, stream):
        report['counts']['standaloneImage'] += 1
        name = entry.filename
        member = PurePosixPath(name)
        card = CARD_FILE.fullmatch(member.stem)
        if not card or member.suffix.lower() not in IMAGE_SUFFIXES:
            return
        ext = image_type(head)
        if member.suffix.lower().lstrip('.').replace('jpeg', 'jpg') != ext:
            report['skipped']['imageSuffixMismatch'] += 1
            return
        record = {'member': name, 'id': card.group('id').upper(), 'localeHint': locale_hint(name), 'size': entry.file_size}
        report['candidates'].append(record)
        if self.export is None:
            return
        if entry.file_size > 32 * MIB or self.export_bytes + entry.file_size > 512 * MIB:
            report['skipped']['exportSizeLimit'] += 1
            return
        data = head + stream.read()
        if len(data) != entry.file_size:
            raise ValueError('카드 이미지 길이가 디렉터리 기록과 일치하지 않습니다.')
        self.exports += 1
        self.export_bytes += len(data)
        filename = f"{self.exports:05}-{record['id']}-{record['localeHint']}.{ext}"
        with (self.export / filename).open('xb') as out:
            out.write(data)
        record.update(file=filename, sha256=hashlib.sha256(data).hexdigest())


def installed_packages(serial, scratch):
    cli = ['adb', *(['-s', serial] if serial else [])]
    def adb(*args, timeout=30):
        return subprocess.run([*cli, *args], check=True, capture_output=True, text=True, timeout=timeout).stdout.strip()
    result = adb('shell', 'pm', 'path', PACKAGE).splitlines()
    if not result or len(result) > 128:
        raise ValueError(f'{PACKAGE} 설치 패키지를 찾을 수 없습니다.')
    pulled = []
    total = 0
    for index, line in enumerate(result):
        if not re.fullmatch(r'package:/[a-zA-Z0-9_~+=./-]+\.apk', line) or '..' in line:
            raise ValueError('Android가 반환한 패키지 경로를 확인할 수 없습니다.')
        remote = line[len('package:'):]
        size = int(adb('shell', 'stat', '-c', '%s', remote))
        total += size
        if size > MAX_ARCHIVE or total > MAX_SESS_BYTES:
            raise ValueError('설치 패키지의 크기 한도를 초과합니다.')
        path = scratch / f'{index:03}.apk'
        adb('pull', remote, str(path), timeout=240)
        pulled.append((path, PurePosixPath(remote).name))
    return pulled


def main():
    args = argparse.ArgumentParser(description='알리시온 APK 카드 이미지·Unity 번들·파일명 참조 조사 (JSON 출력)')
    args.add_argument('packages', type=Path, nargs='*', help='APK, split APK, APKS 또는 XAPK')
    args.add_argument('--adb', action='store_true', help='연결된 기기의 설치 APK를 읽기')
    args.add_argument('--serial', help='ADB 기기 시리얼')
    args.add_argument('--export', type=Path, metavar='NEW_DIR', help='번호가 붙은 독립 카드 이미지 후보를 새 폴더에 저장')
    opt = args.parse_args()
    if bool(opt.packages) == opt.adb or opt.serial and not opt.adb:
        args.error('파일 경로 또는 --adb 중 하나를 선택하세요. --serial은 --adb와 함께 사용합니다.')
    if opt.export and (opt.export.exists() or opt.export.is_symlink() or not opt.export.parent.is_dir()):
        args.error('--export에는 기존 상위 디렉터리 아래에 새로 생성할 폴더 경로를 지정하세요.')
    with tempfile.TemporaryDirectory(prefix='diddak-apk-') as temp:
        scratch = Path(temp)
        files = installed_packages(opt.serial, scratch) if opt.adb else [(p, p.name) for p in opt.packages]
        if sum(p.stat().st_size for p, _ in files) > MAX_SESS_BYTES:
            raise ValueError('패키지 합계 크기가 4 GiB를 초과합니다.')
        inventory = Inventory(scratch, opt.export)
        if opt.export:
            opt.export.mkdir(mode=0o700)
        try:
            for path, label in files:
                inventory.scan(path, label)
        except BaseException:
            if opt.export:
                shutil.rmtree(opt.export)
            raise
        print(json.dumps({'packages': inventory.archives, 'exported': inventory.exports}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(f'ADB 오류: {error.stderr.strip() or error.returncode}')
    except (ValueError, OSError, zipfile.BadZipFile, NotImplementedError, subprocess.TimeoutExpired) as error:
        sys.exit(f'분석 실패: {error}')
