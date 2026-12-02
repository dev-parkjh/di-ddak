import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { localWorkspace } from './local-workspace.mjs';

const dist = new URL('../dist-local-web/', import.meta.url);
const token = randomBytes(32).toString('hex');
async function indexPage() {
  const html = await readFile(new URL('index.html', dist), 'utf8');
  return html.replace('</head>', '<meta name="di-ddak-local" content="' + token + '"></head>');
}
const workspace = await localWorkspace();
const types = { '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp', '.webm': 'video/webm', '.svg': 'image/svg+xml' };
const port = Number(process.env.DI_DDAK_PORT || 4173);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('DI_DDAK_PORT 포트를 확인해 주세요.');

const server = createServer(async (request, response) => {
  const send = (status, body, type = 'application/json; charset=utf-8') => {
    response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer' }).end(body);
  };
  const host = request.headers.host;
  const activePort = server.address()?.port;
  if (host !== '127.0.0.1:' + activePort && host !== 'localhost:' + activePort) return send(403, '{}');
  const origin = 'http://' + host;
  try {
    const pathname = new URL(request.url, origin).pathname;
    if (pathname.startsWith('/api/')) {
      if (request.method !== 'POST' || request.headers.origin !== origin || request.headers['x-diddak-session'] !== token
          || !request.headers['content-type']?.startsWith('application/json')) return send(403, '{}');
      const name = pathname.slice(5);
      if (!Object.hasOwn(workspace.actions, name)) return send(404, '{}');
      const chunks = [];
      let length = 0;
      for await (const buffer of request) {
        length += buffer.length;
        if (length > 512 * 1024) return send(413, '{}');
        chunks.push(buffer);
      }
      const args = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!args || typeof args !== 'object' || Array.isArray(args)) return send(400, '{}');
      return send(200, JSON.stringify({ value: await workspace.actions[name](args) ?? null }));
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return send(405, '{}');
    if (pathname === '/' || pathname === '/index.html') return send(200, await indexPage(), 'text/html; charset=utf-8');
    if (!/^\/assets\/[a-zA-Z0-9_.-]+$/.test(pathname) || !Object.hasOwn(types, extname(pathname))) return send(404, '{}');
    return send(200, await readFile(new URL('.' + pathname, dist)), types[extname(pathname)]);
  } catch (error) {
    if (error.code === 'ENOENT' && request.method === 'GET') return send(404, '{}');
    send(400, JSON.stringify({ error: error.message || '요청 처리에 실패했습니다.' }));
  }
});
server.once('error', error => { console.error(error.message); process.exitCode = 1; });
server.listen(port, '127.0.0.1', () => console.log('디딱 웹  http://127.0.0.1:' + server.address().port));
async function stop() { server.close(); await workspace.close(); server.closeAllConnections(); }
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
