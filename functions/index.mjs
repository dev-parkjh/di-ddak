import { DurableObject } from 'cloudflare:workers';
import { reports, fetchedAt } from '../data/decks.json';
import { SharedTierCache } from './shared-cache.mjs';
import { fetchTierSnapshot } from './tier-feed.mjs';

const path = '/api/tier-decks';
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': 'X-Tier-Cache, Retry-After',
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8'
};

export class TierCacheObject extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.cache = new SharedTierCache(ctx.storage, fetchTierSnapshot, Date.now, { reports, fetchedAt });
    ctx.blockConcurrencyWhile(() => this.cache.upgrade());
  }

  async fetch(request) {
    const result = await (request.method === 'POST' ? this.cache.refresh() : this.cache.read());
    const responseHeaders = new Headers(headers);
    responseHeaders.set('X-Tier-Cache', result.status);
    if (result.retryAt) responseHeaders.set('Retry-After', String(Math.max(1, Math.ceil((result.retryAt - Date.now()) / 1000))));
    if (result.status === 'empty') return new Response(null, { status: 204, headers: responseHeaders });
    return new Response(result.payload ?? JSON.stringify({ error: '첫 공용 자료를 수집하지 못했습니다.' }), {
      status: result.payload ? 200 : 503, headers: responseHeaders
    });
  }
}

export default {
  fetch(request, env) {
    if (new URL(request.url).pathname !== path) return new Response(null, { status: 404, headers });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204,
      headers: { ...headers, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' } });
    if (!['GET', 'POST'].includes(request.method)) return new Response(null, { status: 405,
      headers: { ...headers, Allow: 'GET, POST, OPTIONS' } });
    return env.TIER_CACHE.getByName('global-tier-decks').fetch(request);
  }
};
