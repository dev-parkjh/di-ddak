import { importWebScan, isAccountCollection, readWebScan, restoreLocalWebScan } from './web-collection';
import type { Art, Device, Evidence, Progress, Scan, Scanner } from './model';

type ScanState = { id: string; status: 'running' | 'done' | 'failed'; progress: Progress; error?: string };
async function request<T>(action: string, args: Record<string, unknown> = {}): Promise<T> {
  const token = document.querySelector<HTMLMetaElement>('meta[name="di-ddak-local"]')?.content;
  if (!token) throw new Error('PC 웹 서버 연결이 필요합니다.');
  const response = await fetch('./api/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Diddak-Session': token }, body: JSON.stringify(args)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'PC 웹 서버에 연결할 수 없습니다. 페이지를 새로고침해 주세요.');
  return data.value;
}

let jobId = '';
const progressListeners = new Set<(progress: Progress) => void>();
const rememberSource = 'di-ddak-local-source';
const pendingJob = 'di-ddak-pending-scan';

async function useScan(scan: Scan) {
  const result = await restoreLocalWebScan(scan);
  if (result && !isAccountCollection()) localStorage.setItem(rememberSource, scan.id);
  return result;
}

async function followScan(state: ScanState): Promise<Scan> {
  const id = state.id;
  jobId = id;
  sessionStorage.setItem(pendingJob, id);
  try {
    while (state.status === 'running') {
      for (const notify of progressListeners) notify(state.progress);
      await new Promise(resolve => setTimeout(resolve, 850));
      const next = await request<ScanState | null>('scan-state');
      if (next?.id !== id) throw new Error('스캔 상태가 바뀌었습니다. 페이지를 새로고침해 현재 상태를 확인해 주세요.');
      state = next;
    }
    if (state.status === 'failed') {
      sessionStorage.removeItem(pendingJob);
      throw new Error(state.error || '스캔을 완료하지 못했습니다.');
    }
    const result = await useScan(await request<Scan>('scan-result', { id }));
    sessionStorage.removeItem(pendingJob);
    if (!result) throw new Error('초기화 이전의 스캔 결과입니다. 다시 스캔해 주세요.');
    return result;
  } finally {
    if (jobId === id) jobId = '';
  }
}

export async function currentLocalJob() {
  const state = await request<ScanState | null>('scan-state');
  if (state && (state.status === 'running' || state.id === sessionStorage.getItem(pendingJob))) return state;
  sessionStorage.removeItem(pendingJob);
  return null;
}
export const resumeLocalScan = followScan;

export function localScanner(base: Scanner): Scanner {
  return {
    ...base, platform: 'local-web',
    async initial() {
      const initial = await base.initial();
      if (isAccountCollection() || (initial.result && initial.result.id !== localStorage.getItem(rememberSource))) return initial;
      const local = await request<Scan | null>('latest');
      if (local && local.id !== initial.result?.id) initial.result = await useScan(local) ?? await readWebScan();
      return initial;
    },
    async importCollection(text, previous) {
      const scan = await importWebScan(text, previous);
      if (!isAccountCollection()) localStorage.removeItem(rememberSource);
      return scan;
    },
    devices: () => request<Device[]>('devices'),
    savedCardArt: ids => request<Record<string, Art>>('saved-card-art', { ids }),
    savedCardEffects: () => request('saved-card-effects'),
    identifyPrintings: (id, cardId) => request<Record<number, string>>('identify-printings', { id, cardId }),
    launch: (serial) => request<void>('launch', { serial }),
    scan: async (serial, confirmDetails) => followScan(await request<ScanState>('start-scan', { serial, confirmDetails })),
    cancel: () => request<void>('cancel', { id: jobId }),
    async evidence(index) {
      const scan = await readWebScan();
      return scan ? request<Evidence | null>('evidence', { id: scan.id, index }) : null;
    },
    onProgress(callback) { progressListeners.add(callback); return () => { progressListeners.delete(callback); }; }
  };
}
