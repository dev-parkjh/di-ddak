export type CaptureSession = {
  id: string;
  createdAt: string;
  frames: { file: string; offset: number }[];
  complete: boolean;
  published: boolean;
  warning?: string;
  account?: string;
};

const databaseName = 'di-ddak-usb-captures';
let connection: Promise<IDBDatabase> | undefined;

function database(): Promise<IDBDatabase> {
  if (!connection) connection = new Promise((resolve, reject) => {
    const open = indexedDB.open(databaseName, 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore('sessions', { keyPath: 'id' });
      open.result.createObjectStore('frames');
    };
    open.onerror = () => {
      connection = undefined;
      reject(new Error('이 브라우저에서 USB 캡처 저장소를 열 수 없습니다.'));
    };
    open.onsuccess = () => {
      const db = open.result;
      db.onversionchange = () => { db.close(); connection = undefined; };
      resolve(db);
    };
  });
  return connection!;
}

async function readValue<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const request = tx.objectStore(store).get(key);
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error ?? new Error('저장된 USB 캡처를 읽지 못했습니다.'));
  });
}

async function change(stores: string[], action: (tx: IDBTransaction) => void): Promise<void> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error?.name === 'QuotaExceededError'
      ? new Error('브라우저 저장 공간이 부족합니다. 이번에 저장된 USB 촬영은 다시 분석할 수 있습니다.')
      : tx.error ?? new Error('USB 캡처를 브라우저에 저장하지 못했습니다.'));
    try { action(tx); } catch (error) { tx.abort(); reject(error); }
  });
}

export const captureSession = (id: string) => readValue<CaptureSession>('sessions', id);

export async function newestDraft(after: string, account?: string): Promise<CaptureSession | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('sessions');
    const request = tx.objectStore('sessions').getAll();
    tx.oncomplete = () => resolve((request.result as CaptureSession[]).filter(s => s.account === account && !s.published && s.createdAt > after)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]);
    tx.onabort = () => reject(tx.error);
  });
}

export async function frameBlob(id: string, file: string): Promise<Blob> {
  const png = await readValue<Blob>('frames', [id, file]);
  if (!png) throw new Error('이 브라우저에 해당 카드의 USB 원본 화면이 없습니다.');
  return png;
}

export function storeFrame(session: CaptureSession, file: string, png: Blob) {
  return change(['sessions', 'frames'], tx => {
    tx.objectStore('frames').put(png, [session.id, file]);
    tx.objectStore('sessions').put(session);
  });
}

export const storeSession = (session: CaptureSession) => change(['sessions'], tx => {
  tx.objectStore('sessions').put(session);
});

export function keepCaptures(ids: (string | undefined)[], account?: string) {
  return change(['sessions', 'frames'], tx => {
    const sessions = tx.objectStore('sessions');
    const request = sessions.getAll();
    request.onsuccess = () => {
      for (const { id, account: owner } of request.result as CaptureSession[]) {
        if (owner !== account || ids.includes(id)) continue;
        sessions.delete(id);
        tx.objectStore('frames').delete(IDBKeyRange.bound([id, ''], [id, '\uffff']));
      }
    };
  });
}

// PNG is already compressed. Write ZIP stored entries around the original Blobs
// without buffering another copy of every screenshot in JavaScript memory.
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let bits = i;
  for (let j = 0; j < 8; j++) bits = (bits >>> 1) ^ (bits & 1 ? 0xedb88320 : 0);
  return bits >>> 0;
});

async function crc32(file: Blob): Promise<number> {
  let sum = 0xffffffff;
  const reader = file.stream().getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (const byte of value) sum = (sum >>> 8) ^ crcTable[(sum ^ byte) & 255];
    }
  } finally { reader.releaseLock(); }
  return (sum ^ 0xffffffff) >>> 0;
}

export async function captureZip(session: CaptureSession, manifest: unknown): Promise<Blob> {
  const records: BlobPart[] = [];
  const directory: Uint8Array<ArrayBuffer>[] = [];
  const names = ['manifest.json', ...session.frames.map(frame => frame.file)];
  let offset = 0;
  let directorySize = 0;
  for (const path of names) {
    const data = path === 'manifest.json' ? new Blob([JSON.stringify(manifest, null, 2)]) : await frameBlob(session.id, path);
    if (offset + data.size + 256 >= 0xffffffff) throw new Error('USB 캡처가 ZIP 파일의 4 GB 한도를 넘습니다.');
    const name = new TextEncoder().encode(path);
    const crc = await crc32(data);
    const local = new Uint8Array(30 + name.length);
    const header = new DataView(local.buffer);
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(12, 33, true); // 1980-01-01 DOS date
    header.setUint32(14, crc, true);
    header.setUint32(18, data.size, true);
    header.setUint32(22, data.size, true);
    header.setUint16(26, name.length, true);
    local.set(name, 30);
    const central = new Uint8Array(46 + name.length);
    const entry = new DataView(central.buffer);
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    central.set(local.subarray(4, 28), 6);
    entry.setUint32(42, offset, true);
    central.set(name, 46);
    records.push(local, data);
    directory.push(central);
    offset += local.length + data.size;
    directorySize += central.length;
  }
  if (offset + directorySize >= 0xffffffff) throw new Error('USB 캡처가 ZIP 파일의 4 GB 한도를 넘습니다.');
  const end = new Uint8Array(22);
  const info = new DataView(end.buffer);
  info.setUint32(0, 0x06054b50, true);
  info.setUint16(8, names.length, true);
  info.setUint16(10, names.length, true);
  info.setUint32(12, directorySize, true);
  info.setUint32(16, offset, true);
  return new Blob([...records, ...directory, end], { type: 'application/zip' });
}
