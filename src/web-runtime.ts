import { masterUrlFor, parseTierSnapshot } from '../functions/tier-schema.mjs';
import { metaSources } from '../functions/tier-consensus.mjs';
import snapshot from '../data/decks.json';
import { makePlans } from '../electron/deck-plan.mjs';
import { CARDS, CRAFT, META, RELEASE, products } from '../shared/card-data.mjs';
import { csv } from '../shared/collection.mjs';
import { isCardSource } from '../shared/card-sources.mjs';
import { withMasterDecks } from '../shared/master-decks.mjs';
import { importWebScan, isAccountCollection, readDeviceCollection, readWebScan, resetWebScan, reviewWebItem, setWebCardQuantity } from './web-collection';
import type { DeckPlan, Scanner } from './model';

const catalogInfo = {
  count: snapshot.official.cards.length,
  officialCount: snapshot.official.cards.length,
  updatedAt: snapshot.official.updatedAt
};
const sources = { cards: CARDS, crafting: CRAFT, meta: META, official: RELEASE };
let deckFeed = withMasterDecks(snapshot);
let publicTierAt: string | undefined;

async function usePublicTier(payload: string) {
  const tier = parseTierSnapshot(payload);
  if (publicTierAt && tier.fetchedAt <= publicTierAt) return false;
  deckFeed = withMasterDecks({ ...snapshot, ...tier });
  publicTierAt = tier.fetchedAt;
  return true;
}

const allowedSources = new Set([
  ...metaSources.map(s => s.url), ...Object.values(sources),
  ...Object.values(products).map(product => product.url), ...Object.values(snapshot.structures).map(deck => deck.url)
]);

async function requiresLocal(): Promise<never> {
  throw new Error('이 기능은 PC에서 실행한 디딱에서 사용할 수 있습니다.');
}

export function createWebScanner(): Scanner {
  return {
    platform: 'web',
    initial: async () => ({ catalog: catalogInfo, result: await readWebScan() }),
    resetScan: resetWebScan,
    importCollection: importWebScan,
    decks: async color => {
      const scan = await readWebScan();
      return {
        scanId: scan?.id ?? null,
        incomplete: Boolean(scan && (!scan.captureComplete || scan.items.some(item => !item.excluded && (item.reason || !item.analyzed)))),
        savedReportDates: deckFeed.savedReportDates, standings: deckFeed.standings, checkedSources: Object.keys(deckFeed.reports ?? {}), recipeFetchedAt: deckFeed.recipeFetchedAt,
        publicTierAt, publishedAt: deckFeed.publishedAt, fetchedAt: deckFeed.fetchedAt,
        decks: makePlans(deckFeed, snapshot.official.cards, scan?.cards ?? [], color) as DeckPlan[], sources
      };
    },
    openDeckSource: async url => {
      if (!allowedSources.has(url) && !isCardSource(url) && !deckFeed.decks.some(d => d.url === url || d.guide === url || d.masterUrl === url || (d.masterCounts && masterUrlFor(d.id) === url))) throw new Error('열 수 없는 자료입니다.');
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    export: async (format, fallbackToDevice) => {
      const allowDeviceFallback = fallbackToDevice && isAccountCollection();
      const scan = await readWebScan() ?? (allowDeviceFallback ? (await readDeviceCollection()).scan : null);
      if (!scan) {
        if (fallbackToDevice) throw new Error('내보낼 카드풀이 없습니다.');
        return false;
      }
      const isCsv = format === 'csv';
      const file = new Blob([isCsv ? csv(scan.cards) : JSON.stringify(scan, null, 2)], {
        type: isCsv ? 'text/csv;charset=utf-8' : 'application/json'
      });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = 'alysion-' + new Date(scan.createdAt).toISOString().slice(0, 10) + '.' + format;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      return true;
    },
    review: reviewWebItem,
    setCardQuantity: setWebCardQuantity,
    codexStatus: async () => ({ status: 'disconnected', message: 'PC에서 실행한 디딱에서 Codex를 연결할 수 있습니다.' }),
    codexLogin: requiresLocal, codexCancelLogin: requiresLocal, codexLogout: requiresLocal, codexAdvice: requiresLocal, codexStop: requiresLocal,
    onCodexChange: () => () => {}, onProgress: () => () => {},
    devices: async () => [], launch: requiresLocal, scan: requiresLocal, cancel: requiresLocal,
    evidence: async () => null, retry: requiresLocal, confirmSavedList: requiresLocal,
    importCatalog: requiresLocal, importImages: requiresLocal, refreshCatalog: requiresLocal, usePublicTier,
    openCaptures: requiresLocal, openStitched: requiresLocal
  };
}
