import { CARD_ID, canonicalCardId } from '../../shared/card-data.mjs';
import { gameEffectSections } from '../../shared/game-effects.mjs';
import type { Art, CardEffectSection } from '../model';
import { cardDetail, PERSONAL_ART_CREDIT } from './card-details';

const GAME_ART_CREDIT = '가져온 게임 이미지';
const storeName = 'artwork';

async function withArtStore(mode: IDBTransactionMode, queue: (store: IDBObjectStore) => void) {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('di-ddak-personal-art', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onerror = () => reject(new Error('이 기기의 카드 이미지 저장소를 열 수 없습니다.'));
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(storeName, mode);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => {
        db.close();
        reject(new Error('카드 이미지를 처리하지 못했습니다. 브라우저 저장 공간과 권한을 확인하세요.'));
      };
      try { queue(tx.objectStore(storeName)); }
      catch (error) { tx.abort(); reject(error); }
    };
  });
}

export async function readPersonalArt(ids: string[]): Promise<Record<string, Art>> {
  const found: Record<string, Art> = {};
  const game: Record<string, Art> = {};
  if (ids.length) await withArtStore('readonly', store => {
    for (const id of new Set(ids.filter(id => CARD_ID.test(id)).map(canonicalCardId))) {
      const request = store.get(id);
      request.onsuccess = () => {
        if (typeof request.result === 'string') found[id] = { credit: PERSONAL_ART_CREDIT, url: request.result };
      };
      const exported = store.get('game:' + id);
      exported.onsuccess = () => {
        const art = exported.result;
        if (art?.credit === GAME_ART_CREDIT && typeof art.url === 'string') {
          game[id] = { url: art.url, credit: GAME_ART_CREDIT, gameEffects: gameEffectSections(art.gameEffects) };
        }
      };
    }
  });
  for (const [id, art] of Object.entries(game)) {
    found[id] = found[id] ? { ...found[id], alternate: art, gameEffects: art.gameEffects } : art;
  }
  return found;
}

export async function localCardEffects(): Promise<Record<string, CardEffectSection[]>> {
  const personal: Record<string, CardEffectSection[]> = {};
  const stored = withArtStore('readonly', store => {
    const request = store.openCursor(IDBKeyRange.bound('game:', 'game;', false, true));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const id = String(cursor.key).slice('game:'.length);
      const art = cursor.value;
      if (CARD_ID.test(id) && art?.credit === GAME_ART_CREDIT && typeof art.url === 'string') {
        const sections = gameEffectSections(art.gameEffects);
        if (sections) personal[id] = sections;
      }
      cursor.continue();
    };
  });
  const [saved, downloaded] = await Promise.allSettled([window.scanner.savedCardEffects?.(), stored]);
  return {
    ...(saved.status === 'fulfilled' ? saved.value : {}),
    ...(downloaded.status === 'fulfilled' ? personal : {})
  };
}

async function rasterImage(file: File, preserveWebp = false) {
  if (!file.size || file.size > 20 * 1024 * 1024) throw new Error('20 MB 이하의 카드 이미지를 선택하세요.');
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte);
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const header = String.fromCharCode(...bytes);
  const webp = header.startsWith('RIFF') && header.endsWith('WEBP');
  if ((preserveWebp && !webp) || (!png && !jpeg && !webp)) {
    throw new Error('PNG, JPG 또는 WebP 카드 이미지를 선택하세요.');
  }
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('이미지를 읽을 수 없습니다.'); });
  try {
    const scale = Math.min(1, 1680 / Math.max(bitmap.width, bitmap.height));
    if (preserveWebp && scale === 1) {
      return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('이미지를 읽을 수 없습니다.'));
        reader.readAsDataURL(new Blob([file], { type: 'image/webp' }));
      });
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('카드 이미지를 처리할 수 없습니다.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/webp', 0.94);
  } finally { bitmap.close(); }
}

type FolderProgress = { total: number; processed: number; added: number; updated: number; existing: number; skipped: number; failed: number };
type ExportEntry = { file?: string; sha256?: string; effects?: unknown };

async function exportEntries(manifest?: File): Promise<Record<string, ExportEntry> | null> {
  if (!manifest || manifest.size > 2 * 1024 * 1024) return null;
  try {
    const index = JSON.parse(await manifest.text());
    return index?.format === 'di-ddak-game-art-v1' && index.package === 'com.bandai.digimonalysionw' &&
      index.language === 'ko' && index.cards && typeof index.cards === 'object' && !Array.isArray(index.cards) ? index.cards : null;
  } catch { return null; }
}

async function matchesExport(file: File, sha256: string) {
  if (!/^[a-f0-9]{64}$/.test(sha256) || !crypto.subtle) return false;
  const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('') === sha256;
}

async function saveFolderGame(id: string, file: File, sha256: string, rawEffects: unknown): Promise<'added' | 'updated' | 'existing' | 'failed'> {
  if (!await matchesExport(file, sha256)) return 'failed';
  const key = 'game:' + id;
  const gameEffects = gameEffectSections(rawEffects);
  let old: (Art & { sha256: string }) | undefined;
  await withArtStore('readonly', store => {
    const lookup = store.get(key);
    lookup.onsuccess = () => { old = lookup.result; };
  });
  const sameImage = old?.sha256 === sha256;
  if (sameImage && (gameEffects === undefined || JSON.stringify(gameEffects) === JSON.stringify(old?.gameEffects))) return 'existing';
  const url = sameImage && old ? old.url : await rasterImage(file, true);
  await withArtStore('readwrite', store => { store.put({ url, credit: GAME_ART_CREDIT, sha256, gameEffects }, key); });
  return old ? 'updated' : 'added';
}

export async function importArtFolder(files: File[], report: (progress: FolderProgress) => void) {
  const selectedRoot = files[0]?.webkitRelativePath.split('/')[0];
  const directChild = (file: File) => file.webkitRelativePath === selectedRoot + '/' + file.name;
  const manifest = files.find(file => directChild(file) && file.name === 'manifest.json');
  const entries = await exportEntries(manifest);
  const candidates = files.filter(file => file !== manifest);
  const progress = { total: candidates.length, processed: 0, added: 0, updated: 0, existing: 0, skipped: 0, failed: 0 };
  report({ ...progress });
  const existingIds = new Set<IDBValidKey>();
  await withArtStore('readonly', store => {
    const keys = store.getAllKeys();
    keys.onsuccess = () => { for (const key of keys.result) existingIds.add(key); };
  });

  for (const file of candidates) {
    try {
      const name = /^([a-z0-9-]+)\.(?:webp|png|jpe?g)$/i.exec(file.name);
      const id = name && canonicalCardId(name[1].toUpperCase());
      if (!directChild(file) || !id || !CARD_ID.test(id) || !cardDetail(id)) {
        progress.skipped++;
        continue;
      }
      const entry = entries?.[id];
      if (file.size > 20 * 1024 * 1024) {
        progress.failed++;
        continue;
      }
      if (entry?.file === file.name && file.name === id + '.webp' && typeof entry.sha256 === 'string') {
        const result = await saveFolderGame(id, file, entry.sha256, entry.effects);
        progress[result]++;
        if (result !== 'failed') existingIds.add('game:' + id);
        continue;
      }
      if (existingIds.has(id) || existingIds.has('game:' + id)) {
        progress.existing++;
        continue;
      }
      const url = await rasterImage(file);
      // Keep a manual edit made in another tab while this image was decoding.
      let added = false;
      await withArtStore('readwrite', store => {
        const check = store.getKey(id);
        check.onsuccess = () => {
          if (check.result === undefined) {
            store.add(url, id);
            added = true;
          }
        };
      });
      existingIds.add(id);
      if (added) progress.added++;
      else progress.existing++;
    } catch { progress.failed++; }
    finally { progress.processed++; report({ ...progress }); }
  }
  return progress;
}

export async function localCardArt(ids: string[]): Promise<Record<string, Art>> {
  const keys = [...new Set(ids.filter(id => CARD_ID.test(id)).map(canonicalCardId))];
  if (!keys.length) return {};
  const personal = await readPersonalArt(keys).catch(() => ({} as Record<string, Art>));
  const missing = keys.filter(id => personal[id]?.gameEffects === undefined);
  const photos: Record<string, Art> = {};
  if (window.scanner.savedCardArt) {
    for (let i = 0; i < missing.length; i += 24) {
      Object.assign(photos, await window.scanner.savedCardArt(missing.slice(i, i + 24)).catch(() => ({})));
    }
  }
  for (const [id, art] of Object.entries(personal)) {
    const phone = photos[id];
    photos[id] = phone ? { ...art, alternate: art.alternate ?? phone, gameEffects: art.gameEffects ?? gameEffectSections(phone.gameEffects) } : art;
  }
  return photos;
}
