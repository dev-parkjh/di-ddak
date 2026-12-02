export function trackScrollbarActivity() {
  const active = new Map<Element, { fade: Animation; timer: number }>();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const forcedColors = matchMedia('(forced-colors: active)');

  function onScroll(event: Event) {
    const element = event.target === document ? document.scrollingElement : event.target;
    if (!(element instanceof Element) || forcedColors.matches) return;

    let entry = active.get(element);
    if (!entry) {
      const fade = element.animate([
        { '--scrollbar-visibility': '0%' }, { '--scrollbar-visibility': '100%' }
      ], { duration: reducedMotion.matches ? 1 : 180, easing: 'ease-out', fill: 'both' });
      entry = { fade, timer: 0 };
      active.set(element, entry);
      fade.onfinish = () => {
        if (fade.playbackRate < 0) {
          fade.cancel();
          active.delete(element);
        }
      };
    } else if (entry.fade.playbackRate < 0) {
      entry.fade.playbackRate = 1;
      entry.fade.play();
    }

    const { fade, timer } = entry;
    window.clearTimeout(timer);
    entry.timer = window.setTimeout(() => {
      fade.playbackRate = -1;
      fade.play();
    }, 650);
  }

  document.addEventListener('scroll', onScroll, { capture: true, passive: true });
  return () => {
    document.removeEventListener('scroll', onScroll, true);
    for (const { fade, timer } of active.values()) {
      window.clearTimeout(timer);
      fade.cancel();
    }
    active.clear();
  };
}
