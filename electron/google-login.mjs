import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createDesktopLogin, desktopLoginCallback, desktopLoginHash, openGoogleCredential } from '../shared/google-desktop-link.mjs';

const maxResponseSize = 9_000;

function callbackPage(nonce) {
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>디딱 로그인</title><style nonce="${nonce}">:root{color-scheme:light dark;font-family:system-ui}main{max-width:36rem;margin:12vh auto;padding:0 1.25rem}</style>
    <main><h1>디딱 로그인</h1><p id="status" role="status">앱에 로그인 정보를 전달하고 있습니다.</p></main>
    <script nonce="${nonce}">
      const payload = location.hash.slice(1);
      history.replaceState(null, '', location.pathname);
      const message = document.getElementById('status');
      async function finish() {
        if (!payload) throw new Error();
        const response = await fetch(location.pathname, { method: 'POST', mode: 'cors', redirect: 'error',
          headers: { 'Content-Type': 'application/octet-stream' }, body: payload });
        if (!response.ok) throw new Error();
        message.textContent = 'Google 인증 정보를 전달했습니다. 디딱 앱으로 돌아가세요.';
      }
      finish().catch(() => { message.textContent = '디딱 앱에서 Google 로그인을 다시 시작해 주세요.'; });
    </script></html>`;
}

export async function googleDesktopLogin(page, openBrowser, cancellation) {
  const signal = AbortSignal.any([cancellation, AbortSignal.timeout(180_000)]);
  const server = createServer({ requestTimeout: 10_000, headersTimeout: 10_000 });
  signal.throwIfAborted();
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening', { signal });
    const login = createDesktopLogin(server.address().port);
    const callback = desktopLoginCallback(login);
    const browserPage = new URL(page);
    browserPage.hash = desktopLoginHash(login);
    const nonce = randomBytes(16).toString('base64');
    let complete = false;

    return await new Promise((resolve, reject) => {
      const cancel = () => reject(new Error('Google 로그인을 다시 시도해 주세요.'));
      signal.addEventListener('abort', cancel, { once: true });
      server.on('close', () => signal.removeEventListener('abort', cancel));
      server.on('request', async (request, response) => {
        const send = (status, content = '', type = 'text/plain; charset=utf-8') => {
          response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff', Connection: 'close',
            'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'` });
          response.end(content);
        };
        if (request.headers.host !== callback.host || request.url !== callback.pathname || complete || signal.aborted) return send(404);
        if (request.method === 'GET') return send(200, callbackPage(nonce), 'text/html; charset=utf-8');
        if (request.method !== 'POST' || request.headers.origin !== callback.origin
            || request.headers['content-type'] !== 'application/octet-stream') return send(403);
        try {
          let payload = '';
          for await (const chunk of request) {
            if (payload.length + chunk.length > maxResponseSize) { send(413); return; }
            payload += chunk.toString('utf8');
          }
          const credential = await openGoogleCredential(login, payload);
          if (complete || signal.aborted) return send(409);
          complete = true;
          send(200);
          resolve(credential);
        } catch {
          send(400);
        }
      });
      if (signal.aborted) cancel();
      else void openBrowser(browserPage.href).catch(reject);
    });
  } finally {
    server.close();
  }
}
