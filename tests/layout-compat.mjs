/** Older decks (no `layout`) must pass through the layout engine untouched. Headless. Run: node tests/layout-compat.mjs */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { makeTempDir } from './tmp-utils.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ root, configLoader: 'runner', cacheDir: makeTempDir('mathslides-vite-'), server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const { applyLayout } = await server.ssrLoadModule('/src/model/layout/engine.ts');
  const { captionBox } = await server.ssrLoadModule('/src/model/caption.ts');
  const { textBoxStyle, elementClass } = await server.ssrLoadModule('/src/render/ElementView.tsx');
  const d = await server.ssrLoadModule('/src/model/defaults.ts');
  const { newTable } = await server.ssrLoadModule('/src/model/table.ts');
  const never = () => { throw new Error('an old slide must not be measured'); };
  const ctx = { measure: { text: never, table: never, caption: never } };
  const content = d.newContentSlide();
  content.elements.push(newTable(640, 360), d.newLine(0, 0, 50, 50, true));
  const deck = { version: 1, id: 'old', title: 'old', slides: [d.newTitleSlide('t').slide, d.newTocSlide(), content, d.newThanksSlide(), d.newSlide()] };
  const before = JSON.stringify(deck);
  assert.equal(applyLayout(deck, ctx), deck, 'same object');
  assert.equal(JSON.stringify(deck), before, 'not mutated');
  const blank = { ...deck, slides: [{ ...content, layout: { preset: 'blank' } }, { ...content, layout: { preset: 'from-a-newer-version' } }] };
  assert.equal(applyLayout(blank, ctx), blank, 'blank and unknown presets change nothing');
  // Rendering of elements without the new fields adds nothing.
  const el = content.elements[0], css = textBoxStyle(el);
  assert.ok(!('fontWeight' in css) && !('--para-gap' in css));
  assert.equal(elementClass(el), 'el el-text');
  assert.deepEqual(captionBox(el), {});
  console.log('layout-compat: ok');
} finally { await server.close(); }
