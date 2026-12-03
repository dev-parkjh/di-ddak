import { defineConfig, loadEnv } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { readCloudConfig } from './shared/firebase-config.mjs';

export default defineConfig(({ mode }) => {
  const authDomain = readCloudConfig(loadEnv(mode, process.cwd()).VITE_FIREBASE_CONFIG)?.authDomain;
  return {
    base: './',
    build: { outDir: mode === 'local-web' ? 'dist-local-web' : 'dist', license: { fileName: 'licenses/frontend.md' } },
    plugins: [svelte(), {
      name: 'firebase-auth-csp',
      transformIndexHtml(html) {
        if (!authDomain) return html;
        return html.replace("script-src 'self';", "script-src 'self' https://apis.google.com;")
          .replace("connect-src 'self' https://api.github.com;", "connect-src 'self' https://api.github.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com;")
          .replace("object-src 'none';", `frame-src https://${authDomain}; object-src 'none';`);
      }
    }]
  };
});
