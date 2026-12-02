import { writeFile } from 'node:fs/promises';
import { fetchDeckFeed } from '../electron/deck-feed.mjs';

const feed = await fetchDeckFeed();
await writeFile(new URL('../data/decks.json', import.meta.url), JSON.stringify(feed) + '\n');
console.log(`${feed.decks.length}개 티어 덱, ${Object.keys(feed.cards).length}종 카드, ${Object.keys(feed.structures).length}개 구조 덱`);
