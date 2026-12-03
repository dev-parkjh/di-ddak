import { parseTierSnapshot } from './tier-schema.mjs';

const HOUR = 60 * 60 * 1000;
const BACKOFF = 5 * 60 * 1000;

function lostEvidence(snapshot, previous) {
  if (Object.keys(previous.reports).some(id => !Object.hasOwn(snapshot.reports, id))) return true;
  const oldDecks = new Map(previous.decks.map(deck => [deck.id, deck]));
  return snapshot.decks.some(deck => {
    const old = oldDecks.get(deck.id);
    return old && ((old.masterCounts && !deck.masterCounts)
      || (old.guide === deck.guide && old.recipeCheck && !deck.recipeCheck));
  });
}

// One instance per named Durable Object. All clients (and all edge locations) use the same name.
export class SharedTierCache {
  constructor(storage, crawl, now = Date.now, bundled = null) {
    this.storage = storage;
    this.crawl = crawl;
    this.now = now;
    this.bundled = bundled;
    this.pending = null;
  }

  // These two publishers sometimes return access checks in place of their public tier tables.
  restoreReports(snapshot, previous) {
    const reports = { ...snapshot.reports };
    const savedReportDates = { ...snapshot.savedReportDates };
    for (const id of ['gamerch', 'stash']) {
      if (reports[id]) continue;
      for (const source of [previous, this.bundled]) {
        if (!source?.reports?.[id]) continue;
        const checkedAt = source.savedReportDates?.[id] ?? source.fetchedAt;
        if (!savedReportDates[id] || checkedAt > savedReportDates[id]) {
          reports[id] = source.reports[id];
          savedReportDates[id] = checkedAt;
        }
      }
    }
    return { ...snapshot, reports, savedReportDates };
  }

  // Bring existing deployments up to date without a crawl or a change to the one-hour clock.
  async upgrade() {
    const last = await this.storage.get('last');
    if (!last) return;
    const snapshot = JSON.parse(last.payload);
    if (snapshot.savedReportDates !== undefined) return;
    const payload = JSON.stringify(this.restoreReports(snapshot, null));
    await this.storage.put('last', { ...last, payload });
  }

  async read() {
    const last = await this.storage.get('last');
    return last ? { payload: last.payload, status: 'hit' } : { status: 'empty' };
  }

  refresh() {
    // Install the shared promise before the first async storage read can yield to another request.
    this.pending ??= this.refreshOnce().finally(() => { this.pending = null; });
    return this.pending;
  }

  async refreshOnce() {
    const state = await this.storage.get(['last', 'retryAt']);
    const last = state.get('last');
    const now = this.now();
    if (last && now < last.updatedAt + HOUR) return { payload: last.payload, status: 'hit' };
    const stale = retryAt => ({ status: 'stale', payload: last?.payload, retryAt });
    if (now < (state.get('retryAt') ?? 0)) return stale(state.get('retryAt'));

    // Persist the cooldown before network I/O so an eviction or deployment during a crawl also backs off.
    await this.storage.put('retryAt', now + BACKOFF);
    try {
      const feed = await this.crawl(AbortSignal.timeout(55000));
      const updatedAt = this.now();
      const timestamp = new Date(updatedAt).toISOString();
      const previous = last ? JSON.parse(last.payload) : null;
      const live = parseTierSnapshot(JSON.stringify({ ...feed, fetchedAt: timestamp, recipeFetchedAt: timestamp }));
      const snapshot = this.restoreReports(live, previous);
      if (!snapshot.decks.length || !Object.keys(live.reports ?? {}).length
        || (previous && lostEvidence(snapshot, previous))) {
        throw new Error('이전에 제공한 덱 구성이나 출처를 확인하지 못했습니다.');
      }
      const payload = JSON.stringify(snapshot);
      // A single atomic storage operation publishes both the data and its server timestamp.
      await this.storage.put({ last: { updatedAt, payload }, retryAt: 0 });
      return { payload, status: 'refreshed' };
    } catch (error) {
      console.warn('티어덱 수집 실패:', error instanceof Error ? error.message : '요청 오류');
      const retryAt = this.now() + BACKOFF;
      await this.storage.put('retryAt', retryAt);
      return stale(retryAt);
    }
  }
}
