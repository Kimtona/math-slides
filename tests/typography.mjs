/** One set of sizes for everything that is created, and none of it for what exists already. Headless. Run: node tests/typography.mjs */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { makeTempDir } from './tmp-utils.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ root, configLoader: 'runner', cacheDir: makeTempDir('mathslides-vite-'), server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const load = (p) => server.ssrLoadModule(p);
  const { useStore } = await load('/src/store/store.ts'), c = await load('/src/model/config.ts'), d = await load('/src/model/defaults.ts');
  const { tokensOf, slideTokens } = await load('/src/model/design.ts'), { headingStyle } = await load('/src/model/deckDesign.ts'), { newTable } = await load('/src/model/table.ts');
  const { newPresentation, newLayoutSlide } = await load('/src/model/layout/slides.ts'), { LAYOUT_IDS } = await load('/src/model/layout/presets.ts');
  const { captionBox } = await load('/src/model/caption.ts');
  const st = () => useStore.getState(), set = (o) => c.setConfig({ ...c.DEFAULT_CONFIG, ...o });
  const last = () => st().deck.slides.at(-1), t = () => tokensOf(st().deck);
  const caption = () => { const el = { caption: undefined }; d.addCaptionTo(el); return d.captionSizeOf(el); };
  /** What a size-giving path creates in the open presentation: # ## ### body, free text, table, shape text, caption. */
  const made = () => [...[1, 2, 3, 4].map((l) => headingStyle(l, null).fontSize), d.newText(0, 0).style.fontSize, newTable(300, 300).textStyle.fontSize, d.shapeTextStyle(d.newShape('rect', 0, 0)).fontSize, caption()];
  const roles = (x) => [x.text.deckTitle.size, x.text.section.size, x.text.title.size, x.text.statement.size, x.text.heading.size, x.text.body.size, x.text.note.size, x.text.toc.size, x.text.meta.size, x.table.size, x.caption.size];

  st().loadDeck(newPresentation(), {});
  assert.deepEqual(made(), [64, 40, 25, 25, 25, 25, 25, 16]);
  assert.deepEqual(roles(t()), [64, 64, 40, 40, 25, 25, 25, 25, 25, 25, 16], 'layouts use the same sizes');
  for (const l of [1, 2, 3]) assert.equal(headingStyle(l, t()).fontSize, headingStyle(l, null).fontSize);
  assert.equal(headingStyle(3, t()).heading.weight, 700, '### is told from body text by its weight'); assert.equal(headingStyle(3, null).heading.weight, 700);
  assert.deepEqual(t().fit.section, t().fit.deckTitle);

  // Settings change: new things in the open presentation, not what is there; every layout follows.
  st().addSlide(); const before = JSON.stringify(st().deck), first = st().deck.slides;
  set({ heading1: 72, heading2: 44, heading3: 28, bodySize: 28, captionSize: 18 });
  assert.equal(JSON.stringify(st().deck), before); assert.deepEqual(roles(t())[0], 64);
  assert.deepEqual(made(), [72, 44, 28, 28, 28, 28, 28, 18]);
  for (const id of LAYOUT_IDS) { const s = newLayoutSlide(id); if (id !== 'blank') assert.deepEqual(roles(slideTokens(t(), s)), [72, 72, 44, 44, 28, 28, 28, 28, 28, 28, 18], id); }
  st().addSlide(); assert.deepEqual(last().layout.sizes, { deckTitle: 72, title: 44, heading: 28, body: 28, caption: 18 });
  assert.equal(st().deck.slides[0], first[0]); assert.equal(st().deck.slides[1], first[1]);
  // A presentation made now has them itself; its slides need nothing extra.
  st().loadDeck(newPresentation(), {}); assert.deepEqual(roles(t())[0], 72); st().addSlide(); assert.equal(last().layout.sizes, undefined);
  // ... and keeps them after a reset.
  c.resetConfig(); assert.equal(roles(t())[0], 72); st().addSlide(); assert.equal(last().layout.sizes, undefined);

  // Older presentations go on with their own sizes, whatever was created before.
  st().loadDeck(d.initialDeck(), {}); assert.deepEqual(made(), [80, 50, 30, 25, 25, 25, 25, 14]);
  st().addSlide(); assert.deepEqual(roles(t()), [80, 80, 50, 50, 30, 30, 30, 30, 30, 25, 16]); assert.equal(last().layout.sizes, undefined);
  st().loadDeck({ ...newPresentation(), design: { base: 'academic' } }, {}); assert.deepEqual(roles(t()), [64, 56, 40, 44, 28, 24, 24, 28, 24, 22, 16]);
  // Captions and shapes stored without a size were made with these, forever.
  assert.equal(d.captionSizeOf({}), 14); assert.equal(d.shapeTextStyle({}).fontSize, 25); assert.equal(captionBox({ type: 'image', captionFrame: { dx: 0, w: 10 } }).fontSize, 16);
  set({ heading1: 70 }); st().loadDeck(d.initialDeck(), {}); assert.deepEqual(made().slice(0, 3), [70, 50, 30], 'a size set by the user also applies there'); 
  console.log('typography: ok');
} finally { await server.close(); }
