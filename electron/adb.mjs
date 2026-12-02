import { setTimeout as delay } from 'node:timers/promises';
import { adbPath, run } from './process.mjs';

export const PACKAGE = 'com.bandai.digimonalysionw';
const componentPattern = /^com\.bandai\.digimonalysionw\/[.\w$]+$/;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export async function devices() {
  const adb = await adbPath();
  const { stdout } = await run(adb, ['devices', '-l']);
  return stdout.toString().split(/\r?\n/).slice(1).flatMap((line) => {
    const [serial, status, ...fields] = line.trim().split(/\s+/);
    if (!serial || !status) return [];
    const model = fields.find((field) => field.startsWith('model:'))?.slice(6).replaceAll('_', ' ');
    return [{ serial, status, model: model || serial }];
  });
}

export async function connect(serial) {
  const device = (await devices()).find((item) => item.serial === serial);
  if (device?.status === 'unauthorized') throw new Error('Android 화면에서 USB 디버깅 허용을 눌러 주세요.');
  if (device?.status !== 'device') throw new Error('ADB에 연결된 Android 기기를 선택해 주세요.');
  const adb = await adbPath();

  const command = (args, signal) => run(adb, ['-s', serial, ...args], { signal });
  const shell = async (args, signal) => (await command(['shell', ...args], signal)).stdout.toString();

  return {
    async launch(signal) {
      const output = await shell([
        'cmd', 'package', 'resolve-activity', '--brief', '-a', 'android.intent.action.MAIN',
        '-c', 'android.intent.category.LAUNCHER', PACKAGE
      ], signal);
      const activity = output.split(/\s+/).find((part) => componentPattern.test(part));
      if (!activity) throw new Error('기기에서 DIGIMON ALYSION 앱을 찾지 못했습니다.');
      const result = await shell(['am', 'start', '-W', '-n', activity], signal);
      if (/Error:|Exception/.test(result)) throw new Error(result.trim());
    },
    async foreground(signal) {
      const output = await shell(['dumpsys', 'activity', 'activities'], signal);
      const focused = output.split('\n').filter((line) => /(?:topResumedActivity|mResumedActivity):?\s*=|mResumedActivity:/.test(line));
      if (!focused.some((line) => line.includes(`${PACKAGE}/`))) {
        throw new Error('Android에서 알리시온을 전면에 열어 주세요.');
      }
    },
    async capture(signal) {
      // Raw shell v2 returns PNG on stdout and display diagnostics on stderr.
      const { stdout } = await command(['shell', '-T', 'screencap', '-p'], signal);
      const start = stdout.indexOf(pngSignature);
      if (start < 0) throw new Error('기기에서 PNG 화면을 가져오지 못했습니다.');
      return stdout.subarray(start);
    },
    async tap(x, y, signal) {
      await shell(['input', 'tap', String(Math.round(x)), String(Math.round(y))], signal);
    },
    async swipe(rect, direction, signal, fraction = 0.24) {
      const x = Math.round(rect.x + rect.width * 0.52);
      const middle = rect.y + rect.height * 0.54;
      const travel = rect.height * fraction;
      const start = Math.round(middle + direction * travel / 2);
      const end = Math.round(middle - direction * travel / 2);
      await shell(['input', 'swipe', String(x), String(start), String(x), String(end), '490'], signal);
      await delay(370, undefined, { signal });
    }
  };
}
