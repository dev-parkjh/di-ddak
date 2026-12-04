<script lang="ts" generics="Value extends string">
  import { Check, ChevronDown } from '@lucide/svelte';
  import type { Snippet } from 'svelte';

  let {
    value = $bindable(), options, label, labelPlacement, id, icon, disabled = false,
    placeholder = '선택', class: className = ''
  }: {
    value: Value;
    options: readonly { value: Value; label: string }[];
    label: string;
    labelPlacement?: 'above' | 'inside';
    id?: string;
    icon?: Snippet;
    disabled?: boolean;
    placeholder?: string;
    class?: string;
  } = $props();

  const uid = $props.id();
  const listId = uid + '-options';
  const hasPopover = typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype;
  let trigger = $state<HTMLButtonElement>();
  let list = $state<HTMLUListElement>();
  let open = $state(false);
  let activeIndex = $state(0);
  let search = '';
  let lastKeyTime = 0;
  const inactive = $derived(disabled || !options.length);
  const selectedIndex = $derived(options.findIndex(option => option.value === value));
  const triggerId = $derived(id ?? uid);

  $effect(() => {
    if (!open || !list || !trigger) return;
    if (inactive) {
      list.hidePopover();
      return;
    }

    // A scroll outside the list can move its trigger behind a clipped ancestor.
    function dismissOnScroll(event: Event) {
      if (event.target !== list) dismiss();
    }
    function dismissOnFocus(event: FocusEvent) {
      if (event.target !== trigger && event.target !== list) dismiss();
    }
    document.addEventListener('focusin', dismissOnFocus);
    window.addEventListener('scroll', dismissOnScroll, true);
    window.addEventListener('resize', dismiss);
    window.visualViewport?.addEventListener('resize', dismiss);
    window.visualViewport?.addEventListener('scroll', dismiss);
    return () => {
      document.removeEventListener('focusin', dismissOnFocus);
      window.removeEventListener('scroll', dismissOnScroll, true);
      window.removeEventListener('resize', dismiss);
      window.visualViewport?.removeEventListener('resize', dismiss);
      window.visualViewport?.removeEventListener('scroll', dismiss);
    };
  });

  function dismiss() {
    if (list?.matches(':popover-open')) list.hidePopover();
  }

  function positionList() {
    if (!trigger || !list) return;
    const rect = trigger.getBoundingClientRect();
    const viewport = window.visualViewport;
    const gap = 5;
    const viewportInset = 8;
    const viewportLeft = viewport?.offsetLeft ?? 0;
    const viewportTop = viewport?.offsetTop ?? 0;
    const viewportWidth = viewport?.width ?? document.documentElement.clientWidth;
    const viewportBottom = viewportTop + (viewport?.height ?? document.documentElement.clientHeight);
    const width = Math.max(0, Math.min(rect.width, viewportWidth - 2 * viewportInset));
    list.style.width = width + 'px';
    list.style.removeProperty('max-height');
    list.style.left = Math.min(Math.max(rect.left, viewportLeft + viewportInset),
      viewportLeft + viewportWidth - viewportInset - width) + 'px';

    const roomBelow = viewportBottom - rect.bottom - viewportInset - gap;
    const roomAbove = rect.top - viewportTop - viewportInset - gap;
    const height = list.offsetHeight;
    const above = height > roomBelow && roomAbove > roomBelow;
    const available = above ? roomAbove : roomBelow;
    list.style.maxHeight = Math.max(0, Math.min(height, available)) + 'px';
    list.style.top = (above ? rect.top - gap - list.offsetHeight : rect.bottom + gap) + 'px';
    list.style.visibility = 'visible';
  }

  function handleToggle(event: ToggleEvent) {
    open = event.newState === 'open';
    if (open) {
      positionList();
      revealActive();
    } else {
      list?.removeAttribute('style');
    }
  }

  function revealActive() {
    if (!list) return;
    const option = list.children[activeIndex] as HTMLElement | undefined;
    if (!option) return;
    const bounds = list.getBoundingClientRect();
    const row = option.getBoundingClientRect();
    const top = bounds.top + list.clientTop;
    const bottom = top + list.clientHeight;
    if (row.top < top) list.scrollTop += row.top - top;
    else if (row.bottom > bottom) list.scrollTop += row.bottom - bottom;
  }

  function choose(index: number) {
    const option = options[index];
    if (inactive || !option) return;
    value = option.value;
    dismiss();
    trigger?.focus({ preventScroll: true });
  }

  function navigate(event: KeyboardEvent) {
    if (!list || event.isComposing || event.ctrlKey || event.metaKey) return;
    const shown = list.matches(':popover-open');
    const key = event.key;
    if (key === 'Escape' && shown) {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
      return;
    }
    if (key === 'Tab') {
      dismiss();
      return;
    }
    if ((key === 'Enter' || key === ' ') && shown) {
      event.preventDefault();
      choose(activeIndex);
      return;
    }

    const directional = ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key);
    const printable = key.length === 1 && key !== ' ' && !event.altKey;
    if (!directional && !printable) return;
    event.preventDefault();
    if (!shown) list.showPopover();

    const lastIndex = options.length - 1;
    if (key === 'Home') activeIndex = 0;
    else if (key === 'End') activeIndex = lastIndex;
    else if (key === 'ArrowDown' && shown) activeIndex = Math.min(activeIndex + 1, lastIndex);
    else if (key === 'ArrowUp' && shown) activeIndex = Math.max(activeIndex - 1, 0);
    else if (printable) {
      const character = key.toLocaleLowerCase();
      search = event.timeStamp - lastKeyTime > 650 ? character : search + character;
      lastKeyTime = event.timeStamp;
      const repeated = [...search].every(letter => letter === character);
      const prefix = repeated ? character : search;
      const start = repeated ? activeIndex + 1 : activeIndex;
      for (let offset = 0; offset < options.length; offset++) {
        const index = (start + offset) % options.length;
        if (options[index].label.toLocaleLowerCase().startsWith(prefix)) {
          activeIndex = index;
          break;
        }
      }
    }
    if (shown) revealActive();
  }
</script>

<div class="select-field {className}">
  {#if labelPlacement === 'above'}<label class="field-label" for={triggerId}>{label}</label>{/if}
  {#if hasPopover}
    <div class="option-width" aria-hidden="true">
      <div class="option">
        <span class="option-labels">
          {#each options as option (option.value)}<span>{option.label}</span>{/each}
        </span>
      </div>
    </div>
    <button class="trigger" type="button" id={triggerId} bind:this={trigger} disabled={inactive}
      role="combobox" aria-label={label} aria-controls={listId} aria-expanded={open}
      aria-activedescendant={open && options[activeIndex] ? listId + '-' + activeIndex : undefined}
      popovertarget={listId} onkeydown={navigate}
      onclick={(event) => event.currentTarget.focus({ preventScroll: true })}>
      {@render icon?.()}
      <span class="trigger-text">
        {#if labelPlacement === 'inside'}<span class="field-label">{label}</span>{/if}
        <span class="value" class:wrap={labelPlacement === 'inside'}>{options[selectedIndex]?.label ?? placeholder}</span>
      </span>
      <ChevronDown size={15} class="arrow" aria-hidden="true" />
    </button>
    <ul class="options" id={listId} role="listbox" aria-label={label} tabindex="-1" popover="auto" bind:this={list}
      onbeforetoggle={(event) => {
        if (event.newState === 'open') {
          activeIndex = Math.max(0, selectedIndex);
          search = '';
        }
      }}
      ontoggle={handleToggle} onkeydown={navigate}>
      {#each options as option, index (option.value)}
        <!-- svelte-ignore a11y_click_events_have_key_events (Keyboard input is handled on the combobox through aria-activedescendant.) -->
        <li class="option" class:active={activeIndex === index} id={listId + '-' + index}
          role="option" aria-selected={index === selectedIndex} onmousedown={(event) => event.preventDefault()}
          onclick={() => choose(index)}>
          <span>{option.label}</span>
          {#if index === selectedIndex}<Check size={15} aria-hidden="true" />{/if}
        </li>
      {/each}
    </ul>
  {:else}
    {#if labelPlacement === 'inside'}<label class="field-label" for={triggerId}>{label}</label>{/if}
    <select id={triggerId} aria-label={label} disabled={inactive} bind:value>
      {#if selectedIndex === -1}<option value={value}>{placeholder}</option>{/if}
      {#each options as option (option.value)}<option value={option.value}>{option.label}</option>{/each}
    </select>
  {/if}
</div>

<style>
  .select-field { display: grid; align-content: start; min-width: 0; max-width: 100%; }
  .field-label { display: block; color: var(--muted); font-size: 11px; font-weight: 650; }
  .select-field > .field-label { margin-block-end: 4px; }
  .trigger, select {
    width: 100%; min-width: 0; min-height: var(--select-height, 34px); padding: 6px 9px;
    border: 1px solid var(--panel-border); border-radius: 7px; background: var(--control-surface);
    color: var(--ink); font-size: var(--select-font-size, 12px); line-height: 1.4;
  }
  .trigger { display: flex; align-items: center; gap: 8px; text-align: left; }
  .trigger:hover:not(:disabled), .trigger[aria-expanded="true"] {
    border-color: var(--control-hover-border); background: light-dark(var(--paper), var(--hover-surface));
  }
  .trigger:disabled, select:disabled { color: var(--muted); background: var(--disabled-surface); }
  .trigger-text { flex: 1; min-width: 0; }
  .trigger-text .field-label { margin-bottom: 2px; }
  .value { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .value.wrap { white-space: normal; word-break: keep-all; overflow-wrap: anywhere; font-weight: 630; }
  .trigger :global(svg) { color: var(--muted); }
  .trigger[aria-expanded="true"] :global(.arrow) { transform: rotate(180deg); color: var(--accent); }

  .options, .option-width {
    padding-inline: 4px; border-inline: 1px solid var(--panel-border);
    color: var(--ink); font: inherit; font-size: var(--select-font-size, 12px); line-height: 1.4;
  }
  .options {
    position: fixed; inset: 0 auto auto 0; max-height: 15rem; margin: 0; padding-block: 4px;
    visibility: hidden; overflow: auto; overscroll-behavior: contain; list-style: none;
    border-block: 1px solid var(--panel-border); border-radius: 9px; background: var(--floating-surface);
    box-shadow: 0 5px 16px rgb(25 33 55 / 14%);
  }
  /* Let intrinsic sizing use the same font, padding, and check column as the open menu. */
  .option-width {
    block-size: 0; overflow: hidden; visibility: hidden;
    --option-label-track: max-content;
  }
  .option {
    display: grid; grid-template-columns: var(--option-label-track, minmax(0, 1fr)) 15px;
    align-items: center; gap: 8px;
    min-height: 34px; padding: 6px 8px; border-radius: 6px; cursor: pointer;
    word-break: keep-all; overflow-wrap: anywhere;
  }
  .option + .option { margin-block-start: var(--select-option-gap, 0px); }
  .option > span {
    white-space: var(--select-option-white-space, normal); overflow: hidden; text-overflow: ellipsis;
  }
  .option > .option-labels { display: grid; white-space: nowrap; }
  .option-labels, .option[aria-selected="true"] { font-weight: 650; }
  .option:hover, .option.active { background: var(--hover-surface); }
  .option[aria-selected="true"] { background: var(--wash); color: var(--accent); }
  :global(:root[data-keyboard-navigation]) .trigger:focus-visible[aria-expanded="true"] + .options .option.active {
    outline: 2px solid var(--accent); outline-offset: -2px;
  }
</style>
