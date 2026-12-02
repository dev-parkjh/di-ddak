import { tick } from 'svelte';
import { preloadPrintingFace, type PrintingFace } from './game-faces';

type Direction = 'opening' | 'closing';

const artworkWait = 120;
let activeTransition: ViewTransition | undefined;
let preparingOpen = false;

function transitionArtwork(trigger?: HTMLButtonElement) {
  if (!trigger?.isConnected || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  return trigger.querySelector<HTMLElement>('[data-card-detail-art]');
}

function waitForArtwork(face: PrintingFace): Promise<boolean> {
  return new Promise(resolve => {
    const timeout = setTimeout(() => resolve(false), artworkWait);
    const finish = (ready: boolean) => {
      clearTimeout(timeout);
      resolve(ready);
    };
    void preloadPrintingFace(face).then(() => finish(true), () => finish(false));
  });
}

async function finishActiveTransition() {
  const active = activeTransition;
  if (!active) return;
  active.skipTransition();
  await active.finished.catch(() => {});
}

function setSurfaceGeometry(root: HTMLElement, artwork: HTMLElement, thumbnail: DOMRect) {
  const panel = document.querySelector('[data-card-detail-panel][open]');
  const preview = panel?.querySelector('[data-card-detail-preview]');
  if (!panel || !preview) return;

  const bounds = panel.getBoundingClientRect();
  const card = preview.getBoundingClientRect();
  if (!thumbnail.width || !thumbnail.height || !card.width || !card.height) return;
  const x = card.left - bounds.left;
  const y = card.top - bounds.top;
  const scaleX = thumbnail.width / card.width;
  const scaleY = thumbnail.height / card.height;
  // Register the card in both snapshots so the images occupy the same rectangle throughout the morph.
  const properties = {
    '--card-detail-thumbnail-width': `${thumbnail.width}px`,
    '--card-detail-thumbnail-height': `${thumbnail.height}px`,
    '--card-detail-thumbnail-radius': getComputedStyle(artwork).borderRadius,
    '--card-detail-thumbnail-transform': `translate(${x}px, ${y}px) scale(${1 / scaleX}, ${1 / scaleY})`,
    '--card-detail-panel-width': `${bounds.width}px`,
    '--card-detail-panel-height': `${bounds.height}px`,
    '--card-detail-panel-radius': getComputedStyle(panel).borderRadius,
    '--card-detail-panel-transform': `translate(${-x * scaleX}px, ${-y * scaleY}px) scale(${scaleX}, ${scaleY})`
  };
  for (const [name, value] of Object.entries(properties)) root.style.setProperty(name, value);
  return () => {
    for (const name of Object.keys(properties)) root.style.removeProperty(name);
  };
}

function morphCardDetail(artwork: HTMLElement, direction: Direction, update: () => void) {
  const root = document.documentElement;
  const opening = direction === 'opening';
  const thumbnail = artwork.getBoundingClientRect();
  if (!thumbnail.width || !thumbnail.height) return update();
  let clearGeometry = opening ? undefined : setSurfaceGeometry(root, artwork, thumbnail);
  if (!opening && !clearGeometry) return update();
  root.dataset.cardDetailTransition = direction;
  if (opening) artwork.style.viewTransitionName = 'card-detail-panel';

  const transition = document.startViewTransition(async () => {
    // Only one element can claim the shared name in each snapshot.
    if (opening) artwork.style.removeProperty('view-transition-name');
    update();
    if (!opening) artwork.style.viewTransitionName = 'card-detail-panel';
    await tick();
    if (opening) {
      clearGeometry = setSurfaceGeometry(root, artwork, thumbnail);
      if (!clearGeometry) transition.skipTransition();
    }
  });
  activeTransition = transition;

  const cleanup = () => {
    artwork.style.removeProperty('view-transition-name');
    clearGeometry?.();
    delete root.dataset.cardDetailTransition;
    activeTransition = undefined;
  };
  void transition.ready.catch(() => {});
  void transition.finished.then(cleanup, cleanup);
}

export async function openCardDetail(trigger: HTMLButtonElement, open: (trigger: HTMLButtonElement) => void, face?: PrintingFace) {
  if (preparingOpen || activeTransition || !trigger.isConnected) return;
  preparingOpen = true;
  try {
    const artwork = transitionArtwork(trigger);
    const ready = !artwork || !face || await waitForArtwork(face);
    if (!trigger.isConnected) return;
    if (!artwork?.isConnected || !ready) return open(trigger);

    morphCardDetail(artwork, 'opening', () => {
      if (trigger.isConnected) open(trigger);
    });
  } finally {
    preparingOpen = false;
  }
}

export async function closeCardDetail(trigger: HTMLButtonElement | undefined, close: () => void, face?: PrintingFace) {
  if (activeTransition) await finishActiveTransition();
  const artwork = transitionArtwork(trigger);
  if (!artwork) return close();
  if (face && !await waitForArtwork(face)) return close();
  if (!artwork.isConnected) return close();

  morphCardDetail(artwork, 'closing', close);
}

export function skipCardDetailTransition() {
  activeTransition?.skipTransition();
}
