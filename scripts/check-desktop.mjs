import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { access, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Run the checks with the packaged Electron binary so its ASAR loader and native ABI are used.
if (process.versions.electron) {
  const archive = process.argv[2];
  const { rendererURL } = await import(pathToFileURL(join(archive, 'electron', 'renderer-url.mjs')));
  assert.equal(rendererURL(true, 'http://127.0.0.1:5173/'), 'https://dev-parkjh.github.io/di-ddak/');
  await access(join(archive, 'electron', 'preload.cjs'));
  await access(join(archive, 'data', 'card-details.json'));
  const require = createRequire(join(archive, 'package.json'));
  const sharp = require('sharp');
  if (process.platform === 'linux') {
    assert(Object.keys(require.cache).some(path => path.includes('/@img/sharp-wasm32/')), 'Expected Linux WASM image backend');
  }
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#fff' } }).png().toBuffer();
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  const { codexBinary } = await import(pathToFileURL(join(archive, 'electron', 'codex.mjs')));
  const version = execFileSync(codexBinary(), ['--version'], { encoding: 'utf8' }).trim();
  assert.match(version, /^codex-cli \d+\./);
  console.log(`Packaged ${process.platform}/${process.arch}, sharp ${sharp.versions.sharp}, ${version}`);
} else {
  const output = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'release');
  const dirs = (await readdir(output, { withFileTypes: true })).filter(entry => entry.isDirectory());
  let resources;
  let executable;
  if (process.platform === 'darwin') {
    const folder = join(output, process.arch === 'x64' ? 'mac' : 'mac-' + process.arch);
    const app = (await readdir(folder)).find(name => name.endsWith('.app'));
    resources = join(folder, app, 'Contents', 'Resources');
    const bin = join(folder, app, 'Contents', 'MacOS');
    executable = join(bin, (await readdir(bin)).find(name => !name.startsWith('.')));
  } else {
    const prefix = process.platform === 'win32' ? 'win' : 'linux';
    const directory = dirs.find(({ name }) => name.startsWith(prefix) && name.endsWith('unpacked'));
    assert(directory, 'Unpacked desktop application missing');
    const folder = join(output, directory.name);
    resources = join(folder, 'resources');
    executable = join(folder, process.platform === 'win32' ? '디딱.exe' : 'di-ddak');
  }
  execFileSync(executable, [fileURLToPath(import.meta.url), join(resources, 'app.asar')], {
    stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
  });
}
