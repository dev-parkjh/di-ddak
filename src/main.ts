import { mount } from 'svelte';
import '@fontsource-variable/dm-sans';
import { parseDesktopLogin } from '../shared/google-desktop-link.mjs';
import App from './App.svelte';
import { isMobileBrowser } from './lib/browser-device';
import { applyTheme, readTheme } from './lib/theme';
import './app.css';

applyTheme(readTheme());

async function start() {
  const target = document.getElementById('app')!;
  const desktopLogin = !window.scanner ? parseDesktopLogin(window.location.hash) : undefined;
  if (desktopLogin !== undefined) {
    history.replaceState(null, '', window.location.pathname + window.location.search);
    const { default: DesktopGoogleLogin } = await import('./DesktopGoogleLogin.svelte');
    mount(DesktopGoogleLogin, { target, props: { login: desktopLogin } });
    return;
  }
  const mobileBrowser = !window.scanner && isMobileBrowser(navigator);
  if (!window.scanner) {
    const { createWebScanner } = await import('./web-runtime');
    const webScanner = createWebScanner();
    if (mobileBrowser) {
      window.scanner = webScanner;
    } else {
      window.scanner = import.meta.env.MODE !== 'public' && document.querySelector('meta[name="di-ddak-local"]')
        ? await import('./local-bridge').then(({ localScanner }) => localScanner(webScanner))
        : await import('./public-scanner').then(({ publicScanner }) => publicScanner(webScanner));
    }
  }
  mount(App, { target, props: { mobileBrowser } });
}

void start();
