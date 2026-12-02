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
    <button type="button" class:workspace-link={header} id={`collection-scope-${header ? 'header' : 'inline'}-${value}`} data-collection-scope={value}
      aria-label={`${label} (${count})`} aria-pressed={scope === value} disabled={value !== 'all' && !hasHoldings}
      onclick={() => onChange(value)}>{label} <span>({count})</span></button>
  {/each}
</div>

<style>
  .scope-tools { display: flex; gap: 5px; flex-wrap: wrap; align-items: center; }
  .scope-tools:not(.header) button {
    border: 1px solid var(--panel-border); border-radius: 6px; background: var(--control-surface); color: var(--muted);
    padding: 5px 10px; min-height: 32px; font-size: 12px; font-weight: 600; white-space: nowrap;
  }
  .scope-tools:not(.header) button[aria-pressed="true"] { border-color: var(--accent); background: var(--accent); color: var(--on-accent); }
  .scope-tools:not(.header) button:not(:disabled):hover { border-color: var(--control-hover-border); }
  .scope-tools:not(.header) button:not(:disabled, [aria-pressed="true"]):hover { background: light-dark(var(--paper), var(--hover-surface)); }
  .scope-tools button:disabled { opacity: .55; }
  .scope-tools span { font-variant-numeric: tabular-nums; font-size: 11px; }
  .scope-tools.header { gap: 4px; flex-wrap: nowrap; }

  @media (max-width: 1050px) {
    .scope-tools.header span { display: none; }
  }
</style>
