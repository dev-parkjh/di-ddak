const signingIdentity = process.env.CSC_NAME || undefined;
const signMac = Boolean(signingIdentity || process.env.CSC_LINK);
// Electron's system GLib and the native sharp Linux build can load incompatible symbols.
// With the Linux addon excluded, sharp selects its official WASM implementation.
const imageModules = process.platform === 'linux'
  ? ['!node_modules/@img/sharp-linux*/**', '!node_modules/@img/sharp-libvips-linux*/**']
  : ['!node_modules/@img/sharp-wasm32/**'];

module.exports = {
  appId: 'io.diddak.desktop',
  productName: '디딱',
  icon: 'build/icon.png',
  directories: { output: 'release' },
  electronDist: 'node_modules/electron/dist',
  npmRebuild: false,
  toolsets: { appimage: '1.0.3' },
  files: ['electron/**', 'shared/**', 'functions/tier-*.mjs', 'data/decks.json', 'data/card-details.json', 'data/card-art-index.json.gz',
    'data/game-card-display/print*.json', 'licenses/**', ...imageModules],
  extraResources: [
    { from: 'node_modules/@fontsource-variable/dm-sans/LICENSE', to: 'licenses/dm-sans/LICENSE' }
  ],
  asarUnpack: ['node_modules/@openai/codex-*/vendor/**', 'node_modules/@img/**'],
  mac: {
    target: 'dmg',
    category: 'public.app-category.utilities',
    identity: signMac ? signingIdentity : '-',
    hardenedRuntime: signMac,
    forceCodeSigning: signMac,
    artifactName: 'di-ddak-macos-${arch}.${ext}'
  },
  // A solid background avoids Finder alias serialization failures on Intel macOS runners.
  dmg: { backgroundColor: '#ffffff' },
  win: { target: 'nsis', artifactName: 'di-ddak-windows-${arch}.${ext}' },
  linux: {
    target: 'AppImage',
    category: 'Utility',
    executableName: 'di-ddak',
    artifactName: 'di-ddak-linux-' + (process.env.ELECTRON_INSTALL_ARCH || process.arch) + '.${ext}'
  }
};
