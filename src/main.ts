import { mount } from 'svelte';
import '@fontsource-variable/dm-sans';
import App from './App.svelte';
import './app.css';

async function start() {
  if (import.meta.env.MODE === 'public' || !window.scanner) {
    const { webScanner } = await import('./web-runtime');
    window.scanner = import.meta.env.MODE !== 'public' && document.querySelector('meta[name="di-ddak-local"]')
      ? await import('./local-bridge').then(({ localScanner }) => localScanner(webScanner))
      : await import('./public-scanner').then(({ publicScanner }) => publicScanner(webScanner));
  }
  mount(App, { target: document.getElementById('app')! });
}

void start();
