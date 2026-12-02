type System = 'macOS' | 'Windows' | 'Linux';
type Architecture = 'arm64' | 'x64';
export type Computer = { system: System | null; arch: Architecture | null };
type Package = { system: System; arch: Architecture; chip: string; format: string; name: string };
export type Installer = Package & { url: string };
export const systems: System[] = ['macOS', 'Windows', 'Linux'];
const packages: Package[] = [
  { system: 'macOS', arch: 'arm64', chip: 'Apple Silicon', format: 'DMG', name: 'di-ddak-macos-arm64.dmg' },
  { system: 'macOS', arch: 'x64', chip: 'Intel', format: 'DMG', name: 'di-ddak-macos-x64.dmg' },
  { system: 'Windows', arch: 'x64', chip: 'Intel · AMD 64비트', format: 'EXE', name: 'di-ddak-windows-x64.exe' },
  { system: 'Linux', arch: 'x64', chip: 'Intel · AMD 64비트', format: 'AppImage', name: 'di-ddak-linux-x64.AppImage' },
  { system: 'Linux', arch: 'arm64', chip: 'ARM64', format: 'AppImage', name: 'di-ddak-linux-arm64.AppImage' }
];

type ClientHints = {
  platform?: string;
  mobile?: boolean;
  getHighEntropyValues?(keys: string[]): Promise<{ architecture?: string; bitness?: string }>;
};
type BrowserInfo = { userAgent: string; platform: string; maxTouchPoints?: number; userAgentData?: ClientHints };

export async function detectComputer(browser: BrowserInfo): Promise<Computer> {
  const hints = browser.userAgentData;
  const platform = hints?.platform || browser.platform;
  const ua = browser.userAgent;
  if (hints?.mobile || /android|iphone|ipad|ipod|cros/i.test(ua) ||
      (/mac/i.test(platform) && (browser.maxTouchPoints ?? 0) > 1)) return { system: null, arch: null };
  const system = /mac/i.test(platform) ? 'macOS' : /win/i.test(platform) ? 'Windows' : /linux/i.test(platform) ? 'Linux' : null;
  if (!system || !hints?.getHighEntropyValues) return { system, arch: null };
  // Legacy UA strings report Intel even on some ARM computers.
  try {
    const { architecture = '', bitness = '' } = await hints.getHighEntropyValues(['architecture', 'bitness']);
    if (/^(arm64|aarch64)$/i.test(architecture) || (/^arm$/i.test(architecture) && bitness === '64')) return { system, arch: 'arm64' };
    if (/^(x64|x86_64|amd64)$/i.test(architecture) || (/^x86$/i.test(architecture) && bitness === '64')) return { system, arch: 'x64' };
  } catch { /* The user can choose the architecture manually. */ }
  return { system, arch: null };
}

export type DownloadSource = { list: URL; base: URL; repository?: string };

export function resolveDownloadSource(page: URL, repo = '', base = ''): DownloadSource | null {
  const slugPattern = /^[a-z\d][a-z\d-]*\/[a-z\d][a-z\d._-]*$/i;
  if (!repo && !base && page.hostname.endsWith('.github.io')) {
    const owner = page.hostname.slice(0, -'.github.io'.length);
    const project = page.pathname.split('/').filter(Boolean)[0];
    repo = owner + '/' + (project && project !== 'index.html' ? project : page.hostname);
  }
  if (!base && repo) {
    if (!slugPattern.test(repo)) return null;
    return {
      repository: repo,
      list: new URL('https://api.github.com/repos/' + repo + '/releases/latest'),
      base: new URL('https://github.com/' + repo + '/releases/latest/download/')
    };
  }
  try {
    const directory = new URL(base || './downloads/', page);
    if (directory.origin !== page.origin || !['http:', 'https:'].includes(directory.protocol) || directory.username || directory.password ||
        directory.search || directory.hash) return null;
    if (!directory.pathname.endsWith('/')) directory.pathname += '/';
    return { list: new URL('manifest.json', directory), base: directory };
  } catch { return null; }
}

export async function loadInstallers(source: DownloadSource, signal: AbortSignal, request = fetch): Promise<Installer[]> {
  const response = await request(source.list, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error('설치 파일 목록을 가져오지 못했습니다.');
  if (!source.repository && response.headers.get('content-type')?.includes('text/html')) return [];
  const data = await response.json();
  const files = source.repository
    ? data?.assets?.filter((asset: { state?: string }) => asset?.state === 'uploaded').map((asset: { name: string }) => asset.name)
    : data?.files;
  if (!Array.isArray(files)) throw new Error('설치 파일 목록을 읽을 수 없습니다.');
  const names = new Set(files);
  return packages.filter(pkg => names.has(pkg.name)).map(pkg => ({ ...pkg, url: new URL(pkg.name, source.base).href }));
}
