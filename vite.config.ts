import { defineConfig, loadEnv } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { readCloudConfig } from './shared/firebase-config.mjs';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd());
  const config = readCloudConfig(env.VITE_FIREBASE_CONFIG);
  const tierUrl = env.VITE_TIER_API_URL || (['development', 'local-web'].includes(mode) ? 'http://127.0.0.1:8787/api/tier-decks' : '');
  const tierOrigin = tierUrl ? new URL(tierUrl).origin : '';
  if (tierUrl && !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(tierUrl)) throw new Error('공용 티어덱 서버는 HTTPS 주소가 필요합니다.');
  return {
    base: './',
    define: { 'import.meta.env.VITE_TIER_API_URL': JSON.stringify(tierUrl) },
    build: { outDir: mode === 'local-web' ? 'dist-local-web' : 'dist', license: { fileName: 'licenses/frontend.md' } },
    plugins: [svelte(), {
      name: 'firebase-auth-csp',
      transformIndexHtml(html) {
        const connections = ['https://api.github.com', tierOrigin];
        if (config) connections.push('https://identitytoolkit.googleapis.com', 'https://securetoken.googleapis.com', 'https://firestore.googleapis.com');
        html = html.replace("connect-src 'self' https://api.github.com;", `connect-src 'self' ${connections.filter(Boolean).join(' ')};`);
        if (!config) return html;
        return html.replace("script-src 'self';", "script-src 'self' https://apis.google.com;")
          .replace("object-src 'none';", `frame-src https://${config.authDomain}; object-src 'none';`);
      }
    }]
  };
});
