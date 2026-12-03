import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { devices, connect } from '../electron/adb.mjs';
import { runDeviceScan } from '../electron/device-scan.mjs';
import { personalArt } from '../electron/personal-art.mjs';
import { collection, latestRun, newRun, readJson, writeJson } from '../electron/storage.mjs';
import { run, tesseractPath } from '../electron/process.mjs';
import { thumbnailEvidence } from '../electron/thumbnails.mjs';
import { savedPrintings } from '../electron/card-printing-evidence.mjs';
import { CARD_ID } from '../shared/card-data.mjs';
import sharp from 'sharp';

function userData() {
  if (process.env.DI_DDAK_USER_DATA) return process.env.DI_DDAK_USER_DATA;
  const base = process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support')
    : process.platform === 'win32' ? process.env.APPDATA || join(homedir(), 'AppData', 'Roaming')
    : process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(base, '디딱');
}

export async function localWorkspace() {
  const root = userData();
  const pictures = personalArt(root);
  const captures = join(root, 'web-scans');
  await mkdir(captures, { recursive: true });
  const desktop = join(root, 'scans');
  const feed = await readJson(new URL('../data/decks.json', import.meta.url));
  const official = await readJson(join(root, 'official.json'), null);
  const catalog = new Map([...(await readJson(join(root, 'supplement.json'), [])), ...feed.official.cards,
    ...(official?.updatedAt > feed.official.updatedAt ? official.cards : [])].map(card => [card.id, card]));
  const catalogCards = [...catalog.values()];
  let job = null;

  async function latest(completeDevice = false) {
    const options = { completeDevice, before: job?.status === 'running' ? job.sessionId : undefined };
    const runs = await Promise.all([captures, desktop].map(folder => latestRun(folder, options).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    })));
    return runs.filter(Boolean).sort((a, b) => b.id.localeCompare(a.id))[0] ?? null;
  }
  function snapshot(session) {
    if (!session) return null;
    const { folder, ...rest } = session;
    return { ...rest, warning: rest.warning || (rest.mode !== 'manual' && !rest.captureComplete ? '중간에 종료된 스캔입니다.' : undefined),
      cards: collection(session, { cards: catalogCards }) };
  }
  async function capture(state, serial, confirmDetails) {
    const ocr = await tesseractPath();
    const langs = await run(ocr, ['--list-langs']);
    if (!langs.stdout.toString().split(/\r?\n/).includes('eng')) throw new Error('Tesseract 영어 인식 데이터(eng)가 필요합니다.');
    const previous = await latest(true);
    const session = await newRun(captures, 'device');
    state.sessionId = session.id;
    try {
      await runDeviceScan({ session, serial, ocr, signal: state.controller.signal, previous, catalog: catalogCards,
        thumbnailCache: join(root, 'web-thumbnails.json'), confirmDetails,
        progress: (label, detail) => { state.progress = { label, detail }; } });
    } catch (error) {
      if (!session.items.length && !session.captureFrames?.length) throw error;
      session.warning = state.controller.signal.aborted ? '스캔을 중지했습니다. 촬영한 화면을 저장했습니다.' : error.message;
    } finally {
      await writeJson(join(session.folder, 'manifest.json'), session);
    }
    state.result = snapshot(session);
  }
  function state() {
    return job ? { id: job.id, status: job.status, progress: job.progress, error: job.error } : null;
  }
  async function findRun(id) {
    if (typeof id !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/.test(id)) return null;
    for (const dir of [captures, desktop]) {
      const folder = join(dir, id);
      const manifest = await readJson(join(folder, 'manifest.json'), null);
      if (manifest) return { ...manifest, folder };
    }
    return null;
  }
  async function evidence({ id, index }) {
    if (!Number.isSafeInteger(index)) return null;
    const scan = await findRun(id);
    const item = scan?.items.find(entry => entry.index === index);
    const file = item?.detail || item?.list;
    if (!file || !/^(?:detail|list)\/\d{4,}\.png$/.test(file)) return null;
    const path = join(scan.folder, file);
    const crop = item.detail ? null : await thumbnailEvidence(path, item).catch(() => null);
    const bytes = crop ?? await sharp(path).resize({ width: 1160, withoutEnlargement: true }).png().toBuffer();
    return { url: 'data:image/png;base64,' + bytes.toString('base64'),
      x: item.detail || crop ? null : item.x, y: item.detail || crop ? null : item.y };
  }
  return {
    actions: {
      'latest': async () => snapshot(await latest()),
      'identify-printings': async ({ id, cardId }) => {
        if (typeof cardId !== 'string' || !CARD_ID.test(cardId)) return {};
        const scan = await findRun(id);
        return scan ? savedPrintings(scan, cardId) : {};
      },
      'devices': devices,
      'saved-card-art': ({ ids }) => pictures.saved(ids),
      'saved-card-effects': pictures.savedEffects,
      'launch': async ({ serial }) => {
        if (job?.status === 'running') throw new Error('스캔이 진행 중입니다.');
        await (await connect(serial)).launch();
      },
      'start-scan': ({ serial, confirmDetails }) => {
        if (job?.status === 'running') throw new Error('이미 진행 중인 스캔이 있습니다.');
        if (typeof serial !== 'string' || !serial || serial.length > 200) throw new Error('기기를 선택해 주세요.');
        job = { id: randomUUID(), status: 'running', controller: new AbortController(), progress: { label: '스캔 준비 중', detail: 'Android 기기 확인 중' } };
        const activeJob = job;
        activeJob.finished = capture(activeJob, serial, confirmDetails === true)
          .then(() => { activeJob.status = 'done'; }).catch(error => {
            activeJob.status = 'failed'; activeJob.error = error.message;
          });
        return state();
      },
      'scan-state': state,
      'scan-result': ({ id }) => {
        if (job?.id !== id || job.status !== 'done') throw new Error('완료된 스캔 결과를 찾지 못했습니다.');
        return job.result;
      },
      'cancel': ({ id }) => { if (job?.id === id && job.status === 'running') job.controller.abort(new Error('스캔을 중지했습니다.')); },
      'evidence': evidence
    },
    async close() {
      job?.controller.abort(new Error('웹 서버를 종료했습니다.'));
      await job?.finished;
    }
  };
}
