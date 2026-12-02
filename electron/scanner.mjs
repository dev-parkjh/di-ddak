import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { displacement, gridFrame, looksLikeDetail, readDetail } from './vision.mjs';
import { writeJson } from './storage.mjs';
import { listPixels, sameCapturedTile } from './thumbnails.mjs';
import { stitchAndAnalyze } from './mosaic.mjs';
import { analyzeSavedList, awaitingReview, listEvidence } from './recovery.mjs';
import { recoverPriorIdentities } from './prior-observations.mjs';

const SCROLL_LIMIT = 600;
const nameFor = (number) => String(number).padStart(4, '0');

async function captureGrid(device, expected, signal) {
  let error;
  for (let attempt = 0; attempt < 3; attempt++) {
    const png = await device.capture(signal);
    try {
      return await gridFrame(png, expected);
    } catch (failure) {
      error = failure;
      if (!expected || attempt === 2 || !/카드 목록 화면|카드 그리드/.test(failure.message)) break;
      await delay(250, undefined, { signal });
    }
  }
  throw error;
}

function planScroll(frame) {
  const pitch = frame.rect.width / 8;
  const whole = frame.rows.filter((row) => row.full && !row.clippedTop && !row.clippedBottom);
  const rowPitch = whole.length >= 2 ? (whole.at(-1).y - whole[0].y) / (whole.length - 1) : pitch * 1.42;
  const limit = Math.min(frame.rect.height * 0.61, frame.rect.height - pitch * 1.31);
  // Leave one complete row in the next capture for alignment and alternate exposures.
  const advance = whole.length > 1 ? rowPitch * (whole.length - 1) : rowPitch * 0.62;
  return { target: Math.min(advance, limit * 0.85), limit, gain: 1.9 };
}

async function move(device, frame, direction, signal, scroll) {
  const fraction = Math.max(0.09, Math.min(0.44, scroll.target / (frame.rect.height * scroll.gain)));
  await device.foreground(signal);
  await device.swipe(frame.rect, direction, signal, fraction);
  let failure;
  for (let attempt = 0; attempt < 4; attempt++) {
    signal.throwIfAborted();
    const next = await captureGrid(device, frame, signal);
    try {
      const distance = displacement(frame, next, direction);
      if (distance <= scroll.limit) {
        if (attempt < 2 && distance >= scroll.target * 0.72 && distance <= scroll.target * 1.28) {
          const observedGain = distance / (frame.rect.height * fraction);
          scroll.gain = scroll.gain * 0.75 + observedGain * 0.25;
        }
        return { next, distance };
      }
      failure = new Error('스크롤 이동 폭이 커서 연속 화면을 이어 붙일 수 없습니다.');
    } catch (error) {
      failure = error;
    }
    if (attempt === 0) await delay(260, undefined, { signal });
    if (attempt === 1) {
      await device.foreground(signal);
      await device.swipe(frame.rect, -direction, signal, 0.12);
    }
    if (attempt === 2) await delay(260, undefined, { signal });
  }
  throw failure;
}

async function seekTop(device, frame, signal) {
  let stationary = 0;
  for (let i = 0; i < 180; i++) {
    await device.foreground(signal);
    await device.swipe(frame.rect, -1, signal, 0.62);
    const next = await captureGrid(device, frame, signal);
    try {
      stationary = displacement(frame, next, -1) ? 0 : stationary + 1;
    } catch {
      stationary = 0;
    }
    frame = next;
    if (stationary >= 2) return frame;
  }
  throw new Error('카드 목록의 맨 위를 찾지 못했습니다.');
}

function unseenRows(seen, frame, offset) {
  const pitch = frame.rect.width / 8;
  return frame.rows.filter((row) => row.full).filter((row) => {
    const position = offset + row.y;
    if (seen.some((prior) => Math.abs(prior - position) < pitch * 0.43)) return false;
    if (seen.length && position > seen.at(-1) + pitch * 1.76) {
      throw new Error('연속 화면 사이에 읽지 못한 카드 줄이 발견되었습니다.');
    }
    seen.push(position);
    return true;
  });
}

function listDrift(previous, current) {
  const movements = [];
  for (const direction of [1, -1]) {
    try {
      movements.push(direction * displacement(previous, current, direction));
    } catch {
      // A small shift can match only when compared in its direction.
    }
  }
  const movement = movements.sort((a, b) => Math.abs(a) - Math.abs(b))[0];
  if (movement === undefined || Math.abs(movement) > previous.rect.width / 8 * 0.43) {
    throw new Error('카드 상세를 닫은 뒤 목록 위치가 달라졌습니다.');
  }
  return movement;
}

async function openDetail(device, frame, x, y, signal) {
  const closeX = frame.width * 0.025;
  const closeY = frame.height * 0.53;
  signal.throwIfAborted();
  await device.tap(x, y, signal);
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      await delay(attempt ? 140 : 215, undefined, { signal });
      const image = await device.capture(signal);
      if (await looksLikeDetail(image)) return image;
    }
    return null;
  } finally {
    // Dismiss the read-only detail overlay even if capture or user cancellation interrupted it.
    await device.foreground();
    await device.tap(closeX, closeY);
    await delay(150);
  }
}

async function analyze(run, tesseract, signal, progress) {
  const pending = run.items.filter((item) => item.detail && !item.analyzed);
  let next = 0;
  let done = 0;
  progress('카드 인식 중', `상세 이미지 ${pending.length}장`);
  async function worker() {
    while (next < pending.length) {
      signal.throwIfAborted();
      const item = pending[next++];
      Object.assign(item, await readDetail(await readFile(join(run.folder, item.detail)), tesseract, signal), { analyzed: true });
      done++;
      progress('카드 인식 중', `상세 이미지 ${done} / ${pending.length}장`);
    }
  }
  const workers = await Promise.allSettled(Array.from({ length: Math.min(4, pending.length) }, worker));
  const failed = workers.find((worker) => worker.status === 'rejected');
  if (failed) throw failed.reason;
}

async function captureDevice(run, device, signal, progress) {
  await mkdir(join(run.folder, 'list'), { recursive: true });
  await device.foreground(signal);
  progress('목록 촬영 중', '목록 맨 위를 찾는 중');
  let frame = await seekTop(device, await captureGrid(device, null, signal), signal);
  const scroll = planScroll(frame);
  let offset = 0;
  run.captureFrames = [];
  for (let page = 1; page <= SCROLL_LIMIT; page++) {
    signal.throwIfAborted();
    const file = `list/${nameFor(page)}.png`;
    await writeFile(join(run.folder, file), frame.png);
    run.captureFrames.push({ file, offset });
    run.pages = page;
    progress('목록 촬영 중', `${page}화면 저장`);
    await writeJson(join(run.folder, 'manifest.json'), run);
    if (frame.empty) break;
    let next = await move(device, frame, 1, signal, scroll);
    if (!next.distance) next = await move(device, next.next, 1, signal, scroll);
    if (!next.distance) break;
    offset += next.distance;
    frame = next.next;
    if (page === SCROLL_LIMIT) throw new Error('촬영 중 목록 끝을 확인하지 못했습니다.');
  }
  run.captureComplete = true;
  await writeJson(join(run.folder, 'manifest.json'), run);
}

export async function scanDevice(run, device, tesseract, signal, progress, options = {}) {
  try {
    await captureDevice(run, device, signal, progress);
  } catch (error) {
    run.warning = signal.aborted ? '촬영을 중지했습니다. 저장된 화면은 다시 분석할 수 있습니다.' : error.message;
    if (!run.captureFrames?.length || signal.aborted) throw error;
  }
  await stitchAndAnalyze(run, tesseract, signal, progress, options);
  await analyzeSavedList(run, tesseract, signal, progress, options);
  await recoverPriorIdentities(run, options.previous, signal, options);
  if (options.confirmDetails && run.captureComplete) await confirmSavedList(run, device, tesseract, signal, progress);
}

function capturedRows(run) {
  const groups = new Map();
  for (const item of run.items) {
    if (!listEvidence(item)) continue;
    const key = `${item.list}:${item.y}`;
    const row = groups.get(key) ?? { list: item.list, y: item.y, items: [] };
    row.items.push(item);
    groups.set(key, row);
  }
  return [...groups.values()];
}

async function matchSavedRow(run, frame, live, row, saved, savedImage, positions, signal) {
  const pitch = frame.rect.width / 8;
  const same = saved.items.map((item, i) => {
    const cell = row.cells[i];
    const x = item.x * savedImage.width;
    if (Math.abs(x - cell.x) > pitch * 0.20) return false;
    return sameCapturedTile(savedImage, x, saved.y * savedImage.height, live, cell.x, row.y);
  });
  const page = positions.get(saved.list);
  if (same.every(Boolean) || page === undefined) return same;
  const position = run.captureFrames[page].offset + saved.y * savedImage.height;
  for (const view of [run.captureFrames[page - 1], run.captureFrames[page + 1]]) {
    signal.throwIfAborted();
    if (!/^list\/\d{4,}\.png$/.test(view?.file ?? '')) continue;
    const y = position - view.offset;
    if (y < frame.rect.y || y >= frame.rect.y + frame.rect.height) continue;
    const alternate = await readFile(join(run.folder, view.file)).then((png) => gridFrame(png, frame))
      .then(listPixels).catch(() => null);
    const aligned = alternate?.rows.find((candidate) => candidate.full && Math.abs(candidate.y - y) < pitch * 0.16);
    if (aligned?.cells.length !== row.cells.length) continue;
    for (const [i, cell] of row.cells.entries()) {
      const source = aligned.cells[i];
      if (!same[i] && source.col === cell.col && Math.abs(source.x - cell.x) <= pitch * 0.20) {
        same[i] = sameCapturedTile(alternate, source.x, aligned.y, live, cell.x, row.y);
      }
    }
    if (same.every(Boolean)) break;
  }
  return same;
}

export async function confirmSavedList(run, device, tesseract, signal, progress) {
  const original = capturedRows(run);
  const pending = new Set(run.items.filter((item) => awaitingReview(item) && listEvidence(item) && !item.detail));
  if (!pending.size) return;
  if (!run.captureComplete || run.mode !== 'device' || !original.length) {
    throw new Error('끝까지 캡처한 Android 목록이 있어야 미확인 항목의 위치를 확인할 수 있습니다.');
  }
  await mkdir(join(run.folder, 'detail'), { recursive: true });
  await device.foreground(signal);
  progress('미확인 카드 상세 확인 중', '목록 맨 위를 찾는 중');
  let frame = await seekTop(device, await captureGrid(device, null, signal), signal);
  const scroll = planScroll(frame);
  let offset = 0;
  let ordinal = 0;
  let processed = 0;
  let recovered = 0;
  const total = pending.size;
  const seen = [];
  const positions = new Map(run.captureFrames?.map((view, index) => [view.file, index]));
  let savedImage;
  let savedFile;
  const update = () => progress('미확인 카드 상세 확인 중', `${processed} / ${total}건 · ${recovered}건 추가 확인`);
  for (let page = 0; page < SCROLL_LIMIT && pending.size; page++) {
    signal.throwIfAborted();
    const live = await listPixels(frame);
    let drift = 0;
    let opened = false;
    for (const row of unseenRows(seen, frame, offset)) {
      const saved = original[ordinal++];
      if (!saved || saved.items.length !== row.cells.length) {
        throw new Error('저장된 카드 목록과 현재 목록이 다릅니다. 원래 필터와 정렬을 확인해 주세요.');
      }
      if (savedFile !== saved.list) {
        savedImage = await listPixels(await gridFrame(await readFile(join(run.folder, saved.list)), frame));
        savedFile = saved.list;
      }
      const same = await matchSavedRow(run, frame, live, row, saved, savedImage, positions, signal);
      if (same.filter(Boolean).length < Math.ceil(row.cells.length / 2)) {
        throw new Error('현재 목록을 저장된 카드와 대조하지 못했습니다. 원래 필터와 정렬을 확인해 주세요.');
      }
      for (const [i, item] of saved.items.entries()) {
        if (!pending.has(item)) continue;
        pending.delete(item);
        processed++;
        if (!same[i]) {
          update();
          continue;
        }
        if (!opened) await device.foreground(signal);
        const cell = row.cells[i];
        opened = true;
        const image = await openDetail(device, frame, cell.x, row.y - drift, signal);
        if (image) {
          const detail = `detail/${nameFor(item.index)}.png`;
          await writeFile(join(run.folder, detail), image);
          item.detail = detail;
          item.analyzed = false;
          const read = await readDetail(image, tesseract, signal);
          if (!read.reason && read.id && read.quantity !== null) {
            Object.assign(item, read, { analyzed: true });
            recovered++;
          } else {
            item.analyzed = true;
          }
        }
        update();
      }
      if (!pending.size) break;
      if (opened) {
        const settled = await captureGrid(device, frame, signal);
        drift = listDrift(frame, settled);
      }
    }
    if (opened) await writeJson(join(run.folder, 'manifest.json'), run);
    if (!pending.size) break;
    if (opened) {
      const settled = await captureGrid(device, frame, signal);
      offset += listDrift(frame, settled);
      frame = settled;
    }
    let next = await move(device, frame, 1, signal, scroll);
    if (!next.distance) next = await move(device, next.next, 1, signal, scroll);
    if (!next.distance) throw new Error('저장된 목록 끝까지 일치하는 카드를 모두 찾지 못했습니다.');
    offset += next.distance;
    frame = next.next;
  }
  if (pending.size) throw new Error('확인할 카드가 남았습니다. 저장된 결과는 유지했습니다.');
}

export async function importDetails(run, paths, tesseract, signal, progress) {
  await mkdir(join(run.folder, 'detail'), { recursive: true });
  for (const [i, path] of paths.entries()) {
    signal.throwIfAborted();
    const index = i + 1;
    const detail = `detail/${nameFor(index)}.png`;
    await writeFile(join(run.folder, detail), await readFile(path));
    run.items.push({ index, detail, quantity: null, reason: '' });
  }
  run.captureComplete = true;
  await analyze(run, tesseract, signal, progress);
}

export { analyze };
