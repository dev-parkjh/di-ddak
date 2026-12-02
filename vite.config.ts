import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig(({ mode }) => ({
  base: './',
  build: { outDir: mode === 'local-web' ? 'dist-local-web' : 'dist', license: { fileName: 'licenses/frontend.md' } },
  plugins: [svelte()]
}));
