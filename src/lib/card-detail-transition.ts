import { tick } from 'svelte';

type Direction = 'opening' | 'closing';
let activeTransition: ViewTransition | undefined;

export function cardDetailTransitionFinished() {
  return activeTransition?.finished;
}

function transitionArtwork(trigger?: HTMLButtonElement) {
  if (!trigger?.isConnected || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  return trigger.querySelector<HTMLElement>('[data-card-detail-art]');
}

function setSurfaceGeometry(artwork: HTMLElement, thumbnail: DOMRect) {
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
  // Only the snapshot pseudo-elements use these values. Keep them out of the live gallery's cascade.
  const geometry = document.createElement('style');
  geometry.textContent = `::view-transition-group(card-detail-panel) {
    --card-detail-thumbnail-width: ${thumbnail.width}px;
    --card-detail-thumbnail-height: ${thumbnail.height}px;
    --card-detail-thumbnail-radius: ${getComputedStyle(artwork).borderRadius};
    --card-detail-thumbnail-transform: translate(${x}px, ${y}px) scale(${1 / scaleX}, ${1 / scaleY});
    --card-detail-panel-width: ${bounds.width}px;
    --card-detail-panel-height: ${bounds.height}px;
    --card-detail-panel-radius: ${getComputedStyle(panel).borderRadius};
    --card-detail-panel-transform: translate(${-x * scaleX}px, ${-y * scaleY}px) scale(${scaleX}, ${scaleY});
  }`;
  document.head.append(geometry);
  return () => geometry.remove();
}

function morphCardDetail(artwork: HTMLElement, direction: Direction, update: () => void) {
  const root = document.documentElement;
  const opening = direction === 'opening';
  const thumbnail = artwork.getBoundingClientRect();
  if (!thumbnail.width || !thumbnail.height) return update();
  let clearGeometry = opening ? undefined : setSurfaceGeometry(artwork, thumbnail);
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
      clearGeometry = setSurfaceGeometry(artwork, thumbnail);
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

export function openCardDetail(trigger: HTMLButtonElement, open: (trigger: HTMLButtonElement) => void) {
  if (activeTransition || !trigger.isConnected) return;
  const artwork = transitionArtwork(trigger);
  if (!artwork) return open(trigger);
  morphCardDetail(artwork, 'opening', () => {
    if (trigger.isConnected) open(trigger);
  });
}

export async function closeCardDetail(trigger: HTMLButtonElement | undefined, close: () => void) {
  if (activeTransition) {
    activeTransition.skipTransition();
    await activeTransition.finished.catch(() => {});
  }
  const artwork = transitionArtwork(trigger);
  if (!artwork) return close();
  morphCardDetail(artwork, 'closing', close);
}

export function skipCardDetailTransition() {
  activeTransition?.skipTransition();
}
