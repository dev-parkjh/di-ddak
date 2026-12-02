import { createHash } from 'node:crypto';
import { validateAdvice } from './codex.mjs';
import { adviceCandidates } from './deck-plan.mjs';
import { readJson, writeJson } from './storage.mjs';

export function deckAdviceInput(path, color, inventory, decks) {
  if (!inventory.length || !decks.length) return null;
  const candidates = adviceCandidates(decks);
  const holdings = inventory.map(({ id, quantity }) => [id, quantity]);
  const key = createHash('sha256').update(JSON.stringify([1, color, holdings, candidates])).digest('hex');
  return { key, candidates, scope: color || 'all', path };
}

async function readAdviceScopes(path) {
  const entries = await readJson(path, null).catch((error) => {
    if (error instanceof SyntaxError) return null;
    throw error;
  });
  return entries && typeof entries === 'object' && !Array.isArray(entries) ? entries : {};
}

export async function readDeckAdvice(input) {
  const stored = (await readAdviceScopes(input.path))[input.scope];
  if (stored?.key !== input.key) return [];
  try {
    return validateAdvice({ recommendations: stored.recommendations }, new Set(input.candidates.map(({ id }) => id)));
  } catch {
    return [];
  }
}

export async function saveDeckAdvice(input, recommendations) {
  const entries = await readAdviceScopes(input.path);
  entries[input.scope] = { key: input.key, recommendations };
  await writeJson(input.path, entries);
}
