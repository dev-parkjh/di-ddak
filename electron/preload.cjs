const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
contextBridge.exposeInMainWorld('scanner', {
  platform: process.platform,
  ...(process.platform === 'win32' && { setTitleBarTheme: invoke('windows-title-bar-theme') }),
  decks: invoke('decks'),
  usePublicTier: invoke('use-public-tier'),
  openDeckSource: invoke('open-deck-source'),
  codexStatus: invoke('codex-status'),
  codexReviewScan: invoke('codex-review-scan'),
  codexModels: invoke('codex-models'),
  codexLogin: invoke('codex-login'),
  codexCancelLogin: invoke('codex-cancel-login'),
  codexLogout: invoke('codex-logout'),
  codexAdvice: invoke('codex-advice'),
  codexStop: invoke('codex-stop'),
  onCodexAdviceProgress(callback) {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('codex-advice-progress', listener);
    return () => ipcRenderer.removeListener('codex-advice-progress', listener);
  },
  onCodexChange(callback) {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('codex-changed', listener);
    return () => ipcRenderer.removeListener('codex-changed', listener);
  },
  initial: invoke('initial'),
  cloudAvailable: invoke('cloud-available'),
  cloudLogin: invoke('cloud-login'),
  cloudCancelLogin: invoke('cloud-cancel-login'),
  cloudUseCollection: invoke('cloud-use-collection'),
  cloudReadCollection: invoke('cloud-read-collection'),
  cloudChangeCollection: invoke('cloud-change-collection'),
  openBackupWebsite: invoke('open-backup-website'),
  importCollection: invoke('import-collection'),
  resetScan: invoke('reset-scan'),
  devices: invoke('devices'),
  savedCardArt: invoke('saved-card-art'),
  savedCardEffects: invoke('saved-card-effects'),
  launch: invoke('launch'),
  refreshCatalog: invoke('refresh-catalog'),
  importCatalog: invoke('import-catalog'),
  scan: invoke('scan'),
  importImages: invoke('import-images'),
  retry: invoke('retry'),
  confirmSavedList: invoke('confirm-saved-list'),
  cancel: invoke('cancel'),
  evidence: invoke('evidence'),
  identifyPrintings: invoke('identify-printings'),
  review: invoke('review'),
  setCardQuantity: invoke('set-card-quantity'),
  openCaptures: invoke('open-captures'),
  openStitched: invoke('open-stitched'),
  export: invoke('export'),
  onProgress(callback) {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('progress', listener);
    return () => ipcRenderer.removeListener('progress', listener);
  }
});
