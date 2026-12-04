import { pagesURL } from '../../electron/renderer-url.mjs';

export async function copyCardAddress(cardId: string, printingId: string | undefined, dialog: HTMLDialogElement) {
  const url = new URL(pagesURL);
  url.searchParams.set('card', cardId);
  if (printingId) url.searchParams.set('printing', printingId);
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(url.href);
      return true;
    } catch {
      // Some embedded views only support copying the current selection.
    }
  }
  if (!dialog.open || !dialog.isConnected) return false;
  const previousFocus = document.activeElement;
  const field = document.createElement('textarea');
  field.value = url.href;
  field.readOnly = true;
  field.style.cssText = 'position:fixed;left:0;top:0;opacity:0;pointer-events:none';
  dialog.append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
  }
}
