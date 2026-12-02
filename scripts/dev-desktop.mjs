import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'vite';
import electronPackage from './electron-runtime.cjs';

const { default: electron } = await import(electronPackage);

const server = await createServer({ server: { host: '127.0.0.1' } });
try {
  await server.listen();
  const url = server.resolvedUrls.local[0];
  console.log('디딱 개발 서버', url);
  const child = spawn(electron, ['.'], {
    stdio: 'inherit',
    env: { ...process.env, DI_DDAK_DEV_SERVER_URL: url }
  });
  const stop = () => child.kill();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  const [code, signal] = await once(child, 'exit');
  process.exitCode = code ?? (signal === 'SIGINT' || signal === 'SIGTERM' ? 0 : 1);
} finally {
  await server.close();
}
