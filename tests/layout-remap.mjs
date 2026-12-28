/** Changing layouts never loses content; deck designs. Headless. Run: node tests/layout-remap.mjs */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { makeTempDir } from './tmp-utils.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ root, configLoader: 'runner', cacheDir: makeTempDir('mathslides-vite-'), server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
try {
  const { applyPreset, slotFor } = await server.ssrLoadModule('/src/model/layout/remap.ts');
  const { LAYOUT_IDS, areaNames, LAYOUT_PRESETS } = await server.ssrLoadModule('/src/model/layout/presets.ts');
  const { tokensOf, DEFAULT_DESIGN } = await server.ssrLoadModule('/src/model/design.ts');
  const { newLayoutSlide, newPresentation, newLayoutTocSlide } = await server.ssrLoadModule('/src/model/layout/slides.ts');
  const d = await server.ssrLoadModule('/src/model/defaults.ts');
  const { newTable } = await server.ssrLoadModule('/src/model/table.ts');
  const { useStore } = await server.ssrLoadModule('/src/store/store.ts');
  const { isPristine } = await server.ssrLoadModule('/src/store/persistence.ts');

  const text = (id, s, x, y, style = {}) => ({ ...d.newText(x, y, { w: 400, doc: d.textDoc(s), style }), id });
  const img = { id: 'img', type: 'image', assetId: 'a', x: 700, y: 200, w: 300, h: 200 };
  const old = { ...d.newSlide(), elements: [
    text('late', 'second text', 60, 400), text('title', 'Title', 60, 40, { fontSize: 50 }), text('early', 'first text', 60, 150, { color: '#DC2626' }),
    img, text('label', 'on the picture', 720, 220), { ...newTable(300, 600), id: 'tbl', x: 60, y: 550 }, { ...d.newLine(700, 200, 800, 300, true), id: 'arrow' }, d.newShape('rect', 1000, 500),
  ] };
  const ids = (s) => s.elements.map((e) => e.id).sort();

  // From a free slide into every layout, and from every layout into every other: the same elements, in the same z-order.
  for (const a of LAYOUT_IDS) {
    const s1 = applyPreset(old, a);
    assert.deepEqual(s1.elements.map((e) => e.id), old.elements.map((e) => e.id), `free → ${a}`);
    for (const e of s1.elements) if (e.slot) assert.ok(areaNames(LAYOUT_PRESETS[a].root).includes(e.slot.area), `${a}: known area`);
    for (const b of LAYOUT_IDS) {
      const s2 = applyPreset(s1, b);
      assert.deepEqual(ids(s2), ids(old), `${a} → ${b}`);
      const seen = s2.elements.filter((e) => e.slot).map((e) => e.slot.area + e.slot.order);
      assert.equal(new Set(seen).size, seen.length, `${a} → ${b}: no two elements share a place`);
    }
  }
  const slots = (s) => Object.fromEntries(s.elements.filter((e) => e.slot).map((e) => [e.id, e.slot.area]));
  assert.deepEqual(slots(applyPreset(old, 'image-right')), { title: 'title', early: 'body', late: 'body', img: 'media', tbl: 'media' }, 'title = topmost text; labels, arrows and shapes stay free');
  assert.deepEqual(applyPreset(old, 'content').elements.find((e) => e.id === 'early').styleOverrides, ['color'], 'a chosen color survives');
  assert.deepEqual(slots(applyPreset(old, 'blank')), {});

  // Columns keep their reading order when they are merged, and stay put when a column is added.
  const two = { ...newLayoutSlide('two-column'), elements: [['ah', 'a-heading'], ['bh', 'b-heading'], ['a', 'a'], ['b', 'b']].map(([id, area]) => ({ ...text(id, id, 0, 0), slot: { area, order: 0 } })) };
  assert.deepEqual(applyPreset(two, 'content').elements.map((e) => [e.id, e.slot.order]).sort((x, y) => x[1] - y[1]).map((x) => x[0]), ['ah', 'a', 'bh', 'b']);
  assert.deepEqual(slots(applyPreset(two, 'three-column')), slots(two));

  // Untouched template texts are dropped, everything else is kept.
  assert.equal(applyPreset(d.newContentSlide(), 'two-column').elements.length, 0);
  // Backgrounds: the preset's own tint comes and goes, a chosen color stays.
  const tint = DEFAULT_DESIGN.color.sectionBackground;
  assert.equal(applyPreset(old, 'section').background, tint);
  assert.equal(applyPreset(applyPreset(old, 'section'), 'content').background.toLowerCase(), '#ffffff');
  assert.equal(applyPreset({ ...old, background: '#112233' }, 'section').background, '#112233');
  // An untouched template title is no title: the text below it must not take its place.
  const half = d.newContentSlide(); half.elements[1].doc = d.textDoc('real content');
  assert.deepEqual(applyPreset(half, 'two-column').elements.map((e) => [e.id, e.slot.area]), [[half.elements[1].id, 'a']]);
  // The table of contents keeps driving its slides.
  const toc = newLayoutTocSlide();
  assert.equal(toc.kind, 'toc'); assert.equal(toc.elements.find((e) => e.role === 'toc').slot.area, 'body');
  assert.equal(applyPreset(toc, 'two-column').kind, 'toc');
  assert.equal(slotFor(applyPreset(d.newSlide(), 'image-right'), img).area, 'media');

  // Designs: new decks use the standard sizes, older ones keep theirs; stored on the first layout slide.
  const st = () => useStore.getState();
  assert.equal(st().deck.design.base, 'academic');
  assert.equal(tokensOf(st().deck).text.body.size, 24);
  const legacy = d.initialDeck();
  st().loadDeck(legacy, {});
  assert.equal(st().deck, legacy, 'opening an older deck changes nothing');
  assert.ok(isPristine(legacy) && isPristine(newPresentation()));
  st().addSlide();
  assert.equal(st().deck.slides[1].layout.preset, 'content');
  assert.equal(st().deck.slides[0], legacy.slides[0], 'its slides are untouched');
  assert.deepEqual([tokensOf(st().deck).text.title.size, tokensOf(st().deck).text.body.size], [50, 30]);
  st().undo();
  assert.equal(st().deck, legacy);
  // Generated slides refuse a layout.
  assert.equal(isPristine({ ...newPresentation(), title: 'x' }), false);
  console.log('layout-remap: ok');
} finally { await server.close(); }
