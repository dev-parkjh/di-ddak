import type { Scanner } from './model';
import { connectUsbDevice, disconnectUsbDevice, listUsbDevices, requestUsbDevice, watchUsbDevices, webUsbSupported } from './web-adb';
import { cancelPublicScan, downloadPublicFrames, hasPublicCapture, hasPublicDraft, onPublicScanProgress,
  publicEvidence, publicPrintings, resetPublicScan, retryPublicScan, scanPublicDevice } from './web-device-scan';

export function publicScanner(base: Scanner): Scanner {
  return {
    ...base,
    webUsb: {
      supported: webUsbSupported(),
      request: requestUsbDevice,
      reconnect: async serial => { await connectUsbDevice(serial); },
      disconnect: disconnectUsbDevice,
      onChange: watchUsbDevices,
      hasDraft: hasPublicDraft,
      hasCapture: hasPublicCapture
    },
    devices: listUsbDevices,
    launch: async serial => { await (await connectUsbDevice(serial)).launch(); },
    scan: scanPublicDevice,
    retry: retryPublicScan,
    resetScan: resetPublicScan,
    cancel: cancelPublicScan,
    openCaptures: downloadPublicFrames,
    evidence: publicEvidence,
    identifyPrintings: publicPrintings,
    onProgress: onPublicScanProgress
  };
}
