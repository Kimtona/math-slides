/** Design of a whole deck: tokens from the user's choices, what follows them, what stays. Headless. Run: node tests/design-tokens.mjs */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { makeTempDir } from './tmp-utils.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ root, configLoader: 'runner', cacheDir: makeTempDir('mathslides-vite-'), server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const load = (p) => server.ssrLoadModule(p);
  const { DEFAULT_DESIGN, newDeckDesign, tokensOf } = await load('/src/model/design.ts');
  const { accentTint, contrast } = await load('/src/model/colors.ts');
  const dd = await load('/src/model/deckDesign.ts'), d = await load('/src/model/defaults.ts');
  const { layoutDeck } = await load('/src/store/layout.ts'), { reconcileStructure } = await load('/src/model/structure.ts');
  const { newPresentation } = await load('/src/model/layout/slides.ts'), { applyPreset } = await load('/src/model/layout/remap.ts');
  const { paginateReferences, referencesBox } = await load('/src/model/referencesLayout.ts');
  const T = (o) => tokensOf({ design: { base: 'academic', ...o } });

  // Decks saved with the predecessor of today's design: their look never changes.
  assert.deepEqual(T({}), DEFAULT_DESIGN); assert.deepEqual(T({ accent: '#1f4e8c' }), DEFAULT_DESIGN);
  assert.deepEqual([DEFAULT_DESIGN.text.body.size, DEFAULT_DESIGN.text.title.size, DEFAULT_DESIGN.space.marginX, DEFAULT_DESIGN.color.sectionBackground], [24, 40, 64, '#EEF3FA']);
  // New presentations: four sizes, tight lines, the same margins and colors.
  assert.deepEqual(newDeckDesign(), { base: 'standard' }); assert.deepEqual(newPresentation().design, newDeckDesign()); assert.equal(newPresentation().fontFamily, undefined);
  { const n = tokensOf({ design: newDeckDesign() }); assert.deepEqual([n.text.body.lineHeight, n.text.body.paraGap, n.text.title.lineHeight], [1.31, 0.32, 1.25]); assert.deepEqual([n.space, n.color, n.caption], [DEFAULT_DESIGN.space, DEFAULT_DESIGN.color, DEFAULT_DESIGN.caption]); assert.deepEqual([...new Set([...Object.entries(n.text).filter(([id]) => id !== 'equation').map(([, r]) => r.size), n.table.size, n.caption.size])].sort((a, b) => b - a), [64, 40, 25, 16]); assert.deepEqual([n.text.equation.size, n.fit.equation.steps, tokensOf({ design: { base: 'standard', sizes: { body: 30 } } }).text.equation.size], [32, [32, 29, 26, 24], 38.5], 'the formula of an equation slide stays larger than the text'); }
  // Sizes: order of the steps is kept; margins and spacing do not touch sizes.
  for (const scale of ['small', 'large']) { const t = T({ scale }), s = (r) => t.text[r].size; assert.ok(s('deckTitle') > s('section') && s('section') > s('title') && s('title') > s('heading') && s('heading') > s('body') && s('body') > t.table.size && t.table.size > t.caption.size); assert.equal(t.fit.title.steps[0], s('title')); assert.equal(t.fit.equation.steps[0], s('equation')); }
  assert.deepEqual([T({ scale: 'small' }).text.body.size, T({ scale: 'large' }).text.body.size], [22, 27]);
  assert.deepEqual(T({ margins: 'wide' }).text, DEFAULT_DESIGN.text); assert.equal(T({ spacing: 'loose' }).text.title.lineHeight, DEFAULT_DESIGN.text.title.lineHeight); assert.ok(T({ spacing: 'loose' }).text.body.lineHeight > 1.45);
  assert.deepEqual(T({ scale: 'from-a-newer-version', margins: 'x' }), DEFAULT_DESIGN, 'unknown values change nothing');
  assert.equal(T({ sizes: { body: 30 }, scale: 'large' }).text.body.size, 34, 'sizes from config.txt are scaled too');
  // Accent: readable as text on white and on its own tint, whatever is picked.
  for (const hex of ['#1F4E8C', '#3B3F8F', '#0F6B6B', '#2B6B3F', '#8C2F45', '#A84B14', '#6B3FA0', '#3A424C', '#FACC15', '#A3E635', '#FFFFFF', '#000000', '#06B6D4']) { const t = T({ accent: hex }); assert.ok(contrast(t.text.heading.color, t.color.sectionBackground) >= 4.5, hex); assert.ok(contrast(t.color.sectionBackground, '#FFFFFF') < 1.25, hex + ' light background'); assert.equal(t.text.section.color, t.text.heading.color); assert.equal(t.text.body.color, DEFAULT_DESIGN.text.body.color); }
  assert.ok(contrast(accentTint('#1F4E8C'), '#EEF3FA') < 1.02);

  // A deck in the design: Part n and References follow it, # lines too.
  const p = (text, attrs) => ({ type: 'paragraph', ...(attrs ? { attrs } : {}), content: [{ type: 'text', text }] });
  const toc = d.newTocSlide(); toc.elements.find((e) => e.role === 'toc').doc = { type: 'doc', content: [{ type: 'orderedList', attrs: { start: 1 }, content: ['one', 'two'].map((s) => ({ type: 'listItem', attrs: { sectionId: s }, content: [p(s)] })) }] };
  const cite = (n) => ({ id: `arxiv:${n}`, status: 'ok', url: 'https://arxiv.org/abs/1', title: 'A title of ordinary length for a paper ' + n, authors: ['Ada Author' + n], year: 2024, shortCitation: 'x' });
  const box = (doc, extra = {}) => ({ ...d.newText(0, 0, { doc: { type: 'doc', content: doc } }), ...extra });
  const h = (level, fontSize = 30) => ({ fontSize, heading: { level } });
  const body = { ...d.newSlide(), layout: { preset: 'content' }, citations: Array.from({ length: 40 }, (_, i) => `arxiv:${i}`), elements: [
    box([p('H2', h(2)), p('H3', h(3)), p('mine', { fontSize: 33, heading: { level: 3, own: true } }), p('sized', { fontSize: 31 })], { id: 'b', slot: { area: 'body', order: 0 } }),
    box([p('H3', h(3))], { id: 'red', slot: { area: 'body', order: 1 }, styleOverrides: ['color'], style: { ...d.newText(0, 0).style, color: '#FF0000' } }), box([p('H3', h(3))], { id: 'free' })] };
  const make = (design) => { const base = newPresentation(), next = { ...base, ...(design ? { design } : {}), slides: [...base.slides, applyPreset(toc, 'toc'), body], citations: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`arxiv:${i}`, cite(i)])) }; if (!design) delete next.design; return next; };
  const settle = (prev, next) => layoutDeck(prev, reconcileStructure(prev, next), {});
  let deck = settle(null, make({ base: 'academic' }));
  const part = () => deck.slides.find((s) => s.id === 'sub-one'), refs = () => deck.slides.filter((s) => s.kind === 'references');
  assert.deepEqual([part().layout.preset, part().background, part().elements.map((e) => e.slot.area)], ['section', '#EEF3FA', ['title', 'meta']]);
  assert.ok(refs().length > 1 && refs().every((s) => s.layout.preset === 'content'));
  const lines = (id) => deck.slides.flatMap((s) => s.elements).find((e) => e.id === id).doc.content.map((x) => x.attrs);
  assert.deepEqual(lines('b'), [{ fontSize: 40, heading: { level: 2, weight: 700 } }, { fontSize: 28, heading: { level: 3, weight: 700, color: '#1F4E8C' } }, { fontSize: 33, heading: { level: 3, weight: 700, color: '#1F4E8C', own: true } }, { fontSize: 31 }]);
  assert.equal(lines('red')[0].heading.color, undefined, 'a box the user colored keeps one color'); assert.equal(lines('free')[0].fontSize, 28);
  assert.equal(settle(deck, deck), deck, 'nothing to do: same object');

  // Another design, as one value (what a saved theme will use), and back.
  const theme = { design: { base: 'academic', scale: 'large', margins: 'wide', accent: '#8C2F45' }, fontFamily: 'Pretendard' };
  const mine = { ...deck, slides: deck.slides.map((s) => (s === part() ? { ...s, background: '#FFEEAA' } : s)) }, first = deck, pages = refs().length;
  deck = settle(first, dd.withTheme(first, theme));
  assert.deepEqual(dd.themeOf(deck), theme); assert.equal(part().background, accentTint('#8C2F45')); assert.equal(lines('b')[1].heading.color, '#8C2F45'); assert.deepEqual([lines('b')[1].fontSize, lines('b')[2].fontSize, lines('b')[3].fontSize], [32, 33, 31], 'sizes set by hand stay');
  assert.ok(refs().length > pages, 'larger text: more reference pages');
  assert.equal(settle(mine, dd.withTheme(mine, theme)).slides.find((s) => s.id === 'sub-one').background, '#FFEEAA', 'a background the user picked stays');
  const back = settle(deck, dd.withTheme(deck, dd.themeOf(first))); assert.deepEqual(back.slides, first.slides, 'back to exactly the same slides'); assert.deepEqual(dd.themeOf(back), dd.themeOf(first));

  // Paging: fits its box for every design, the old rule for old decks.
  const items = Array.from({ length: 30 }, (_, i) => ({ text: 'word '.repeat(10 + (i * 7) % 30) }));
  for (const o of [{}, { scale: 'large' }, { margins: 'wide', spacing: 'loose' }]) assert.ok(paginateReferences(items, referencesBox(T(o))).every((g) => g.length));

  // Decks without the design: nothing changes by itself, whatever they contain.
  const old = make(null); const o1 = reconcileStructure(null, { ...old, slides: old.slides.map((s) => { const { layout: _l, ...r } = s; return { ...r, elements: s.elements.map(({ slot: _s, ...e }) => e) }; }) });
  assert.equal(layoutDeck(null, o1, {}, { all: true }), o1, 'same object'); assert.ok(o1.slides.filter((s) => s.kind === 'subtitle' || s.kind === 'references').every((s) => !s.layout));
  // Adopting it: contents and Part/References join, free slides stay as they are, colors set by hand survive.
  const tinted = { ...o1, slides: o1.slides.map((s) => (s.id === 'sub-one' ? { ...s, elements: s.elements.map((e, i) => (i ? e : { ...e, style: { ...e.style, color: '#00AA00', fontSize: 66 } })) } : s)) };
  const now = settle(tinted, dd.adoptDesign(tinted)), at = (f) => now.slides.find(f);
  assert.equal(at((s) => s.kind === 'toc').layout.preset, 'toc'); assert.equal(at((s) => s.id === 'sub-one').layout.preset, 'section'); assert.deepEqual(at((s) => s.id === 'sub-one').elements[0].styleOverrides, ['color', 'fontSize']); assert.equal(at((s) => s.id === 'sub-one').elements[0].style.color, '#00AA00');
  const free = (dk) => dk.slides.find((s) => s.elements.some((e) => e.id === 'free')), geo = (s) => s.elements.map(({ x, y, w, h: hh, style }) => ({ x, y, w, hh, style })); assert.deepEqual(geo(free(now)), geo(free(tinted)));
  console.log('design-tokens: ok');
} finally { await server.close(); }
