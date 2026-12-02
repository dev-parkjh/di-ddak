<script lang="ts">
  import type { Scope } from './lib/collection-catalog';

  let { scope, counts, hasHoldings, onChange, header = false }: {
    scope: Scope; counts: Record<Scope, number>; hasHoldings: boolean;
    onChange: (scope: Scope) => void; header?: boolean;
  } = $props();

  const choices: { value: Scope; label: string }[] = [
    { value: 'all', label: '전체' }, { value: 'owned', label: '보유' }, { value: 'missing', label: '미보유' }
  ];
  const number = new Intl.NumberFormat('ko-KR');
</script>

<div class="scope-tools" class:header role="group" aria-label="보유 상태별 카드">
  {#each choices as { value, label } (value)}
    {@const count = number.format(counts[value])}
    <button type="button" id={`collection-scope-${header ? 'header' : 'inline'}-${value}`} data-collection-scope={value}
      aria-label={`${label} (${count})`} aria-pressed={scope === value} disabled={value !== 'all' && !hasHoldings}
      onclick={() => onChange(value)}>{label} <span>({count})</span></button>
  {/each}
</div>

<style>
  .scope-tools { display: flex; gap: 5px; flex-wrap: wrap; align-items: center; }
  .scope-tools button {
    border: 1px solid var(--border); border-radius: 6px; background: var(--paper); color: var(--muted);
    padding: 5px 10px; min-height: 32px; font-size: 12px; font-weight: 600; white-space: nowrap;
  }
  .scope-tools button[aria-pressed="true"] { border-color: var(--accent); background: var(--accent); color: white; }
  .scope-tools button:not(:disabled):hover { border-color: var(--accent); }
  .scope-tools button:disabled { opacity: .55; }
  .scope-tools span { font-variant-numeric: tabular-nums; font-size: 11px; }
  .scope-tools.header { gap: 4px; flex-wrap: nowrap; }
  .scope-tools.header button { border-color: transparent; background: transparent; color: #c0c9dd; padding-inline: 7px; }
  .scope-tools.header button[aria-pressed="true"], .scope-tools.header button:hover:not(:disabled) { background: #2d3854; color: #fff; }
  .scope-tools.header button:focus-visible { outline-color: var(--signal); }

  @media (max-width: 1050px) {
    .scope-tools.header span { display: none; }
  }
</style>
