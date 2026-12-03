const marker = '#desktop-login=';
const tokenPattern = /^[A-Za-z0-9_-]{1,8192}$/;

function encode(bytes) {
  return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decode(value) {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
}

export function createDesktopLogin(port) {
  return { port, ticket: encode(crypto.getRandomValues(new Uint8Array(24))), key: encode(crypto.getRandomValues(new Uint8Array(32))) };
}

export function desktopLoginHash({ port, ticket, key }) {
  return `${marker}${port}.${ticket}.${key}`;
}

export function parseDesktopLogin(hash) {
  if (!hash.startsWith(marker)) return undefined;
  const match = /^(\d{1,5})\.([A-Za-z0-9_-]{32})\.([A-Za-z0-9_-]{43})$/.exec(hash.slice(marker.length));
  if (!match || Number(match[1]) < 1024 || Number(match[1]) > 65535) return null;
  return { port: Number(match[1]), ticket: match[2], key: match[3] };
}

export function desktopLoginCallback(login) {
  return new URL(`http://127.0.0.1:${login.port}/google-login/${login.ticket}`);
}

async function cipherKey(login, usage) {
  return crypto.subtle.importKey('raw', decode(login.key), 'AES-GCM', false, [usage]);
}

export async function sealGoogleCredential(login, credential) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = new TextEncoder().encode(JSON.stringify(credential));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await cipherKey(login, 'encrypt'), payload);
  return `${encode(iv)}.${encode(new Uint8Array(sealed))}`;
}

export async function openGoogleCredential(login, payload) {
  const [iv, sealed, extra] = payload.split('.');
  if (extra !== undefined || iv?.length !== 16 || !sealed || !tokenPattern.test(iv) || !tokenPattern.test(sealed)) {
    throw new Error('로그인 응답을 확인할 수 없습니다.');
  }
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(iv) }, await cipherKey(login, 'decrypt'), decode(sealed));
  const { idToken, accessToken } = JSON.parse(new TextDecoder().decode(plain));
  if (typeof idToken === 'string' && idToken) return { idToken };
  if (typeof accessToken === 'string' && accessToken) return { accessToken };
  throw new Error('로그인 응답을 확인할 수 없습니다.');
}
