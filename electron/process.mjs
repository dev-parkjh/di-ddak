import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export async function executable(name, extra = []) {
  const paths = [
    process.env[`DI_DDAK_${name.toUpperCase()}`],
    ...extra,
    ...['/opt/homebrew/bin', '/usr/local/bin'].map((path) => join(path, name))
  ].filter(Boolean);
  for (const path of paths) {
    try {
      await access(path, constants.X_OK);
      return path;
    } catch {}
  }
  return name;
}

export const adbPath = () => executable('adb', [
  ...[process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT].filter(Boolean)
    .map((path) => join(path, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb')),
  join(homedir(), 'Library', 'Android', 'sdk', 'platform-tools', 'adb'),
  join(homedir(), 'Android', 'Sdk', 'platform-tools', 'adb'),
  ...(process.env.LOCALAPPDATA
    ? [join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', 'adb.exe')]
    : [])
]);

export const tesseractPath = () => executable('tesseract', process.env.ProgramFiles
  ? [join(process.env.ProgramFiles, 'Tesseract-OCR', 'tesseract.exe')] : []);

export function run(command, args, { input, signal, timeout = 15_000 } = {}) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      windowsHide: true, signal, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, OMP_THREAD_LIMIT: '1' }
    });
    const output = [];
    const errors = [];
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`${command} 응답 시간이 초과되었습니다.`));
    }, timeout);
    child.stdout.on('data', (chunk) => output.push(chunk));
    child.stderr.on('data', (chunk) => errors.push(chunk));
    child.stdin.on('error', () => {}); // Child can close stdin before reading input.
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error.code === 'ENOENT'
        ? new Error(`${command}을(를) 찾을 수 없습니다. 설치 경로를 확인해 주세요.`)
        : error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (signal?.aborted) return reject(signal.reason);
      if (code === 0) return resolve({ stdout: Buffer.concat(output), stderr: Buffer.concat(errors) });
      const reason = Buffer.concat([...errors, ...output]).toString().trim();
      reject(new Error(reason.slice(0, 1000) || `${command} 종료 코드 ${code}`));
    });
    child.stdin.end(input);
  });
}
