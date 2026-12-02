import { constants } from 'node:fs';
import { copyFile, mkdir, readdir, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// GitHub Pages uses Releases. A standalone web host can serve these files directly.
const destination = resolve(process.argv[2] || 'downloads');
const source = resolve('release');
const installer = /^di-ddak-(?:macos-(?:arm64|x64)\.dmg|windows-x64\.exe|linux-(?:arm64|x64)\.AppImage)$/;
const entries = await readdir(source, { withFileTypes: true }).catch(error => {
  if (error.code === 'ENOENT') return [];
  throw error;
});
const files = entries.filter(entry => entry.isFile() && installer.test(entry.name)).map(entry => entry.name).sort();
await mkdir(destination, { recursive: true });
for (const name of files) {
  const temp = join(destination, name + '.tmp');
  await copyFile(join(source, name), temp, constants.COPYFILE_FICLONE);
  await rename(temp, join(destination, name));
}
const manifest = join(destination, 'manifest.json');
await writeFile(manifest + '.tmp', JSON.stringify({ files }, null, 2) + '\n');
await rename(manifest + '.tmp', manifest);
console.log(`다운로드 파일 ${files.length}개 · ${destination}`);
