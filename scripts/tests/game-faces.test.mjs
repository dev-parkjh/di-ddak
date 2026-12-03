import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

let vite, faces, component, layoutEffect, localization, render;
before(async () => {
  vite = await createServer({ server: { middlewareMode: true, hmr: false }, logLevel: 'error' });
  ({ render } = await vite.ssrLoadModule('svelte/server'));
  faces = await vite.ssrLoadModule('/src/lib/game-faces.ts');
  ({ default: component } = await vite.ssrLoadModule('/src/components/GameCardFace.svelte'));
  ({ layoutEffect } = await vite.ssrLoadModule('/src/lib/game-effect-layout.ts'));
  localization = await vite.ssrLoadModule('/src/lib/game-card-localization.ts');
});
after(() => vite?.close());

test('live card face renders Korean text, source art, and the printing’s effect symbol', async () => {
  for (const [id, name, caption] of [
    ['151001', '토코몬', '진화원효과'], ['151009', '릴리몬', '진화원효과'],
    ['151010', '혼도우 카나타', 'Security Effect'], ['151020', '증식하는 절망', 'Security Effect']
  ]) {
    const face = await faces.loadPrintingFace(faces.printingFace({ id }));
    const html = render(component, { props: { face, assetUrl: faces.gameFaceAsset } }).body;
    assert.match(html, /<image\b/);
    assert.match(html, new RegExp('<text[^>]*>' + name + '</text>'));
    assert.match(html, new RegExp('<text[^>]*>' + caption + '</text>'));
    assert.match(html, /<tspan\b/);
  }
});

test('overlapping printing previews share decodes, retry failures and release their textures', async t => {
  const base = faces.printingFace({ id: '151002' });
  const foil = faces.printingFace({ id: '15100201' });
  const face = await faces.loadPrintingFace(base);
  const art = faces.gameFaceAsset(face.art);
  const calls = [];
  let failArt = true;
  const previousImage = globalThis.Image;
  globalThis.Image = class {
    async decode() {
      calls.push(this.src);
      if (failArt && this.src === art) throw new Error('decode failed');
    }
  };
  const baseView = new AbortController();
  const foilView = new AbortController();
  const nextView = new AbortController();
  const reopened = new AbortController();
  t.after(() => {
    for (const view of [baseView, foilView, nextView, reopened]) view.abort();
    if (previousImage) globalThis.Image = previousImage;
    else delete globalThis.Image;
  });

  await assert.rejects(faces.preloadPrintingFace(base, 'ko', baseView.signal), /decode failed/);
  const baseUrls = new Set(calls);
  failArt = false;
  const before = calls.length;
  await faces.preloadPrintingFace(foil, 'ko', foilView.signal);
  assert.deepEqual(calls.slice(before).filter(url => baseUrls.has(url)), [art]);
  baseView.abort();
  const retained = calls.length;
  await faces.preloadPrintingFace(foil, 'ko', nextView.signal);
  assert.equal(calls.length, retained);
  foilView.abort();
  nextView.abort();
  const released = calls.length;
  await faces.preloadPrintingFace(base, 'ko', reopened.signal);
  assert.deepEqual(new Set(calls.slice(released)), baseUrls);
});

test('every reconstructed printing resolves its sources and fits its complete rule text', async () => {
  const registry = JSON.parse(await readFile(new URL('../../data/game-card-display/printings.json', import.meta.url), 'utf8'));
  const visible = text => text.replace(/[\s\u200b]/gu, '');
  for (const [id, entries] of Object.entries(registry)) {
    for (const entry of entries) {
      const texts = localization.gameCardTexts(id, entry.id);
      assert.deepEqual(Object.keys(texts), Object.keys(localization.cardLanguages), entry.id);
      const printing = faces.printingFace(entry);
      if (entry.faceReference) assert.deepEqual(printing, faces.printingFace({ id: entry.faceReference }));
      if (!printing) continue;
      const face = await faces.loadPrintingFace(printing);
      for (const src of [face.art, ...face.symbols.map(s => s.src), face.portrait?.src].filter(Boolean)) {
        assert(faces.gameFaceAsset(src), entry.id + ' missing ' + src);
      }
      for (const [language, text] of Object.entries(texts)) {
        const label = entry.id + ' ' + language;
        const localized = faces.localizeGameFace(face, text, language);
        if (language === 'ko') assert.deepEqual(localized, face, label);
        assert.equal(localized.labels.find(label => label.key === 'rolename')?.text, text.name, label);
        for (const symbol of localized.symbols) assert(faces.gameFaceAsset(symbol.src), label + ' missing ' + symbol.src);
        for (const [kind, runs] of Object.entries(text.rules)) {
          assert.deepEqual(localized.rules.find(rule => rule.kind === kind)?.runs, runs, label + ' ' + kind);
        }
        for (const rule of localized.rules) {
          const { badges, lines, size } = layoutEffect(rule, language);
          const before = rule.runs.map(run => run.text).join('');
          const after = lines.flatMap(line => line.spans.map(span => span.text)).join('');
          assert.equal(visible(after), visible(before), label);
          const badgeRows = [...new Set(badges.map(badge => badge.y))];
          for (const [row, y] of badgeRows.entries()) {
            const nextY = badgeRows[row + 1];
            const bottom = Math.max(...badges.filter(badge => badge.y === y).map(badge => y + badge.h));
            assert(bottom <= rule.y + rule.h + .01, label);
            if (nextY !== undefined) assert(nextY - bottom >= size * .075, label + ' effect badge spacing');
          }
          for (const { spans, baseline } of lines) {
            assert(baseline <= rule.y + rule.h + .01, label);
            for (const span of spans) {
              if (span.text.trimEnd() === span.text) assert(span.x + span.width <= rule.x + rule.w + .1, label);
            }
          }
        }
      }
    }
  }
});

test('detail uses bundled game effects and the same catalog is searchable in other languages', async () => {
  const { default: detail } = await vite.ssrLoadModule('/src/CollectionCardDetail.svelte');
  const { buildCollectionSearch, emptyCollectionFilters, enrichCollection, filterCollection } =
    await vite.ssrLoadModule('/src/lib/collection-catalog.ts');
  const collection = enrichCollection([], 'none');
  const card = collection.find(card => card.id === 'BD1-010');
  const html = render(detail, { props: { card, quantity: '보유 여부 미확인', onClose() {} } }).body;
  assert.match(html, /알리시온 게임 데이터/);
  assert.match(html, /이 카드를 코스트를 지불하지 않고 등장시킨다\./);
  const effectPane = html.slice(html.indexOf('aria-label="카드 효과"'));
  assert.match(effectPane, /<span[^>]*data-effect-mark="000001"[^>]*>/);
  assert.match(effectPane, /fill="var\(--effect-chip-fill\)"/);
  assert.doesNotMatch(effectPane, /<linearGradient\b/);
  assert.match(effectPane, /<\/svg>시큐리티/);
  assert.doesNotMatch(html, /Alysion GG|디딱 번역/);
  for (const language of Object.keys(localization.gameCardDisplayTexts(card.id))) {
    assert.match(html, new RegExp(`<button[^>]*lang="${language}"[^>]*aria-pressed="${language === 'ko'}"`));
  }
  const withImport = render(detail, { props: {
    card, quantity: '보유 여부 미확인', onClose() {}, gameEffects: [{ label: '게임 파일', text: '휴대폰에서 가져온 문구' }]
  } }).body;
  assert.match(withImport, /이 카드를 코스트를 지불하지 않고 등장시킨다\./);
  assert.doesNotMatch(withImport, /휴대폰에서 가져온 문구/);

  const face = await faces.loadPrintingFace(faces.printingFace({ id: '151010' }));
  const text = localization.gameCardTexts(card.id).en;
  const english = render(component, {
    props: { face: faces.localizeGameFace(face, text, 'en'), language: 'en', assetUrl: faces.gameFaceAsset }
  }).body;
  assert.match(english, /lang="en"/);
  assert.match(english, /stop-color="#243072"/);
  assert.match(english, />Kanata Hondo<\/text>/);
  assert.match(english.replace(/<[^>]*>/gu, '').replace(/\s+/gu, ' '), /Play this card without paying the cost\./);

  const search = buildCollectionSearch(collection);
  for (const [query, id] of [
    ['Kanata Hondo', 'BD1-010'], ['本堂カナタ', 'BD1-010'], ['本堂彼方', 'BD1-010'],
    ['自分のメインフェイズ開始時', 'BD1-010'], ['我方的主要阶段开始时', 'BD1-010'],
    ['코스트를 지불하지 않고 등장시킨다', 'BD1-010']
  ]) {
    const matches = filterCollection(collection, { ...emptyCollectionFilters(), query }, 'relevance', search);
    assert(matches.some(card => card.id === id), query);
  }
  const agumon = localization.gameCardTexts('BT1-010').ko;
  assert.deepEqual(localization.gameRuleSections(agumon, 'ko').map(section => section.label), ['카드 효과']);
  assert.equal(localization.gameCardTexts('P-012').ja.name, '八神太一（デジモンアドベンチャー Vテイマー01）');
  assert.equal(localization.gameCardTexts('BT1-106').en.name, 'Symphony No. 1 <Polyphony>');
});

test('effect facets match rule badges, work with other filters, and survive sharing', async () => {
  const { buildCollectionSearch, emptyCollectionFilters, enrichCollection, filterCollection } =
    await vite.ssrLoadModule('/src/lib/collection-catalog.ts');
  const { CARD_EFFECT_GROUPS, CARD_EFFECT_OPTIONS } = await vite.ssrLoadModule('/src/lib/collection-effects.ts');
  const { emptyCollectionView, collectionViewUrl, readCollectionView } = await vite.ssrLoadModule('/src/lib/collection-url.ts');
  const ids = ['BD1-008', 'BD2-001', 'BD3-006', 'BT1-045', 'BT1-097', 'BT2-055', 'BT4-101', 'P-024'];
  const catalog = enrichCollection([], 'none');
  const cards = catalog.filter(card => ids.includes(card.id));
  const search = buildCollectionSearch(cards, { 'BT1-045': [{ label: '진화원 효과', text: '【재기동】' }] });
  const filters = emptyCollectionFilters();
  for (const [effect, expected] of [
    ['jamming', ['BD3-006']],
    ['when-attacking', ['BD1-008']],
    ['draw', ['BD2-001', 'BT1-097', 'P-024']],
    ['reboot', ['BT1-045', 'BT2-055']]
  ]) {
    assert.deepEqual(filterCollection(cards, { ...filters, effect: [effect] }, 'id', search).map(card => card.id), expected);
  }
  assert.deepEqual(filterCollection(cards, { ...filters, effect: ['draw', 'reboot'], query: '보링 스톰' }, 'id', search)
    .map(card => card.id), ['BT1-097']);
  assert.deepEqual(filterCollection(cards, { ...filters, effect: ['reboot'] }).map(card => card.id), ['BT2-055']);

  for (const [group, expected] of [
    ['키워드', ['관통', '길동무', '드로우', '디지버스트', '리커버리', '블로커', '속공', '시큐리티 어택', '재기동', '재밍', '퇴화', '흡수진화']],
    ['발동 타이밍', ['등장 시', '메인', '서로의 턴', '소멸 시', '시큐리티', '어택 시', '어택 종료 시', '진화 시', '자신의 턴',
      '자신의 턴 개시 시', '자신의 턴 종료 시', '자신의 메인 페이즈 개시 시', '상대의 턴', '상대의 턴 종료 시']],
    ['기타 효과', ['룰', '턴에 1회', '턴에 2회']]
  ]) {
    const labels = CARD_EFFECT_GROUPS.find(({ label }) => label === group).options.map(option => option.label);
    for (const label of expected) assert(labels.includes(label), label);
  }
  const catalogSearch = buildCollectionSearch(catalog);
  const availableEffects = new Set([...catalogSearch.values()].flatMap(entry => entry.effects));
  for (const { value, label } of CARD_EFFECT_OPTIONS) assert(availableEffects.has(value), label);
  assert(!availableEffects.has('덱'));
  for (const [id, value] of [
    ['BD1-005', '시큐리티어택'], ['BT2-039', '리커버리'], ['BT2-066', '퇴화'],
    ['BT1-081', '어택종료시'], ['BT4-038', '속공'], ['BT4-012', '디지버스트'], ['BT2-045', '흡수진화']
  ]) {
    const matches = filterCollection(catalog, { ...filters, effect: [value] }, 'id', catalogSearch);
    assert(matches.some(card => card.id === id), id);
  }

  const view = { ...emptyCollectionView(), filters: { ...filters, effect: ['jamming', 'draw', '디지버스트'] } };
  const url = collectionViewUrl('https://example.test/?effect=reboot', view);
  url.searchParams.append('effect', 'unknown');
  url.searchParams.append('effect', 'draw');
  assert.deepEqual(readCollectionView(url.searchParams), view);
  assert.deepEqual(readCollectionView(collectionViewUrl(url.href, emptyCollectionView()).searchParams).filters.effect, []);
});

test('Vikemon offers Japanese and Simplified Chinese while suppressing Japanese text mislabeled as Traditional Chinese', async () => {
  const { default: detail } = await vite.ssrLoadModule('/src/CollectionCardDetail.svelte');
  const { enrichCollection } = await vite.ssrLoadModule('/src/lib/collection-catalog.ts');
  const card = enrichCollection([], 'none').find(card => card.id === 'BT2-031');
  for (const printingId of ['116031', '11603101']) {
    const texts = localization.gameCardDisplayTexts(card.id, printingId);
    assert.equal(texts['zh-Hant'], undefined);
    assert.equal(texts['zh-Hans'].name, '维京兽');
    assert.equal(texts.ja.name, 'ヴァイクモン');

    const html = render(detail, {
      props: { card, quantity: '보유 여부 미확인', initialPrintingId: printingId, onClose() {} }
    }).body;
    assert.doesNotMatch(html, /<button[^>]*lang="zh-Hant"/);
    assert.match(html, /<button[^>]*lang="zh-Hans"/);
    assert.match(html, /<button[^>]*lang="ja"/);
  }
});

test('detail foil follows the selected printing and its original art and frame materials', async () => {
  const { printingLayers } = await vite.ssrLoadModule('/src/lib/game-foil.ts');
  const stack = ['art', 'underlay', 'frame'];
  assert.equal(printingLayers('151001', stack), undefined);
  assert.equal(printingLayers('unknown', stack), undefined);
  assert.deepEqual(printingLayers('151002', stack).map(l => l.finish?.material),
    [undefined, undefined, 'card_R_frame_mat']);
  const foil = printingLayers('15100201', stack);
  assert.deepEqual(foil.map(l => l.finish?.material),
    ['card_R_inside_mat', undefined, 'card_R_frame_mat']);
  assert.deepEqual(printingLayers('11511401', stack).map(l => l.finish?.material),
    ['card_SEC_inside_mat', undefined, 'card_SEC_P_frame_mat']);

  const face = await faces.loadPrintingFace(faces.printingFace({ id: '15100201' }));
  const thumbnail = render(component, {
    props: { face, assetUrl: faces.gameFaceAsset, foilPrintingId: '15100201', thumbnail: true }
  }).body;
  assert.match(thumbnail, /<image\b/);
  assert.doesNotMatch(thumbnail, /<canvas\b|<foreignObject\b/);
});

test('full-face reflection uses the selected finish in thumbnails and preserves pack-specific rates', async () => {
  const { cardPrintings } = await vite.ssrLoadModule('/shared/card-printings.mjs');
  const { productDropRate } = await vite.ssrLoadModule('/src/lib/collection-catalog.ts');
  const samples = [
    ['BD1-002', '151002', '일반판', undefined],
    ['BT4-002', '11800201', '샤인', 'gloss'], ['BT4-114', '11811401', '샤인', 'spectrum'],
    ['BT4-084', '11808402', '샤인+', 'gloss'], ['BT4-017', '184017', '패러렐', 'prism'],
    ['BT4-088', '184088', '디럭스 패러렐', 'prism'], ['BD1-002', '180102', '프리미엄 패러렐', 'prism']
  ];
  for (const [number, id, label, surface] of samples) {
    const entry = cardPrintings(number, { gameLabels: true }).find(p => p.id === id);
    assert.deepEqual([entry.label, entry.surface], [label, surface]);
    const face = await faces.loadPrintingFace(faces.printingFace(entry));
    const html = render(component, { props: { face, assetUrl: faces.gameFaceAsset, surface, thumbnail: true } }).body;
    assert.equal(html.includes('<mask '), Boolean(surface));
    assert.doesNotMatch(html, /<canvas\b|<foreignObject\b/);
  }
  const [base, shine, plus] = cardPrintings('BT4-084');
  for (const [printing, percent] of [[base, 90], [shine, 7], [plus, 3]]) {
    assert.equal(productDropRate('BT4-084', 'BD-04', printing), 1.1625 * percent / 100);
  }
});

test('finish filters follow the game order and show only matching printing tiles', async () => {
  const { default: Explorer } = await vite.ssrLoadModule('/src/CollectionExplorer.svelte');
  const { CARD_FINISHES, cardPrintings } = await vite.ssrLoadModule('/shared/card-printings.mjs');
  const { collectionQuantityLabel, enrichCollection, filterCollection } = await vite.ssrLoadModule('/src/lib/collection-catalog.ts');
  const { emptyCollectionView, collectionViewUrl, readCollectionView } = await vite.ssrLoadModule('/src/lib/collection-url.ts');
  assert.deepEqual(CARD_FINISHES, ['패러렐', '샤인', '샤인+', '디럭스 패러렐', '프리미엄 패러렐']);
  assert.deepEqual(cardPrintings('BT1-110', { gameLabels: true }).map(printing => printing.label),
    ['일반판', '패러렐', '샤인', '샤인+']);
  assert.deepEqual(cardPrintings('BT4-088', { gameLabels: true }).map(printing => printing.label),
    ['일반판', '샤인', '샤인+', '디럭스 패러렐']);
  assert.deepEqual(cardPrintings('BT2-011', { gameLabels: true }).map(printing => printing.label),
    ['일반판', '샤인']);
  assert.deepEqual(cardPrintings('BT2-070', { gameLabels: true }).map(printing => printing.label),
    ['일반판', '샤인', '샤인+']);

  const collection = enrichCollection([], 'partial').filter(card => ['BT1-029', 'BT4-001', 'BD1-002'].includes(card.id));
  const view = emptyCollectionView();
  view.filters.finish = ['샤인+'];
  assert.deepEqual(filterCollection(collection, view.filters).map(card => card.id), ['BT1-029']);
  assert.deepEqual(filterCollection(collection, { ...view.filters, finish: ['샤인+', '프리미엄 패러렐'] })
    .map(card => card.id), ['BD1-002', 'BT1-029']);
  const url = collectionViewUrl('https://example.test/?finish=샤인', view);
  url.searchParams.append('finish', 'unknown');
  assert.deepEqual(readCollectionView(url.searchParams), view);
  assert.equal(collectionQuantityLabel(0, 'partial'), '0장');

  const props = {
    collection, view, layoutWidth: 860, ready: true, scope: 'all', coverage: 'partial',
    scopeCounts: { all: 3, owned: 0, missing: 3 }, scopeDocked: false, onScopeChange() {}, onDockChange() {}
  };
  const labels = options => [...render(Explorer, { props: options }).body
    .matchAll(/<span class="printing-name[^"]*" title="([^"]+)"/g)].map(([, label]) => label);
  assert.deepEqual(labels(props), ['샤인+ 1']);
  assert.deepEqual(labels({ ...props, view: { ...view, showPrintings: true } }), ['샤인+ 1', '샤인+ 2', '샤인+ 3']);

  const searchCards = enrichCollection([], 'partial').filter(card => ['BT1-110', 'BT4-088', 'BD1-002', 'BT2-011'].includes(card.id));
  const searchProps = { ...props, collection: searchCards, scopeCounts: { all: 4, owned: 0, missing: 4 } };
  function searchOptions(query, finish = [], showPrintings = false) {
    const view = emptyCollectionView();
    Object.assign(view.filters, { query, finish });
    return { ...searchProps, view: { ...view, showPrintings } };
  }
  for (const finish of CARD_FINISHES) {
    for (const showPrintings of [false, true]) {
      const expected = labels(searchOptions('', [finish], showPrintings));
      assert(expected.length > 0, finish);
      assert.deepEqual(labels(searchOptions(finish, [], showPrintings)), expected);
    }
  }
  assert.deepEqual(labels(searchOptions('페러렐')), ['패러렐']);
  assert.deepEqual(labels(searchOptions('샤인＋ BT1-110')), ['샤인+']);
  assert.deepEqual(labels(searchOptions('BD1-002 프리미엄  패러렐')), ['프리미엄 패러렐']);
  assert.deepEqual(labels(searchOptions('디럭스패러렐')), ['디럭스 패러렐']);
  assert.deepEqual(labels(searchOptions('패러렐 샤인+', ['샤인+'])), ['샤인+', '샤인+']);
  const conflict = render(Explorer, { props: searchOptions('패러렐', ['샤인+']) }).body;
  assert.match(conflict, /조건에 맞는 카드가 없습니다/);
});

test('detail places languages and printings in the keyboard-accessible details pane', async () => {
  const { default: detail } = await vite.ssrLoadModule('/src/CollectionCardDetail.svelte');
  const { printingLayers } = await vite.ssrLoadModule('/src/lib/game-foil.ts');
  const card = { id: 'BD1-002', name: '젬몬', colors: [], traits: [], packs: [], quantity: null };
  const html = render(detail, { props: { card, quantity: '보유 여부 미확인', onClose() {} } }).body;
  const body = html.indexOf('class="detail-body');
  const languages = html.indexOf('class="card-languages');
  const picker = html.indexOf('class="printing-picker');
  assert(body >= 0 && body < languages && languages < picker && picker < html.indexOf('class="detail-badges'));
  assert.match(html, /<div class="detail-body[^"]*" role="region" aria-label="카드 상세 정보" tabindex="0"/);
  assert.match(html, /<section class="effects[^"]*" aria-label="카드 효과">/);
  assert.match(html, /프리미엄 패러렐/);
  const basePrinting = html.match(/<button[^>]*aria-label="일반판 · 보유 0장"[^>]*>([\s\S]*?)<\/button>/)?.[1];
  assert.match(basePrinting ?? '', /<span class="printing-label[^"]*"[^>]*>일반판<\/span><\/span>/);
  assert.match(basePrinting ?? '', /<span class="printing-count[^"]*"[^>]*>0<\/span>/);
  const unassigned = render(detail, { props: { card: { ...card, quantity: 1 }, quantity: '1장', onClose() {} } }).body;
  assert.match(unassigned, /aria-label="일반판 · 보유 수량 미확인"/);
  assert.match(html, /<li class="badge[^"]*"[^>]*>R<\/li>/);
  const { cardPrintings } = await vite.ssrLoadModule('/shared/card-printings.mjs');
  for (const [number, id, label] of [
    ['BT4-084', '11808402', '샤인+'], ['BT1-114', '11511401', '샤인'], ['BT1-114', '181114', '패러렐'],
    ['BT1-084', '181084', '디럭스 패러렐'], ['BD1-002', '15100201', '샤인']
  ]) assert.equal(cardPrintings(number, { gameLabels: true }).find(p => p.id === id).label, label);
  for (const id of ['180102', '180106', '180202', '180207', '180303', '180307', '180403', '180406']) {
    const [art, frame] = printingLayers(id, ['art', 'frame']);
    assert(art.movie?.includes('.webm'), id);
    assert.equal(frame.movie, undefined);
  }
  assert.equal(printingLayers('11511401', ['art'])[0].movie, undefined);
});
