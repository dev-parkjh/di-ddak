import { mount } from 'svelte';
import '@fontsource-variable/dm-sans';
import App from './App.svelte';
import { isMobileBrowser } from './lib/browser-device';
import { applyTheme, readTheme } from './lib/theme';
import './app.css';

applyTheme(readTheme());

async function start() {
  const catalogOnly = !window.scanner && isMobileBrowser(navigator);
  if (!window.scanner) {
    const { createWebScanner } = await import('./web-runtime');
    const webScanner = createWebScanner(catalogOnly);
    if (catalogOnly) {
      window.scanner = webScanner;
    } else {
      window.scanner = import.meta.env.MODE !== 'public' && document.querySelector('meta[name="di-ddak-local"]')
        ? await import('./local-bridge').then(({ localScanner }) => localScanner(webScanner))
        : await import('./public-scanner').then(({ publicScanner }) => publicScanner(webScanner));
    }
  }
  mount(App, { target: document.getElementById('app')!, props: { catalogOnly } });
}

void start();
