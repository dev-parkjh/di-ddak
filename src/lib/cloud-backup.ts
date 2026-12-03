import { initializeApp, type FirebaseOptions } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithCredential, signInWithPopup, signOut, type User } from 'firebase/auth';
import { doc, getDoc, getFirestore, runTransaction, serverTimestamp, Timestamp } from 'firebase/firestore/lite';
import { backupPayload, backupRevision, deviceCollectionSummary, emptyRevision, restoreBackup, syncDirection } from '../../shared/cloud-cardpool.mjs';
import { parseWebScan, readAccountCollection, readDeviceCollection, updateAccountCollection, useWebCollection } from '../web-collection';
import type { CollectionState, Scan, Scanner } from '../model';

type Backup = { revision: string; payload: string; updatedAt: Timestamp | null };
type SyncAction = 'sync' | 'device' | 'use-cloud' | 'use-local';
const noBackup: Backup = { revision: emptyRevision, payload: 'null', updatedAt: null };

export type BackupView = {
  phase: 'loading' | 'signed-out' | 'signing-in' | 'syncing' | 'ready' | 'conflict' | 'error';
  email?: string;
  updatedAt?: Date | null;
  deviceCollection?: ReturnType<typeof deviceCollectionSummary>;
  message?: string;
};

class BackupChanged extends Error {}

function describeError(error: unknown) {
  const code = (error as { code?: string } | null)?.code;
  switch (code) {
    case 'auth/popup-blocked': return '팝업을 허용한 뒤 Google 로그인을 다시 시도해 주세요.';
    case 'auth/network-request-failed':
    case 'unavailable':
    case 'deadline-exceeded': return '인터넷에 연결되면 다시 동기화합니다.';
    case 'auth/unauthorized-domain': return '현재 사이트 주소가 Google 로그인 설정에 등록되어 있지 않습니다.';
    case 'auth/operation-not-allowed': return 'Google 로그인이 아직 활성화되지 않았습니다.';
    case 'permission-denied': return '클라우드 카드풀에 접근할 수 없습니다. 동기화 설정을 확인해 주세요.';
    default: return error instanceof Error && !code ? error.message : '카드풀을 동기화하지 못했습니다. 다시 시도해 주세요.';
  }
}

export function createCloudBackup(config: FirebaseOptions, desktop: Scanner | undefined, callbacks: {
  blocked: () => boolean;
  lock: (locked: boolean) => void;
  show: (view: BackupView) => void;
  collection: (scan: Scan | null, signedIn: boolean) => void;
}) {
  const app = initializeApp(config, 'di-ddak-backup');
  const auth = getAuth(app);
  const database = getFirestore(app);
  const keyFor = (uid: string) => `account:${config.projectId}:${uid}`;
  const reference = (uid: string) => doc(database, 'cardpools', uid);
  let user: User | null | undefined;
  let activeUid: string | null | undefined;
  let disposed = false;
  let switching = false;
  let signingIn = false;
  let cancelLogin = false;
  let running = false;
  let pending = false;
  let queuedAction: SyncAction | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let conflict: { local: CollectionState; remote: Backup } | undefined;
  let displayedVersion: string | undefined;
  let updatedAt: Date | null = null;

  const stillSignedIn = (uid: string) => !disposed && auth.currentUser?.uid === uid && activeUid === uid;
  const readDevice = () => desktop?.cloudReadCollection?.('current') ?? readDeviceCollection();
  const readLocal = (key: string) => desktop?.cloudReadCollection?.(key) ?? readAccountCollection(key);
  const changeLocal = (key: string, expected: CollectionState, update: Partial<CollectionState>) => desktop?.cloudChangeCollection
    ? desktop.cloudChangeCollection(key, { cloudBase: expected.cloudBase, version: expected.version, scan: null, resetAt: '' }, update)
    : updateAccountCollection(key, expected, update);
  const show = (view: BackupView) => {
    if (!disposed) callbacks.show({ email: user ? user.email ?? 'Google 계정' : undefined, updatedAt, ...view });
  };

  async function readBackup(uid: string): Promise<Backup> {
    const value = (await getDoc(reference(uid))).data();
    if (!value) return noBackup;
    if (value.schema !== 1 || typeof value.payload !== 'string' || !(value.updatedAt instanceof Timestamp)
        || value.revision !== await backupRevision(value.payload)) {
      throw new Error('클라우드 카드풀 형식을 확인할 수 없습니다. 디딱을 새로고침해 주세요.');
    }
    return { revision: value.revision, payload: value.payload, updatedAt: value.updatedAt };
  }

  async function writeBackup(uid: string, expected: Backup, revision: string, payload: string) {
    if (new TextEncoder().encode(payload).length > 900_000) {
      throw new Error('카드풀이 클라우드 동기화 용량을 초과했습니다. 현재 카드풀을 JSON 파일로 내보낼 수 있습니다.');
    }
    const ref = reference(uid);
    await runTransaction(database, async transaction => {
      if (!stillSignedIn(uid)) throw new BackupChanged();
      const previous = (await transaction.get(ref)).data();
      const timestamp = previous?.updatedAt;
      const sameUpdate = expected.updatedAt === null ? previous === undefined
        : timestamp instanceof Timestamp && timestamp.isEqual(expected.updatedAt);
      if ((previous?.revision ?? emptyRevision) !== expected.revision
          || !sameUpdate) throw new BackupChanged();
      transaction.set(ref, { schema: 1, revision, payload, updatedAt: serverTimestamp() });
    });
    return new Date();
  }

  function wake() {
    if (disposed) return;
    clearTimeout(timer);
    timer = setTimeout(() => { void run(); }, 300);
  }

  async function run(requested?: SyncAction) {
    if (disposed || user === undefined) return;
    queuedAction = requested ?? queuedAction;
    if (switching || signingIn || callbacks.blocked()) return;
    const uid = user?.uid ?? null;
    const key = uid ? keyFor(uid) : 'current';
    if (activeUid !== uid) {
      switching = true;
      callbacks.lock(true);
      try {
        const local = desktop?.cloudUseCollection ? await desktop.cloudUseCollection(key)
          : uid ? await readLocal(key) : await readDevice();
        activeUid = uid;
        if (!desktop) useWebCollection(uid ? key : undefined);
        if (disposed || (auth.currentUser?.uid ?? null) !== uid) {
          wake();
          return;
        }
        conflict = undefined;
        updatedAt = null;
        displayedVersion = local.version;
        callbacks.collection(local.scan, Boolean(uid));
      } catch (error) {
        show({ phase: 'error', message: describeError(error) });
        return;
      } finally {
        switching = false;
        callbacks.lock(false);
      }
    }
    if (!uid) { show({ phase: 'signed-out' }); return; }
    if (running) { pending = true; return; }
    const action = queuedAction;
    queuedAction = undefined;
    running = true;
    try {
      const selectedConflict = conflict;
      if (action || updatedAt === null) show({ phase: 'syncing' });
      const remote = await readBackup(uid);
      if (!stillSignedIn(uid) || callbacks.blocked()) return;
      let local = await readLocal(key);
      const device = !local.scan && !remote.updatedAt ? await readDevice() : undefined;
      if (!stillSignedIn(uid) || callbacks.blocked()) return;
      updatedAt = remote.updatedAt?.toDate() ?? null;
      const deviceCollection = deviceCollectionSummary(device?.scan);
      if (action === 'device' && deviceCollection && device?.scan) {
        const next = await applyCollection(uid, key, local, device.scan);
        if (!next) throw new BackupChanged();
        local = next;
      }
      const payload = backupPayload(local.scan);
      const revision = await backupRevision(payload);
      let direction = syncDirection(revision, remote.revision, local.cloudBase);
      if (!stillSignedIn(uid) || callbacks.blocked()) return;
      if (selectedConflict && selectedConflict.remote.revision === remote.revision
          && selectedConflict.local.version === local.version && direction === 'conflict') {
        if (action === 'use-cloud') direction = 'download';
        if (action === 'use-local') direction = 'upload';
      }
      if (direction === 'conflict') {
        conflict = { local, remote };
        show({ phase: 'conflict' });
        return;
      }
      if (direction === 'download') {
        const scan = restoreBackup(remote.payload, local.scan, parseWebScan) as Scan | null;
        if (!await applyCollection(uid, key, local, scan, remote.revision)) throw new BackupChanged();
      } else {
        const writtenAt = direction === 'upload' ? await writeBackup(uid, remote, revision, payload) : null;
        if (!stillSignedIn(uid)) return;
        if (writtenAt) updatedAt = writtenAt;
        const saved = local.cloudBase === revision ? await readLocal(key) : await changeLocal(key, local, { cloudBase: revision });
        if (!saved) throw new BackupChanged();
        if (stillSignedIn(uid) && displayedVersion !== saved.version && !callbacks.blocked()) {
          displayedVersion = saved.version;
          callbacks.collection(saved.scan, true);
        }
      }
      conflict = undefined;
      if (stillSignedIn(uid)) show({ phase: 'ready', deviceCollection: local.scan ? undefined : deviceCollection });
    } catch (error) {
      if (error instanceof BackupChanged) pending = true;
      else if ((auth.currentUser?.uid ?? null) === uid) show({ phase: 'error', message: describeError(error) });
    } finally {
      running = false;
      if (pending) { pending = false; wake(); }
    }
  }

  async function applyCollection(uid: string, key: string, local: CollectionState, scan: Scan | null, cloudBase?: string) {
    if (!stillSignedIn(uid) || callbacks.blocked()) return null;
    callbacks.lock(true);
    try {
      const saved = await changeLocal(key, local, {
        scan, ...(cloudBase !== undefined ? { cloudBase } : {}),
        ...(!scan ? { resetAt: new Date().toISOString() } : {})
      });
      if (saved && stillSignedIn(uid)) {
        displayedVersion = saved.version;
        callbacks.collection(saved.scan, true);
      }
      return saved;
    } finally {
      callbacks.lock(false);
    }
  }

  const stopAuth = onAuthStateChanged(auth, value => {
    if (user?.uid !== value?.uid) queuedAction = undefined;
    user = value;
    void run();
  });
  const interval = setInterval(() => { if (auth.currentUser && !document.hidden) wake(); }, 60_000);
  window.addEventListener('focus', wake);
  window.addEventListener('online', wake);

  return {
    wake,
    sync: () => run('sync'),
    copyDevice: () => run('device'),
    useCloud: () => run('use-cloud'),
    useLocal: () => run('use-local'),
    async login() {
      if (signingIn) return;
      signingIn = true;
      cancelLogin = false;
      show({ phase: 'signing-in' });
      try {
        if (desktop?.cloudLogin) {
          const response = await desktop.cloudLogin();
          if (!cancelLogin && !disposed) {
            const { idToken, accessToken } = typeof response === 'string' ? { idToken: response } : response;
            await signInWithCredential(auth, GoogleAuthProvider.credential(idToken, accessToken));
          }
        } else {
          const provider = new GoogleAuthProvider();
          provider.setCustomParameters({ prompt: 'select_account' });
          await signInWithPopup(auth, provider);
        }
      } catch (error) {
        if (!cancelLogin) {
          if ((error as { code?: string })?.code === 'auth/popup-closed-by-user') show({ phase: 'signed-out' });
          else show({ phase: 'error', message: describeError(error) });
        }
      } finally {
        signingIn = false;
        if (auth.currentUser) wake();
        else if (cancelLogin) show({ phase: 'signed-out' });
      }
    },
    async cancelLogin() {
      if (!signingIn || !desktop?.cloudCancelLogin) return;
      cancelLogin = true;
      try { await desktop.cloudCancelLogin(); }
      catch (error) { show({ phase: 'error', message: describeError(error) }); }
    },
    async logout() {
      try { await signOut(auth); }
      catch (error) { show({ phase: 'error', message: describeError(error) }); }
    },
    stop() {
      disposed = true;
      clearTimeout(timer);
      clearInterval(interval);
      stopAuth();
      window.removeEventListener('focus', wake);
      window.removeEventListener('online', wake);
    }
  };
}
