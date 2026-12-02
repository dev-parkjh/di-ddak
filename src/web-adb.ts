/// <reference types="w3c-web-usb" />
import { ConcatBufferStream } from '@yume-chan/stream-extra';
import { Adb, AdbDaemonTransport } from '@yume-chan/adb';
import { AdbDaemonWebUsbDevice, AdbDaemonWebUsbDeviceManager } from '@yume-chan/adb-daemon-webusb';
import AdbWebCredentialStore from '@yume-chan/adb-credential-web';
import type { Device } from './model';

const manager = AdbDaemonWebUsbDeviceManager.BROWSER;
const credentials = new AdbWebCredentialStore('di-ddak');
const packageName = 'com.bandai.digimonalysionw';
const launcher = /^com\.bandai\.digimonalysionw\/[.\w$]+$/;
const pngHeader = [137, 80, 78, 71, 13, 10, 26, 10];

type Rect = { x: number; y: number; width: number; height: number };
export type WebAdbDevice = {
  foreground(signal?: AbortSignal): Promise<void>;
  launch(signal?: AbortSignal): Promise<void>;
  capture(signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>>;
  tap(x: number, y: number, signal?: AbortSignal): Promise<void>;
  swipe(rect: Rect, direction: number, signal?: AbortSignal, fraction?: number): Promise<void>;
};

type Session = {
  usb: AdbDaemonWebUsbDevice;
  cancel: AbortController;
  ready: Promise<WebAdbDevice>;
  adb?: Adb;
};
let session: Session | undefined;
let selection = 0;
const updates = new EventTarget();

export const webUsbSupported = () => Boolean(manager && globalThis.crypto?.subtle);

export function watchUsbDevices(callback: () => void) {
  const usb = globalThis.navigator?.usb;
  updates.addEventListener('change', callback);
  usb?.addEventListener('connect', callback);
  usb?.addEventListener('disconnect', callback);
  return () => {
    updates.removeEventListener('change', callback);
    usb?.removeEventListener('connect', callback);
    usb?.removeEventListener('disconnect', callback);
  };
}

function describe(usb: AdbDaemonWebUsbDevice): Device {
  const tracked = session?.usb.serial === usb.serial ? session : undefined;
  return {
    serial: usb.serial,
    model: tracked?.adb?.banner.model || usb.name || usb.serial,
    status: tracked?.adb ? 'device' : tracked ? 'unauthorized' : 'available'
  };
}

export async function listUsbDevices(): Promise<Device[]> {
  if (!manager || !webUsbSupported()) return [];
  return (await manager.getDevices()).map(describe);
}

const cancelled = () => new DOMException('USB 연결을 취소했습니다.', 'AbortError');

function unavailable(): never {
  throw new Error('USB 스캔을 사용하려면 PC의 Chrome 또는 Edge에서 HTTPS 주소를 여세요.');
}

export async function requestUsbDevice(): Promise<Device | null> {
  if (!manager || !webUsbSupported()) unavailable();
  const ticket = ++selection;
  // The chooser must be invoked directly while the button's user activation is live.
  const usb = await manager.requestDevice().catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'SecurityError') {
      throw new Error('브라우저에서 이 페이지의 USB 접근이 차단되었습니다. PC의 Chrome 또는 Edge에서 사이트 주소를 직접 열고 USB 기기 추가를 누르세요.');
    }
    throw error;
  });
  if (!usb || ticket !== selection) return null;
  await open(usb);
  return describe(usb);
}

export async function disconnectUsbDevice(): Promise<void> {
  ++selection;
  const previous = session;
  if (!previous) return;
  previous.cancel.abort(cancelled());
  if (previous.adb) await previous.adb.close().catch(() => {});
  else await previous.ready.catch(() => {});
  clear(previous);
}

function clear(previous: Session) {
  if (session !== previous) return;
  session = undefined;
  updates.dispatchEvent(new Event('change'));
}

export async function connectUsbDevice(serial: string, signal?: AbortSignal): Promise<WebAdbDevice> {
  signal?.throwIfAborted();
  if (!webUsbSupported() || !manager) unavailable();
  if (session?.usb.serial === serial && !session.cancel.signal.aborted) return session.ready;
  const usb = (await manager.getDevices()).find(x => x.serial === serial);
  if (!usb) throw new Error('휴대폰을 USB로 연결한 뒤 USB 기기 추가를 눌러 주세요.');
  return open(usb, signal);
}

async function open(usb: AdbDaemonWebUsbDevice, signal?: AbortSignal): Promise<WebAdbDevice> {
  signal?.throwIfAborted();
  if (session?.usb.serial === usb.serial && !session.cancel.signal.aborted) return session.ready;
  if (session) {
    await disconnectUsbDevice();
    return open(usb, signal);
  }
  // Publishing the session before the first device operation coalesces repeat clicks.
  const next: Session = { usb, cancel: new AbortController(), ready: Promise.resolve().then(() => authenticate(next, signal)) };
  session = next;
  updates.dispatchEvent(new Event('change'));
  return next.ready;
}

async function authenticate(next: Session, caller?: AbortSignal): Promise<WebAdbDevice> {
  const { usb } = next;
  const sources = [next.cancel.signal, AbortSignal.timeout(120_000)];
  if (caller) sources.push(caller);
  const stop = AbortSignal.any(sources);
  const closeRaw = () => { if (usb.raw.opened) void usb.raw.close().catch(() => {}); };
  stop.addEventListener('abort', closeRaw, { once: true });
  try {
    stop.throwIfAborted();
    const connection = await usb.connect();
    stop.throwIfAborted();
    const transport = await AdbDaemonTransport.authenticate({ serial: usb.serial, connection, credentialStore: credentials });
    const adb = new Adb(transport);
    if (stop.aborted || session !== next) {
      await adb.close();
      throw stop.reason ?? cancelled();
    }
    next.adb = adb;
    const disconnected = () => { next.cancel.abort(new Error('휴대폰 USB 연결이 끊겼습니다.')); clear(next); };
    void adb.disconnected.then(disconnected, disconnected);
    updates.dispatchEvent(new Event('change'));
    return androidCommands(adb, next.cancel.signal);
  } catch (error) {
    if (usb.raw.opened) await usb.raw.close().catch(() => {});
    clear(next);
    if (stop.aborted) {
      if (stop.reason?.name === 'TimeoutError') throw new Error('USB 승인을 기다리다 시간이 지났습니다. 폰 잠금을 풀고 USB 디버깅 허용을 확인해 주세요.');
      throw stop.reason;
    }
    if (error instanceof AdbDaemonWebUsbDevice.DeviceBusyError) {
      throw new Error('다른 프로그램이 휴대폰의 ADB 연결을 사용하고 있습니다. Android Studio나 스캔 중인 탭의 연결을 해제하세요. PC ADB를 사용했다면 터미널에서 adb kill-server를 실행한 뒤 다시 연결하세요.');
    }
    throw new Error('USB 연결에 실패했습니다. 휴대폰의 USB 디버깅과 허용 창을 확인하세요. ' +
      (error instanceof Error ? error.message : String(error)));
  } finally {
    stop.removeEventListener('abort', closeRaw);
  }
}

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}

function androidCommands(adb: Adb, disconnected: AbortSignal): WebAdbDevice {
  const decoder = new TextDecoder();
  async function run(args: string[], signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
    const sources = [disconnected, AbortSignal.timeout(30_000)];
    if (signal) sources.push(signal);
    const stop = AbortSignal.any(sources);
    stop.throwIfAborted();
    const shell = adb.subprocess.shellProtocol;
    // Raw mode preserves screencap's embedded CR/LF bytes. Shell v2 also separates stderr.
    let bytes: Uint8Array;
    if (shell) {
      const proc = await shell.spawn(args, stop);
      const [stdout, stderr, exit] = await Promise.all([
        proc.stdout.pipeThrough(new ConcatBufferStream()), proc.stderr.pipeThrough(new ConcatBufferStream()), proc.exited
      ]);
      if (exit !== 0) throw new Error(decoder.decode(stderr).trim() || '휴대폰에서 ADB 명령을 실행하지 못했습니다.');
      bytes = stdout;
    } else {
      const proc = await adb.subprocess.noneProtocol.spawn(args, stop);
      [bytes] = await Promise.all([proc.output.pipeThrough(new ConcatBufferStream()), proc.exited]);
    }
    stop.throwIfAborted();
    return bytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : bytes.slice();
  }
  return {
    async foreground(signal) {
      const result = decoder.decode(await run(['dumpsys', 'activity', 'activities'], signal));
      const focused = result.split('\n').filter(line => /(?:topResumedActivity|mResumedActivity):?\s*=|mResumedActivity:/.test(line));
      if (!focused.some(line => line.includes(packageName + '/'))) throw new Error('휴대폰에서 알리시온을 전면에 열어 주세요.');
    },
    async launch(signal) {
      const result = decoder.decode(await run(['cmd', 'package', 'resolve-activity', '--brief', '-a',
        'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', packageName], signal));
      const activity = result.split(/\s+/).find(value => launcher.test(value));
      if (!activity) throw new Error('기기에서 DIGIMON ALYSION 앱을 찾지 못했습니다.');
      const output = decoder.decode(await run(['am', 'start', '-W', '-n', activity], signal));
      if (/Error:|Exception/.test(output)) throw new Error(output.trim());
    },
    async capture(signal) {
      const bytes = await run(['screencap', '-p'], signal);
      const pos = bytes.findIndex((v, i) => v === pngHeader[0] && pngHeader.every((byte, j) => bytes[i + j] === byte));
      if (pos < 0) throw new Error('휴대폰에서 PNG 화면을 가져오지 못했습니다.');
      return bytes.subarray(pos);
    },
    async tap(x, y, signal) {
      await run(['input', 'tap', String(Math.round(x)), String(Math.round(y))], signal);
    },
    async swipe(rect, direction, signal, fraction = 0.24) {
      const x = String(Math.round(rect.x + rect.width * 0.52));
      const center = rect.y + rect.height * 0.54;
      const half = rect.height * fraction * direction / 2;
      await run(['input', 'swipe', x, String(Math.round(center + half)), x, String(Math.round(center - half)), '490'], signal);
      await pause(370, signal ? AbortSignal.any([signal, disconnected]) : disconnected);
    }
  };
}
