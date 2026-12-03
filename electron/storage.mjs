import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

export async function writeJson(path, data) {
  const temporary = `${path}.tmp`;
  await writeFile(temporary, JSON.stringify(data, null, 2));
  await rename(temporary, path);
}

export async function newRun(root, mode) {
  const createdAt = new Date().toISOString();
  const id = createdAt.replace(/[:.]/g, '-');
  const folder = join(root, id);
  await mkdir(folder, { recursive: true });
  return { id, folder, createdAt, mode, pages: 0, items: [], captureComplete: false };
}

export async function latestRun(root, { before, completeDevice = false } = {}) {
  const resetThrough = await readJson(join(root, 'reset.json'), null);
  const runs = (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}T/.test(entry.name))
    .map((entry) => entry.name).sort().reverse();
  for (const id of runs) {
    if (resetThrough && id <= resetThrough) break;
    if (before && id >= before) continue;
    const folder = join(root, id);
    const run = await readJson(join(folder, 'manifest.json'), null);
    if (completeDevice && (run?.mode !== 'device' || !run.captureComplete || (run.backupId && !run.captureFrames?.length))) continue;
    if (run?.backupId || run?.mode === 'manual' || run?.items?.length || run?.captureComplete || run?.captureFrames?.length) {
      return { ...run, id: run.backupId ?? id, folder, ...(run.backupId ? { storageId: id } : {}) };
    }
  }
  return null;
}

export const resetRuns = (root, through) => writeJson(join(root, 'reset.json'), through);

export { collection, csv } from '../shared/collection.mjs';
