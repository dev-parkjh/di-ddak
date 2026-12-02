import details from '../data/card-details.json' with { type: 'json' };

const sources = new Set();
for (const card of Object.values(details.cards)) {
  for (const url of [card.effects?.sourceUrl, card.image?.sourceUrl]) {
    if (typeof url === 'string' && url.startsWith('https://')) sources.add(url);
  }
}

export const isCardSource = url => sources.has(url);
