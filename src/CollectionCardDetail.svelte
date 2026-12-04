<script module lang="ts">
  import { writable } from 'svelte/store';
  import type { CardLanguage } from './lib/game-card-localization';

  const preferredCardLanguage = writable<CardLanguage>('ko');
</script>

<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { ArrowUpRight, Check, ChevronLeft, ChevronRight, CircleAlert, EllipsisVertical, ImageOff, Layers2, Link2, Pencil, X } from '@lucide/svelte';
  import { copyCardAddress } from './lib/card-share';
  import { canonicalCardId } from '../shared/card-data.mjs';
  import { cardPrintings } from '../shared/card-printings.mjs';
  import type { Art, CardEffectSection, PackDropRates, Scan } from './model';
  import { TYPE_LABELS, productDropRate, productLabel, type CollectionCard } from './lib/collection-catalog';
  import { cardDetailTransitionFinished, closeCardDetail, skipCardDetailTransition } from './lib/card-detail-transition';
  import { cardDetail, cardDisplayStats } from './lib/card-details';
  import { collectionPrintingCounts, collectionPrintingQuantity, isOwnedPrintingItem } from './lib/collection-printings';
  import { cardLanguages, gameCardDisplayTexts, gameCardUi, gameRuleSections, visibleRuleText } from './lib/game-card-localization';
  import type { GalleryCard } from './lib/collection-gallery';
  import { gameTextWidth } from './lib/game-effect-layout';
  import { printingFace } from './lib/game-faces';
  import CollectionArt from './CollectionArt.svelte';
  import CollectionPrintingPreview, { type PreviewPrinting } from './CollectionPrintingPreview.svelte';
  import GameEffectBadgeArt from './components/GameEffectBadgeArt.svelte';

  type CardNavigation = { previous?: GalleryCard; next?: GalleryCard; select: (key: string) => void };

  let { card, trigger, local, gameEffects, quantity, scan = null, onReview, onFindDecks, navigation, initialPrintingId,
    onPrintingChange, prepareMorphTarget, allowLinkCopy = false, dropRates, onClose }: {
    card: CollectionCard; local?: Art; gameEffects?: CardEffectSection[]; quantity?: string; scan?: Scan | null;
    trigger?: HTMLButtonElement;
    onReview?: (id: string) => void;
    onFindDecks?: (id: string) => void;
    allowLinkCopy?: boolean;
    navigation?: CardNavigation;
    initialPrintingId?: string;
    onPrintingChange?: (id: string) => void;
    prepareMorphTarget?: (cardId: string, printingId?: string) => Promise<HTMLButtonElement | undefined>;
    dropRates?: PackDropRates;
    onClose: () => void;
  } = $props();
  const languageHeadingId = $props.id();
  let actions = $state<HTMLDivElement>();
  let moreButton = $state<HTMLButtonElement>();
  let menuOpen = $state(false);
  const menuId = languageHeadingId + '-actions';

  $effect(() => {
    if (!menuOpen) return;
    function dismissOutside(event: Event) {
      if (!actions || !event.composedPath().includes(actions)) menuOpen = false;
    }
    document.addEventListener('pointerdown', dismissOutside, true);
    document.addEventListener('focusin', dismissOutside);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside, true);
      document.removeEventListener('focusin', dismissOutside);
    };
  });
  let shareToast = $state.raw<{ copied: boolean }>();

  $effect(() => {
    if (!shareToast) return;
    const timer = window.setTimeout(() => shareToast = undefined, 3000);
    return () => window.clearTimeout(timer);
  });
  let dialog: HTMLDialogElement;
  let closeButton: HTMLButtonElement;
  let cardContent: HTMLDivElement;
  let preview: ReturnType<typeof CollectionPrintingPreview>;
  let detailBody = $state<HTMLDivElement>();
  let morphOrigin: HTMLElement | null | undefined;
  const opening = cardDetailTransitionFinished();
  let effectsReady = $state(!opening);
  let closing = $state(false);
  let switchingCard = $state(false);
  let slidingOut = false;
  let cardPreparation: AbortController | undefined;
  let cardSlide: Animation | undefined;
  let thumbnailFade: Animation | undefined;
  let sourceRequest = 0;
  let error = $state('');
  let selectedPrinting = $state('');
  let identified = $state.raw<Record<number, string>>({});
  let identifying = $state(false);
  const format = new Intl.NumberFormat('ko-KR');
  const rateFormat = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const detail = $derived(cardDetail(card.id));
  const stats = $derived(cardDisplayStats(card.id));
  const printings = $derived(cardPrintings(card.id, { gameLabels: true }).map(printing => ({
    ...printing, face: printingFace(printing), texts: gameCardDisplayTexts(card.id, printing.id)
  })));
  const showPrintings = $derived(printings.length > 1);
  const activePrinting = $derived(printings.find(printing => printing.id === (selectedPrinting || initialPrintingId)) ?? printings[0]);
  const acquisitionProducts = $derived(card.packs.map(id => ({
    id, label: productLabel(id), rate: productDropRate(card.id, id, activePrinting, dropRates)
  })));
  const hasDropRates = $derived(acquisitionProducts.some(product => typeof product.rate === 'number'));
  const texts = $derived(activePrinting?.texts ?? gameCardDisplayTexts(card.id));
  const languages = $derived((Object.keys(cardLanguages) as CardLanguage[]).filter(language => texts[language]));
  const language = $derived(texts[$preferredCardLanguage] ? $preferredCardLanguage : languages[0] ?? 'ko');
  const localized = $derived(texts[language]);
  const ui = $derived(gameCardUi[language]);
  const gameRules = $derived(localized ? gameRuleSections(localized, language) : []);
  const previewPrintings = $derived(printings.map(printing => ({ ...printing, language, gameText: printing.texts[language] })));
  const previousPrinting = $derived(adjacentPrinting(navigation?.previous, $preferredCardLanguage));
  const nextPrinting = $derived(adjacentPrinting(navigation?.next, $preferredCardLanguage));
  const neighborPrintings = $derived([previousPrinting, nextPrinting].filter(printing => printing !== undefined));
  const name = $derived(localized?.name || stats?.name || card.name);
  const colors = $derived(stats?.colors ?? card.colors);
  const type = $derived((language !== 'ko' && localized?.typeLabel) || (stats ? TYPE_LABELS[stats.type] : card.typeLabel));
  const traits = $derived(localized ? localized.traits : card.traits.join(' · '));
  const rarity = $derived(stats?.rarity || printings[0]?.rarity || card.rarity);
  const level = $derived(stats ? stats.level : card.level);
  const cardItems = $derived((scan?.items ?? []).filter(item => canonicalCardId(item.id ?? '') === card.id));
  const ownedItems = $derived(scan?.manualQuantities?.[card.id] === undefined ? cardItems.filter(isOwnedPrintingItem) : []);
  const printingCounts = $derived(collectionPrintingCounts(printings, ownedItems, card.quantity, identified));
  const unassigned = $derived(printingCounts.unassigned);
  const quantityLabel = $derived(card.quantity ? `${showPrintings ? '전체 보유' : '보유'} ${quantity}` : quantity);
  const printingStatus = $derived(identifying ? '저장된 캡처에서 가공을 확인하는 중'
    : showPrintings && unassigned ? `가공 미확인 ${format.format(unassigned)}장` : '');
  const effects = $derived(detail?.effects);
  const gameSections = $derived(gameEffects ?? local?.gameEffects);
  const sections = $derived(gameSections ?? effects?.sections);
  const languageLabels: Record<string, string> = { ko: '한국어', en: '영어', ja: '일본어' };

  function adjacentPrinting(tile: GalleryCard | undefined, preferred: CardLanguage): PreviewPrinting | undefined {
    if (!tile) return;
    const printing = tile.printing ?? cardPrintings(tile.card.id, { gameLabels: true })[0];
    if (!printing) return;
    const texts = gameCardDisplayTexts(tile.card.id, printing.id);
    const language = texts[preferred] ? preferred : (Object.keys(cardLanguages) as CardLanguage[]).find(option => texts[option]) ?? 'ko';
    return { ...printing, face: printingFace(printing), language, gameText: texts[language] };
  }

  onMount(() => {
    setMorphOrigin(trigger);
    dialog.toggleAttribute('data-morphed-open', document.documentElement.dataset.cardDetailTransition === 'opening');
    // A restored card has no opener. Start focus on the dialog so Tab reaches Close first.
    dialog.toggleAttribute('autofocus', !trigger);
    dialog.showModal();
    // Start shader setup and saved-capture recognition after the opening snapshot finishes.
    const enableEffects = () => { if (dialog?.open && !closing) effectsReady = true; };
    void opening?.then(enableEffects, enableEffects);
    return () => {
      stopCardSlide();
      setMorphOrigin(undefined);
    };
  });

  $effect(() => {
    const prepare = prepareMorphTarget;
    const cardId = card.id;
    const printingId = activePrinting?.id;
    if (!prepare || closing || slidingOut) return;
    let current = true;
    void untrack(() => prepare(cardId, printingId)).then(target => {
      if (current && dialog.open && !closing && !slidingOut) setMorphOrigin(target);
    }).catch(() => {});
    return () => { current = false; };
  });

  $effect(() => {
    const scanId = scan?.id;
    const cardId = card.id;
    const resolve = window.scanner?.identifyPrintings;
    identified = {};
    const hasEvidence = showPrintings && ownedItems.some(item =>
      item.printingId === undefined && item.list && item.x !== undefined && item.y !== undefined);
    identifying = Boolean(scanId && resolve && hasEvidence);
    if (!hasEvidence || !scanId || !resolve || !effectsReady) return;
    let current = true;
    void resolve(scanId, cardId)
      .then(result => { if (current) identified = result; })
      .catch(() => {})
      .finally(() => { if (current) identifying = false; });
    return () => { current = false; };
  });

  function printingCount(id: string) {
    return collectionPrintingQuantity(printingCounts, id);
  }

  function formatDropRate(rate: number | null) {
    if (rate === null) return '확률 정보 없음';
    if (rate > 0 && rate < 0.005) return '<0.01%';
    return `${rateFormat.format(rate)}%`;
  }

  function selectLanguage(option: CardLanguage) {
    if (option === language) return;
    preferredCardLanguage.set(option);
    if (detailBody) detailBody.scrollTop = 0;
  }

  function selectPrinting(id: string) {
    if (closing) return;
    if (onPrintingChange) onPrintingChange(id);
    else selectedPrinting = id;
  }

  async function openSource(url: string) {
    const request = ++sourceRequest;
    try { await window.scanner.openDeckSource(url); }
    catch (value) {
      if (request === sourceRequest) error = value instanceof Error ? value.message : String(value);
    }
  }

  async function selectCard(id: string) {
    if (cardContent.contains(document.activeElement)) closeButton.focus({ preventScroll: true });
    switchingCard = true;
    selectedPrinting = '';
    error = '';
    sourceRequest++;
    navigation?.select(id);
    await tick();
    switchingCard = false;
  }

  function stopCardSlide() {
    cardPreparation?.abort();
    cardPreparation = undefined;
    cardSlide?.cancel();
    thumbnailFade?.cancel();
    cardSlide = undefined;
    thumbnailFade = undefined;
    slidingOut = false;
    dialog?.removeAttribute('data-card-sliding');
  }

  function startCardSlide(frames: Keyframe[], timing: KeyframeAnimationOptions, artwork: HTMLElement | null | undefined,
    [fromOpacity, toOpacity]: readonly [string, string]) {
    dialog.setAttribute('data-card-sliding', '');
    const panel = cardContent.animate(frames, timing);
    cardSlide = panel;
    if (artwork?.animate) {
      const fade = artwork.animate([{ opacity: fromOpacity }, { opacity: toOpacity }], timing);
      thumbnailFade = fade;
      // Match the browser's first playable frame, including when mounting the next card takes longer.
      void Promise.all([panel.ready, fade.ready]).then(() => {
        if (cardSlide === panel && thumbnailFade === fade && panel.startTime !== null && fade.startTime !== panel.startTime) {
          fade.startTime = panel.startTime;
        }
      }).catch(() => {});
      void fade.finished.catch(() => {});
    }
    return panel;
  }

  async function moveCard(direction: 'previous' | 'next') {
    const neighbor = navigation?.[direction];
    if (closing || !dialog.open || slidingOut || cardPreparation || !neighbor) return;

    const preparation = new AbortController();
    cardPreparation = preparation;
    const printing = direction === 'previous' ? previousPrinting : nextPrinting;
    // Keep the current card in place until the next card's first frame or fallback is ready.
    const prepared = await preview.waitForPrinting(printing?.id, preparation.signal);
    if (cardPreparation === preparation) cardPreparation = undefined;
    if (!prepared || closing || !dialog.open || navigation?.[direction]?.key !== neighbor.key) return;

    if (!cardContent.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      stopCardSlide();
      await selectCard(neighbor.key);
      return;
    }

    const directionSign = direction === 'next' ? 1 : -1;
    const { opacity, transform } = getComputedStyle(cardContent);
    const origin = prepareMorphTarget ? morphOrigin : undefined;
    const originStyle = origin ? getComputedStyle(origin) : undefined;
    const originOpacity = originStyle?.opacity ?? '0';
    const restingOpacity = originStyle?.getPropertyValue('--card-thumbnail-opacity').trim() || '1';
    stopCardSlide();
    const outgoing = startCardSlide([
      { opacity, transform },
      { opacity: 0, transform: `translateX(${-directionSign * 30}px)` }
    ], { duration: 90, easing: 'cubic-bezier(.4, 0, .8, .5)', fill: 'forwards' }, origin, [originOpacity, restingOpacity]);
    slidingOut = true;

    const finished = await outgoing.finished.then(() => true, () => false);
    if (!finished || cardSlide !== outgoing) return;
    if (!dialog.open || navigation?.[direction]?.key !== neighbor.key) {
      stopCardSlide();
      return;
    }

    await selectCard(neighbor.key);
    if (cardSlide !== outgoing || !dialog.open) return;
    const target = prepareMorphTarget ? await prepareMorphTarget(card.id, activePrinting?.id).catch(() => undefined) : undefined;
    if (cardSlide !== outgoing || !dialog.open) return;

    const artwork = target?.querySelector<HTMLElement>('[data-card-detail-art]');
    const targetOpacity = artwork ? getComputedStyle(artwork).opacity : '1';
    if (prepareMorphTarget) setMorphOrigin(target);
    stopCardSlide();
    const incoming = startCardSlide([
      { opacity: 0, transform: `translateX(${directionSign * 42}px)` },
      { opacity: 1, transform: 'translateX(0)' }
    ], { duration: 180, easing: 'cubic-bezier(.16, 1, .3, 1)' }, artwork, [targetOpacity, '0']);
    const clear = () => { if (cardSlide === incoming) stopCardSlide(); };
    void incoming.finished.then(clear, clear);
  }

  function handleDetailKeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing) return;
    if (menuOpen) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMenu();
      } else if (event.key === 'Tab') {
        closeMenu();
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const items = Array.from(actions?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      }
      return;
    }
    if (event.key === 'Escape') {
      dismiss(event);
      return;
    }
    if (!navigation || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    void moveCard(event.key === 'ArrowLeft' ? 'previous' : 'next');
  }

  async function openMenu(last = false) {
    menuOpen = true;
    await tick();
    if (menuOpen) actions?.querySelector<HTMLButtonElement>(last ? '[role="menuitem"]:last-child' : '[role="menuitem"]')?.focus();
  }

  function closeMenu() {
    moreButton?.focus({ preventScroll: true });
    menuOpen = false;
  }

  async function shareCard() {
    closeMenu();
    const copied = await copyCardAddress(card.id, activePrinting?.id, dialog);
    shareToast = { copied };
  }

  function setMorphOrigin(button?: HTMLButtonElement) {
    const artwork = button?.querySelector<HTMLElement>('[data-card-detail-art]');
    if (artwork === morphOrigin) return;
    morphOrigin?.removeAttribute('data-card-detail-origin');
    morphOrigin = artwork;
    morphOrigin?.setAttribute('data-card-detail-origin', '');
  }

  async function dismiss(event: Event) {
    if (!event.cancelable) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    stopCardSlide();
    const element = dialog;
    const target = prepareMorphTarget
      ? await prepareMorphTarget(card.id, activePrinting?.id).catch(() => undefined)
      : trigger;
    await tick();
    if (!element.isConnected || !element.open) return;
    setMorphOrigin(target);
    await closeCardDetail(target, () => {
      if (!element.isConnected || !element.open) return;
      element.close();
      if (prepareMorphTarget && target?.isConnected) target.focus({ preventScroll: true });
    });
  }

  function closeDetail() {
    stopCardSlide();
    if (!closing) skipCardDetailTransition();
    onClose();
  }
</script>

{#snippet effectText(text: string, language: string | undefined)}
  <p lang={language}>{#each text.split(/(【[^】\n]+】)/u) as part, index}{#if index % 2}<span class="effect-keyword">{part.slice(1, -1)}</span>{:else}{part}{/if}{/each}</p>
{/snippet}

{#snippet gameEffectChip(mark: string, label: string)}
  {@const width = Math.max(1, gameTextWidth(label, language)) + (mark === '000004' ? 1.36 : 1.12)}
  <span class="game-effect-chip" data-effect-mark={mark}>
    <svg viewBox="0 0 {width} 1.35" preserveAspectRatio="none" aria-hidden="true">
      <GameEffectBadgeArt badges={[{ mark, x: 0, y: 0, w: width, h: 1.35 }]} flat />
    </svg>{label}
  </span>
{/snippet}

{#snippet cardMetrics()}
  {#if stats && (stats.cost !== null || stats.dp !== null || stats.evolution.length)}
    <dl class="card-metrics">
      {#if stats.cost !== null}
        <div lang={language}><dt>{stats.type === 'Option' ? ui.useCost : ui.playCost}</dt><dd>{stats.cost}</dd></div>
      {/if}
      {#if stats.dp !== null}
        <div><dt>DP</dt><dd>{format.format(stats.dp)}</dd></div>
      {/if}
      {#each stats.evolution as entry}
        <div lang={language}>
          <dt>{ui.evolutionCost}</dt>
          <dd><strong>{entry.cost}</strong><span class="evolution-origin"><span class="color-dot" data-color={entry.color} aria-hidden="true"></span>{ui.colors[entry.color]} Lv.{entry.level}</span></dd>
        </div>
      {/each}
    </dl>
  {/if}
{/snippet}

<dialog class="card-dialog" class:with-printings={showPrintings} class:with-navigation={Boolean(navigation)}
  bind:this={dialog} aria-labelledby="owned-card-title"
  data-card-detail-panel closedby="any" oncancel={dismiss} onclose={closeDetail} onkeydown={handleDetailKeydown}>
  <header class="detail-header">
    <div>
      <div class="detail-title" aria-live={navigation ? 'polite' : undefined} aria-atomic={navigation ? 'true' : undefined}>
        <h2 id="owned-card-title" lang={localized ? language : undefined}>{name}</h2>
        <span class="detail-id">{card.id}</span>
      </div>
      {#if !localized && card.englishName && card.englishName !== name}
        <p class="english-name" lang="en">{card.englishName}</p>
      {/if}
    </div>
    <form method="dialog" class="close-card" onsubmit={dismiss}>
      <button class="button outline icon-button" aria-label="카드 상세 닫기" bind:this={closeButton}><X size={18} /></button>
    </form>
  </header>
  {#if navigation}
    <button type="button" class="card-step previous-card" aria-label="이전 카드" aria-keyshortcuts="ArrowLeft" title="이전 카드 (←)"
      aria-disabled={!navigation.previous} tabindex={navigation.previous ? 0 : -1} onclick={() => moveCard('previous')}>
      <ChevronLeft size={26} aria-hidden="true" />
    </button>
    <button type="button" class="card-step next-card" aria-label="다음 카드" aria-keyshortcuts="ArrowRight" title="다음 카드 (→)"
      aria-disabled={!navigation.next} tabindex={navigation.next ? 0 : -1} onclick={() => moveCard('next')}>
      <ChevronRight size={26} aria-hidden="true" />
    </button>
  {/if}
  <div class="card-dialog-viewport">
    <div class="card-dialog-content" bind:this={cardContent}>
      <div class="detail-art">
        <CollectionPrintingPreview bind:this={preview} cardId={card.id} printings={previewPrintings} neighbors={neighborPrintings} {effectsReady}
          selectedId={activePrinting?.id} settling={switchingCard || (closing && Boolean(prepareMorphTarget))} {name} />
      </div>
      {#key card.id}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users can focus this scrollable region.) -->
        <div class="detail-body" role="region" aria-label="카드 상세 정보" tabindex="0" bind:this={detailBody}>
          {#if allowLinkCopy || onFindDecks}
            <div class="card-actions" bind:this={actions}>
              <button type="button" class="card-action" aria-label="더보기" aria-haspopup="menu"
                aria-controls={menuId} aria-expanded={menuOpen} bind:this={moreButton}
                onkeydown={event => {
                  if (!menuOpen && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                    event.preventDefault();
                    void openMenu(event.key === 'ArrowUp');
                  }
                }}
                onclick={() => menuOpen ? closeMenu() : openMenu()}>
                <EllipsisVertical size={18} aria-hidden="true" />
              </button>
              <div class="card-action-menu" role="menu" aria-label="카드 작업" id={menuId} hidden={!menuOpen}>
                {#if onFindDecks}
                  <button type="button" role="menuitem" tabindex="-1" onclick={() => { closeMenu(); onFindDecks?.(card.id); }}>
                    <Layers2 size={18} aria-hidden="true" /> 활용덱 찾기
                  </button>
                {/if}
                {#if allowLinkCopy}
                  <button type="button" role="menuitem" tabindex="-1" onclick={shareCard}>
                    <Link2 size={18} aria-hidden="true" /> 링크 복사
                  </button>
                {/if}
              </div>
            </div>
          {/if}
          <div class="detail-toolbar">
            {#if languages.length > 1}
              <div class="card-languages" role="group" aria-labelledby={languageHeadingId}>
                <p class="picker-heading" id={languageHeadingId}>언어</p>
                {#each languages as option (option)}
                  <button type="button" class="language-badge" lang={option} aria-pressed={language === option}
                    onclick={() => selectLanguage(option)}><span>{cardLanguages[option].label}</span></button>
                {/each}
              </div>
            {/if}
          </div>
          {#if showPrintings}
            <div class="printing-picker" role="group" aria-label={quantity === undefined ? '가공' : '가공별 보유 수량'}>
              <p class="picker-heading">가공</p>
              <ul class="printing-list">
                {#each printings as printing (printing.id)}
                  {@const count = printingCount(printing.id)}
                  <li>
                    <button type="button" class="printing-option" aria-pressed={activePrinting?.id === printing.id}
                      aria-label={quantity === undefined ? printing.label : `${printing.label} · ${count === null ? '보유 수량 미확인' : '보유 ' + format.format(count) + '장'}`}
                      onclick={() => selectPrinting(printing.id)}>
                      <span class="printing-preview" class:unowned={quantity !== undefined && count === 0}>
                        {#if printing.face}
                          <span class="printing-surface"><CollectionArt images={[printing.face]} {language} gameText={printing.texts[language]}>
                            {#snippet empty()}<ImageOff size={19} strokeWidth={1.5} aria-hidden="true" />{/snippet}
                          </CollectionArt></span>
                        {:else}
                          <ImageOff size={19} strokeWidth={1.5} aria-hidden="true" />
                        {/if}
                        {#if quantity !== undefined}
                          <span class="printing-count" class:unknown={count === null} aria-hidden="true">{count === null ? '—' : format.format(count)}</span>
                        {/if}
                        <span class="printing-label">{printing.label}</span>
                      </span>
                    </button>
                  </li>
                {/each}
              </ul>
            </div>
          {/if}
          <ul class="detail-badges" aria-label="카드 속성">
            {#each colors as color (color)}
              <li class="badge color-badge" lang={language}><span class="color-dot" data-color={color} aria-hidden="true"></span>{ui.colors[color]}</li>
            {/each}
            {#if type}<li class="badge" lang={language}>{type}</li>{/if}
            {#if level !== null}<li class="badge">Lv.{level}</li>{/if}
            {#if rarity}<li class="badge">{rarity}</li>{/if}
            {#if quantity !== undefined && onReview}
              <li>
                <button type="button" class="badge quantity-badge quantity-edit" aria-haspopup="dialog" aria-controls="scan-review"
                  aria-label={card.quantity === null ? '보유 수량 입력' : `${quantityLabel} · 수량 수정`}
                  title={printingStatus ? `수량 수정 · ${printingStatus}` : '보유 수량 편집'}
                  onclick={() => onReview?.(card.id)}>
                  {card.quantity === null ? '보유 수량 입력' : quantityLabel}<Pencil size={12} aria-hidden="true" />
                </button>
              </li>
            {:else if quantity !== undefined}
              <li class="badge quantity-badge" title={printingStatus || undefined}>{quantityLabel}</li>
            {/if}
          </ul>
          {#if traits}<p class="detail-traits" lang={localized ? language : undefined}>{traits}</p>{/if}
          {@render cardMetrics()}
          <section class="effects" aria-label="카드 효과">
            {#if localized}
              {#each gameRules as section}
                <section class="effect" lang={language}>
                  <h3>{section.label}</h3>
                  <p>{#each section.runs as run}{#if run.mark}{@render gameEffectChip(run.mark, visibleRuleText(run.text).trim())}{:else}{visibleRuleText(run.text)}{/if}{/each}</p>
                </section>
              {:else}
                <section lang={language}>
                  <h3>{cardLanguages[language].main}</h3>
                  <p>{cardLanguages[language].empty}</p>
                </section>
              {/each}
              <p class="game-source">알리시온 게임 데이터</p>
            {:else if sections}
              {#each sections as section}
                <section class="effect">
                  <h3>{section.label}</h3>
                  {@render effectText(section.text, gameSections ? 'ko' : effects?.language)}
                </section>
              {:else}
                <h3>카드 효과</h3>
                <p>수록된 효과가 없는 카드입니다.</p>
              {/each}
              {#if gameSections}
                <p class="game-source">알리시온 게임 파일 · 한국어</p>
              {:else if effects}
                <button class="source" onclick={() => openSource(effects!.sourceUrl)}>
                  {effects.sourceLabel} · {languageLabels[effects.language] ?? effects.language}<ArrowUpRight size={13} aria-hidden="true" />
                </button>
              {/if}
              {#if effects?.originalSections?.length}
                <details class="original">
                  <summary>{gameSections ? '영문 참고 · Alysion GG' : '영문 원문'}</summary>
                  {#each effects.originalSections as section}
                    <div class="effect">
                      <h4>{section.label}</h4>
                      {@render effectText(section.text, 'en')}
                    </div>
                  {/each}
                </details>
              {/if}
            {:else}
              <h3>카드 효과</h3>
              <p>이 카드의 효과 텍스트는 아직 등록되지 않았습니다.</p>
            {/if}
          </section>
          {#if acquisitionProducts.length}
            <section class="detail-products">
              <div class="product-heading">
                <h3>획득 상품</h3>
                {#if hasDropRates}<span>카드 1장 기준</span>{/if}
              </div>
              <ul>
                {#each acquisitionProducts as product (product.id)}
                  <li>
                    <span class="badge product-badge">{product.label}</span>
                    {#if product.rate !== undefined}
                      <span class="product-rate">
                        {formatDropRate(product.rate)}
                      </span>
                    {/if}
                  </li>
                {/each}
              </ul>
            </section>
          {/if}
        </div>
      {/key}
    </div>
  </div>
  <div class="operation-toast">
    <div role="status">
      {#if shareToast}
        <div class="notice" class:warning={!shareToast.copied}>
          {#if shareToast.copied}<Check size={17} aria-hidden="true" />{:else}<CircleAlert size={17} aria-hidden="true" />{/if}
          <span>{shareToast.copied ? '주소가 클립보드에 복사되었습니다.' : '주소를 복사하지 못했습니다. 클립보드 권한을 확인해 주세요.'}</span>
        </div>
      {/if}
    </div>
  </div>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</dialog>

<style>
  .card-dialog {
    width: min(840px, calc(100% - 28px)); height: fit-content; max-height: min(720px, 90dvh); margin: auto; padding: 0;
    position: fixed; border: 1px solid var(--panel-border); border-radius: 14px;
    color: var(--ink); background: var(--floating-surface); overflow: hidden;
  }
  .card-dialog[open] { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; }
  .card-dialog:focus { outline: none; }
  .card-dialog.with-printings { width: min(950px, calc(100% - 28px)); }
  .card-dialog.with-navigation {
    --card-step-size: 44px;
    --card-step-gap: 8px;
    width: min(950px, calc(100% - 2 * (var(--card-step-size) + var(--card-step-gap) + 8px)));
    overflow: visible;
  }
  .card-dialog::backdrop { background: light-dark(rgb(17 25 43 / 57%), rgb(0 0 0 / 72%)); }
  @media (prefers-reduced-motion: no-preference) {
    .card-dialog[open]:not([data-morphed-open]) { animation: card-dialog-appear 160ms ease-out; }
    .printing-option { transition: background-color 140ms ease, border-color 140ms ease; }
  }
  @keyframes card-dialog-appear { from { opacity: 0; } }
  :global([data-card-detail-transition]) .card-dialog[open] { view-transition-name: card-detail-panel; animation: none; }
  .detail-header { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 20px 24px; border-bottom: 1px solid var(--section-divider); }
  .detail-header > div { min-width: 0; }
  .detail-title { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; }
  .detail-title h2 { font-size: clamp(21px, 4vw, 27px); line-height: 1.2; letter-spacing: -.025em; overflow-wrap: anywhere; }
  .detail-id { color: var(--muted); font-weight: 650; font-size: 13px; font-variant-numeric: tabular-nums; }
  .english-name { margin-top: 4px; color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
  .card-languages { display: flex; flex-wrap: wrap; min-width: 0; column-gap: 6px; }
  .card-languages .picker-heading { flex-basis: 100%; margin-bottom: 1px; }
  .language-badge {
    display: inline-grid; align-items: center; min-height: 28px; padding: 0; border: 0; border-radius: 6px;
    background: none; color: var(--muted); font-size: 11px; font-weight: 650;
  }
  .language-badge span {
    display: inline-flex; align-items: center; min-height: 22px;
    padding-inline: 8px; border: 1px solid var(--panel-border); border-radius: 999px;
    background: light-dark(transparent, var(--control-surface));
  }
  .language-badge:hover span { border-color: var(--control-hover-border); color: var(--accent); background: light-dark(transparent, var(--hover-surface)); }
  .language-badge[aria-pressed="true"] span { border-color: var(--accent-border); background: var(--wash); color: var(--accent); }
  .language-badge:focus-visible { outline-offset: 1px; }
  @media (pointer: coarse) {
    .language-badge { min-height: 44px; }
  }
  .close-card { display: flex; flex: none; }
  .close-card .icon-button { min-height: 36px; width: 36px; }
  .card-dialog-content {
    position: relative;
    display: grid; grid-template-columns: minmax(0, 6fr) minmax(0, 9fr); grid-template-rows: minmax(0, 1fr);
    min-height: 0; gap: 24px; padding: var(--detail-inset);
  }
  .card-dialog-viewport { --detail-inset: 24px; position: relative; display: grid; grid-template-rows: minmax(0, 1fr); min-height: 0; overflow: clip; }
  .card-step {
    position: absolute; inset-block-start: 50%; translate: 0 -50%;
    display: grid; place-items: center; width: var(--card-step-size); height: var(--card-step-size);
    padding: 0; border: 0; border-radius: 8px; background: transparent; color: white;
  }
  .previous-card { inset-inline-end: calc(100% + var(--card-step-gap)); }
  .next-card { inset-inline-start: calc(100% + var(--card-step-gap)); }
  .card-step[aria-disabled="true"] { opacity: .4; cursor: default; }
  .card-step:focus-visible { outline-color: white; outline-offset: 1px; }
  :global([data-card-detail-transition]) .card-step { visibility: hidden; }
  @media (hover: hover) {
    .card-step[aria-disabled="false"]:hover { background: rgb(255 255 255 / 15%); }
  }
  @media (prefers-reduced-motion: no-preference) {
    .card-step { transition: background-color 120ms ease-out; }
  }
  .detail-art {
    display: grid; align-items: start; justify-items: center; align-self: start;
    width: 100%; aspect-ratio: 367 / 512; min-height: 0; max-height: 100%; container-type: size;
  }
  .detail-art :global([data-card-detail-preview]) { width: min(100%, calc(100cqh * 367 / 512)); }
  .printing-picker { min-width: 0; margin-bottom: 14px; }
  .picker-heading { margin: 0 0 7px; color: var(--muted); font-size: 12px; font-weight: 700; }
  .printing-list { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; list-style: none; }
  .printing-list li { flex: 0 1 88px; }
  .printing-option {
    display: block; width: 100%; padding: 3px;
    border: 1px solid var(--panel-border); border-radius: 8px; background: var(--control-surface); color: var(--ink);
    text-align: center; cursor: pointer;
  }
  .printing-option:hover { border-color: var(--control-hover-border); background: light-dark(var(--paper), var(--hover-surface)); }
  .printing-option[aria-pressed="true"] { border-color: var(--control-hover-border); background: var(--wash); }
  .printing-option:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .printing-preview { position: relative; display: grid; place-items: center; height: 44px; overflow: hidden; border-radius: 4px; background: light-dark(#eef1f5, #282828); color: var(--muted); }
  .printing-preview > :global(svg) { align-self: start; margin-top: 5px; }
  .printing-surface { position: absolute; top: 34%; width: 100%; transform: translateY(-34%); }
  .printing-preview.unowned .printing-surface { opacity: .52; }
  .printing-count {
    position: absolute; inset-block-start: 3px; inset-inline-end: 3px; min-width: 17px; padding: 0 4px;
    border-radius: 4px; background: var(--navy); color: white; font-size: 10px; font-weight: 750;
    line-height: 14px; font-variant-numeric: tabular-nums;
  }
  .printing-count.unknown { background: light-dark(#e7ebf2, #383838); color: light-dark(#49566c, #dededb); }
  .printing-label {
    position: absolute; inset-inline: 3px; inset-block-end: 3px;
    color: white; font-size: 10px; line-height: 1.1; font-weight: 750; overflow-wrap: anywhere;
    -webkit-text-stroke: 2px var(--navy); paint-order: stroke fill;
    text-shadow: 0 1px 2px var(--navy);
  }
  /* Let the artwork size the shared desktop row. */
  .detail-body {
    --more-button-size: 36px;
    display: flex; flex-direction: column; min-width: 0; min-height: 0; contain: size;
    margin: -4px; padding: 4px; overflow: hidden auto; overscroll-behavior-y: contain;
    scrollbar-gutter: stable;
  }
  .detail-body > * { flex: none; }
  .detail-toolbar { margin-bottom: 8px; }
  .detail-toolbar:empty { display: none; }
  .card-actions + .detail-toolbar {
    display: block; min-block-size: var(--more-button-size); padding-inline-end: calc(var(--more-button-size) + 8px);
  }
  .card-actions {
    position: sticky; inset-block-start: 4px; z-index: 2; align-self: flex-end;
    margin-block-end: calc(0px - var(--more-button-size)); border-radius: 7px; background: var(--floating-surface);
  }
  .card-action-menu {
    position: absolute; inset-inline-end: 0; inset-block-start: calc(100% + 6px);
    width: max-content; min-width: 132px; padding: 4px; border: 1px solid var(--section-divider);
    border-radius: 9px; background: var(--floating-surface); box-shadow: 0 4px 14px rgb(0 0 0 / 20%);
  }
  .card-action-menu button {
    display: flex; align-items: center; gap: 9px; width: 100%; min-height: 36px; padding: 6px 10px;
    border: 0; border-radius: 5px; background: transparent; color: var(--ink); font-size: 13px;
  }
  .card-action-menu button:hover,
  :global(:root[data-keyboard-navigation]) .card-action-menu button:focus-visible { background: var(--hover-surface); }
  .card-action-menu button:focus-visible { outline-offset: -2px; }
  .card-action {
    display: grid; place-items: center; width: var(--more-button-size); height: var(--more-button-size); padding: 0;
    border: 0; border-radius: 7px; background: transparent; color: var(--muted);
  }
  .card-action:is(:hover, [aria-expanded="true"]),
  :global(:root[data-keyboard-navigation]) .card-action:focus-visible { background: var(--hover-surface); color: var(--ink); }
  @media (pointer: coarse) {
    .card-action-menu button { min-height: 44px; }
  }
  .detail-body:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .card-metrics { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0 0; color: var(--ink); }
  .card-metrics > div { display: grid; align-content: start; gap: 4px; padding: 7px 9px; border-radius: 6px; background: light-dark(#eef1f5, #3a3a3a); }
  .card-metrics dt { font-size: 11px; color: var(--muted); }
  .card-metrics dd { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 6px; margin: 0; font-size: 14px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .evolution-origin { display: inline-flex; gap: 4px; align-items: center; font-size: 11px; font-weight: 550; }
  .detail-badges { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; list-style: none; }
  .badge { display: inline-flex; align-items: center; gap: 6px; min-height: 25px; padding: 3px 9px; border-radius: 6px; background: light-dark(#eef1f5, #3a3a3a); color: light-dark(#35445d, #dededb); font-size: 12px; font-weight: 650; }
  .color-badge { background: var(--control-surface); box-shadow: inset 0 0 0 1px var(--panel-border); }
  .quantity-badge { background: var(--navy); color: white; font-variant-numeric: tabular-nums; }
  .quantity-edit { border: 0; }
  .quantity-edit:hover,
  :global(:root[data-keyboard-navigation]) .quantity-edit:focus-visible { background: var(--accent-hover); }
  @media (pointer: coarse) {
    .quantity-edit { min-height: 44px; }
  }
  .detail-traits { margin-top: 9px; color: var(--muted); font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
  .effects {
    margin-top: 20px; padding-top: 16px; border-top: 1px solid var(--border);
  }
  .detail-body h3 { margin: 0 0 6px; font-size: 14px; }
  .effect + .effect { margin-top: 13px; }
  .effect h4 { margin: 0 0 4px; color: var(--muted); font-size: 12px; }
  .effects p { margin: 0; font-size: 14px; line-height: 1.8; white-space: pre-line; overflow-wrap: anywhere; }
  .effects p:lang(en) { line-height: 1.68; }
  .game-effect-chip {
    --effect-chip-fill: light-dark(#eef1f6, #363636);
    --effect-chip-rim: light-dark(#dae1ed, #555553);
    position: relative; isolation: isolate; display: inline-block; max-inline-size: 100%;
    margin-inline: .14em; padding: 2px .56em; color: light-dark(#42536b, #dededb);
    font-size: .88em; font-weight: 700; line-height: 1.35;
  }
  .game-effect-chip[data-effect-mark="000000"] {
    --effect-chip-fill: light-dark(#fff0e4, #40332a); --effect-chip-rim: light-dark(#f0d4be, #674e3b); color: light-dark(#82451f, #f1c6a5);
  }
  .game-effect-chip[data-effect-mark="000001"] {
    --effect-chip-fill: light-dark(#edf2ff, #303644); --effect-chip-rim: light-dark(#ccd8f0, #4e5a70); color: light-dark(#334b79, #cbd7e8);
  }
  .game-effect-chip[data-effect-mark="000002"] {
    --effect-chip-fill: light-dark(#f8eaf3, #3b3140); --effect-chip-rim: light-dark(#e9cfe0, #604a65); color: light-dark(#743f64, #decce6);
  }
  .game-effect-chip svg {
    position: absolute; inset: 0; width: 100%; height: 100%; z-index: -1; pointer-events: none;
  }
  .game-effect-chip[data-effect-mark="000004"] { padding-inline-end: .8em; }
  .game-effect-chip[data-effect-mark="000005"] { font-style: italic; }
  .effect-keyword {
    margin-inline-end: 4px; padding: 2px 6px; border-radius: 5px;
    background: var(--wash); color: var(--accent); font-size: .88em; font-weight: 700;
    -webkit-box-decoration-break: clone; box-decoration-break: clone;
  }
  .effects .game-source { margin-top: 7px; color: var(--muted); font-size: 11px; }
  .source { display: inline-flex; align-items: center; gap: 3px; border: 0; background: none; padding: 4px 0; margin-top: 4px; color: var(--accent); font-size: 11px; text-align: left; }
  .source:hover { text-decoration: underline; }
  .original { margin-top: 5px; color: var(--muted); }
  .original summary { width: fit-content; padding: 5px 0; font-size: 12px; cursor: pointer; }
  .original[open] summary { margin-bottom: 6px; }
  .detail-products { margin-top: 16px; padding-top: 13px; border-top: 1px solid var(--border); }
  .product-heading { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 8px; margin-bottom: 7px; }
  .detail-body .product-heading h3 { margin: 0; }
  .product-heading span { color: var(--muted); font-size: 11px; }
  .detail-products ul { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; color: var(--muted); font-size: 12px; }
  .detail-products li { display: flex; align-items: center; gap: 8px; }
  .product-badge { min-width: 0; overflow-wrap: anywhere; }
  .product-rate { flex: none; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .error { margin: 0 23px 16px; color: light-dark(#89450b, #e7c38f); font-size: 13px; }
  @media (max-width: 600px) {
    .card-dialog.with-navigation { --card-step-gap: 4px; }
    .detail-header { padding: 14px 16px; }
    .card-dialog-viewport { --detail-inset: 16px; }
    .card-dialog-content {
      grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr);
      gap: 12px; padding: 12px var(--detail-inset) var(--detail-inset);
    }
    .detail-art { width: min(100%, 300px, calc(28dvh * 367 / 512)); justify-self: center; }
    .detail-body { contain: none; }
  }
  @media (max-width: 600px), (max-height: 620px) {
    .printing-list { flex-wrap: nowrap; overflow-x: auto; margin-inline: -4px; padding: 4px; }
    .printing-list li { flex: 0 0 79px; }
    .printing-picker .picker-heading { margin-bottom: 1px; }
  }
</style>
