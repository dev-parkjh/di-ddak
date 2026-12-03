import { canonicalCardId } from '../../shared/card-data.mjs';
import { CARD_FINISHES } from '../../shared/card-printings.mjs';
import { COLOR_LABELS, emptyCollectionFilters, type CollectionFacetField, type CollectionFilters, type CollectionSort, type Scope } from './collection-catalog';
import { isCollectionEffect } from './collection-effects';
import type { Color } from '../model';

export type CollectionView = {
  scope: Scope;
  filters: CollectionFilters;
  sort: CollectionSort;
  showPrintings: boolean;
  cardId: string;
  printingId: string;
};

const facets = ['type', 'rarity', 'pack', 'level', 'quantity'] as const satisfies readonly CollectionFacetField[];
const sorts: readonly CollectionSort[] = ['relevance', 'id', 'name', 'quantity-desc', 'quantity-asc', 'level'];

export function emptyCollectionView(): CollectionView {
  return {
    scope: 'all', filters: emptyCollectionFilters(), sort: 'relevance',
    showPrintings: false, cardId: '', printingId: ''
  };
}

export function readCollectionView(params: URLSearchParams): CollectionView {
  const view = emptyCollectionView();
  const scope = params.get('scope');
  if (scope === 'owned' || scope === 'missing') view.scope = scope;
  const sort = params.get('sort');
  view.sort = sorts.find(value => value === sort) ?? view.sort;
  view.filters.query = params.get('q') ?? '';
  view.filters.colors = uniqueValues(params, 'color').filter((color): color is Color => Object.hasOwn(COLOR_LABELS, color));
  for (const field of facets) view.filters[field] = uniqueValues(params, field);
  view.filters.effect = uniqueValues(params, 'effect').filter(isCollectionEffect);
  view.filters.finish = uniqueValues(params, 'finish').filter(finish => CARD_FINISHES.includes(finish));
  view.showPrintings = params.get('printings') === '1';
  view.cardId = canonicalCardId(params.get('card')?.trim().toUpperCase() ?? '');
  view.printingId = view.cardId ? params.get('printing') ?? '' : '';
  return view;
}

function uniqueValues(params: URLSearchParams, name: string) {
  return [...new Set(params.getAll(name).filter(Boolean))];
}

export function collectionViewUrl(href: string, view: CollectionView): URL {
  const url = new URL(href);
  const params = new URLSearchParams(url.search);
  const before = params.toString();
  params.delete('related');
  const { query, colors, ...facets } = view.filters;
  const values = {
    q: query,
    color: colors,
    ...facets,
    scope: view.scope === 'all' ? '' : view.scope,
    sort: view.sort === 'relevance' ? '' : view.sort,
    printings: view.showPrintings ? '1' : '',
    card: view.cardId,
    printing: view.cardId ? view.printingId : ''
  };
  for (const [name, value] of Object.entries(values)) {
    params.delete(name);
    for (const entry of typeof value === 'string' ? [value] : value) {
      if (entry) params.append(name, entry);
    }
  }
  const search = params.toString();
  if (search !== before) url.search = search;
  return url;
}
