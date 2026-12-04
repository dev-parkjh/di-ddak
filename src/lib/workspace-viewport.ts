export function workspaceViewportBounds(viewport: HTMLElement) {
  const style = getComputedStyle(viewport);
  const topInset = parseFloat(style.scrollPaddingBlockStart) || 0;
  const bottomInset = parseFloat(style.scrollPaddingBlockEnd) || 0;
  return {
    topInset, bottomInset,
    top: viewport.getBoundingClientRect().top + viewport.clientTop + topInset,
    height: viewport.clientHeight - topInset - bottomInset
  };
}
