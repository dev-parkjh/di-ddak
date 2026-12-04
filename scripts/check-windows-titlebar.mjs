import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { app, desktopCapturer } from 'electron';

async function checkWindow(win) {
  await once(win.webContents, 'did-finish-load');
  win.setBounds({ x: 30, y: 30, width: 840, height: 650 });
  win.show();
  const evaluate = expression => win.webContents.executeJavaScript(expression);
  for (const maximized of [false, true]) {
    if (maximized) win.maximize();
    for (const dark of [false, true]) {
      const expectedColor = dark ? 'rgb(28, 28, 28)' : 'rgb(25, 33, 55)';
      const state = await evaluate(`(async () => {
        const toggle = document.querySelector('.theme-toggle');
        if (toggle.getAttribute('aria-pressed') !== '${dark}') toggle.click();
        const header = document.querySelector('.topbar');
        const deadline = performance.now() + 3000;
        while (getComputedStyle(header).backgroundColor !== '${expectedColor}' && performance.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        const overlay = navigator.windowControlsOverlay;
        const rect = overlay.getTitlebarAreaRect();
        return {
          visible: overlay.visible, right: rect.right, height: rect.height, width: innerWidth,
          controlsEnd: document.querySelector('.topbar-end > .account-control:last-child > button').getBoundingClientRect().right,
          surface: getComputedStyle(header).backgroundColor
        };
      })()`);
      assert.equal(win.isMaximized(), maximized);
      assert.equal(state.visible, true);
      assert.equal(state.surface, expectedColor);
      assert(state.height >= 45 && state.height <= 55, JSON.stringify(state));
      assert(state.width - state.right > 90 && state.controlsEnd <= state.right, JSON.stringify(state));

      // Window capture includes the native caption buttons, unlike webContents.capturePage().
      const [red, green, blue] = state.surface.match(/\d+/g).map(Number);
      const [width, height] = win.getSize();
      let matches = 0;
      for (let attempt = 0; attempt < 5 && matches !== 3; attempt++) {
        await delay(300);
        const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width, height } });
        const windowHandle = win.getMediaSourceId().split(':')[1];
        const capture = sources.find(source => source.id.split(':')[1] === windowHandle)?.thumbnail;
        assert(capture && !capture.isEmpty(), 'Missing native window capture');
        const size = capture.getSize();
        const bitmap = capture.toBitmap();
        const scale = size.width / state.width;
        matches = 0;
        for (let button = 0; button < 3; button++) {
          const x = Math.floor(scale * (state.right + (button + 0.5) * (state.width - state.right) / 3));
          const y = Math.floor(scale * state.height * 0.72);
          const offset = 4 * (y * size.width + x);
          if ([blue, green, red].every((value, i) => Math.abs(bitmap[offset + i] - value) <= 3)) matches++;
        }
      }
      assert.equal(matches, 3, 'Caption backgrounds should match ' + state.surface);
      console.log('Windows title bar verified', { maximized, dark, ...state });
    }
  }
}

const watchdog = setTimeout(() => { console.error('Window verification timed out'); app.exit(1); }, 90000);
app.once('browser-window-created', (_event, win) => {
  checkWindow(win).then(() => app.exit(0)).catch(error => {
    console.error(error);
    app.exit(1);
  }).finally(() => clearTimeout(watchdog));
});
await import('../electron/main.mjs');
