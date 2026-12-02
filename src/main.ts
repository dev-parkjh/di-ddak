import { mount } from 'svelte';
import '@fontsource-variable/dm-sans';
import App from './App.svelte';
import { applyTheme, readTheme } from './lib/theme';
import './app.css';

applyTheme(readTheme());

async function start() {
  if (!window.scanner) {
    const { webScanner } = await import('./web-runtime');
    window.scanner = import.meta.env.MODE !== 'public' && document.querySelector('meta[name="di-ddak-local"]')
      ? await import('./local-bridge').then(({ localScanner }) => localScanner(webScanner))
      : await import('./public-scanner').then(({ publicScanner }) => publicScanner(webScanner));
  }
  mount(App, { target: document.getElementById('app')! });
}

void start();
