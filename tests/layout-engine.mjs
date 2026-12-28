/** Layout engine: placement, Auto Fit, overflow, idempotence. Headless with a fake measurer. Run: node tests/layout-engine.mjs */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { makeTempDir } from './tmp-utils.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ root, configLoader: 'runner', cacheDir: makeTempDir('mathslides-vite-'), server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const { layoutSlide } = await server.ssrLoadModule('/src/model/layout/engine.ts');
  const { LAYOUT_PRESETS, LAYOUT_IDS, areaNames } = await server.ssrLoadModule('/src/model/layout/presets.ts');
  const { DEFAULT_DESIGN: T } = await server.ssrLoadModule('/src/model/design.ts');
  const { newText, newSlide } = await server.ssrLoadModule('/src/model/defaults.ts');
  const { newTable, cellText } = await server.ssrLoadModule('/src/model/table.ts');

  // Fake text metrics: each character is half an em wide; an equation is one unbreakable line.
  const len = (n) => (n.text?.length ?? 0) + (n.attrs?.latex?.length ?? 0) + (n.content ?? []).reduce((s, c) => s + len(c), 0);
  const measure = {
    text: (el, w) => {
      const fs = el.style.fontSize, line = fs * el.style.lineHeight;
      let h = 0, tooWide = false;
      for (const b of el.doc.content) { const px = len(b) * fs * 0.5; if (b.type === 'mathBlock') { tooWide ||= px > w; h += line; } else h += Math.max(1, Math.ceil(px / w)) * line; }
      return { h: Math.round(h), tooWide };
    },
    table: (el) => ({ h: Math.round(el.rows.length * (el.textStyle.fontSize * el.textStyle.lineHeight + 20)), tooWide: false }),
    caption: (s, w) => Math.ceil((s.length * 8) / w) * 22,
  };
  const ctx = { measure };
  const para = (s) => ({ type: 'paragraph', content: [{ type: 'text', text: s }] });
  let n = 0;
  const text = (area, s, o = {}) => ({ ...newText(0, 0, { doc: { type: 'doc', content: s.split('\n').map(para) } }), id: 'e' + n++, slot: { area, order: n }, ...o });
  const math = (area, latex) => ({ ...text(area, ''), doc: { type: 'doc', content: [{ type: 'mathBlock', attrs: { latex } }] } });
  const image = (area, w, h, o = {}) => ({ id: 'e' + n++, type: 'image', assetId: 'a', x: 0, y: 0, w, h, slot: { area, order: n }, ...o });
  const slide = (preset, elements, layout = {}) => ({ ...newSlide(), layout: { preset, ...(preset.startsWith('title') ? { cover: 'full' } : {}), ...layout }, elements });
  const L = T.space.marginX, W = 1280 - 2 * L, bottom = 720 - T.space.marginBottom;
  const inside = (e) => e.x >= L && e.x + e.w <= L + W && e.y >= T.space.marginTop && e.y + e.h <= bottom + 1;

  // Every preset: short content in every area stays inside the margins, does not overlap, and a second pass changes nothing.
  for (const id of LAYOUT_IDS) {
    const s = slide(id, areaNames(LAYOUT_PRESETS[id].root).map((a) => text(a, a)));
    const r = layoutSlide(s, ctx), els = r.slide.elements;
    assert.deepEqual(r.issues, [], id);
    els.forEach((a, i) => { assert.ok(inside(a), `${id}: inside margins`); els.slice(i + 1).forEach((b) => assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${id}: overlap`)); });
    assert.equal(layoutSlide(r.slide, ctx).slide, r.slide, `${id}: idempotent, same object`);
  }

  // The body moves down with a two-line title, and its size never changes.
  const titled = (t) => layoutSlide(slide('content', [text('title', t), text('body', 'x')]), ctx).slide.elements;
  const [t1, b1] = titled('short'), [t2, b2] = titled('w'.repeat(100));
  assert.equal(b1.y, t1.y + t1.h + T.space.title);
  assert.equal(b2.y, t2.y + t2.h + T.space.title);
  assert.ok(b2.y > b1.y); assert.equal(b1.style.fontSize, b2.style.fontSize);

  // Title Auto Fit steps down, and grows back when the text is shortened again.
  const long = layoutSlide(slide('content', [text('title', 'w'.repeat(125))]), ctx).slide;
  assert.equal(long.elements[0].style.fontSize, T.fit.title.steps[1]);
  const shorter = { ...long, elements: [{ ...long.elements[0], doc: { type: 'doc', content: [para('short')] } }] };
  assert.equal(layoutSlide(shorter, ctx).slide.elements[0].style.fontSize, T.fit.title.steps[0]);
  // A size the user set is respected.
  const own = text('title', 'w'.repeat(125), { styleOverrides: ['fontSize'] }); own.style = { ...own.style, fontSize: 50 };
  assert.equal(layoutSlide(slide('content', [own]), ctx).slide.elements[0].style.fontSize, 50);

  // Body text is never shrunk: it overflows instead.
  const dense = layoutSlide(slide('content', [text('title', 't'), text('body', Array(30).fill('line').join('\n'))]), ctx);
  assert.equal(dense.slide.elements[1].style.fontSize, T.text.body.size);
  assert.deepEqual(dense.issues, [{ area: 'body', kind: 'too-tall' }]);

  // Equation Auto Fit: down to the smallest step, then reported as too wide.
  // Empty areas: a centred title is where it is with a subtitle; elsewhere only room that is held stays open, and it leaves no trace.
  const y = (r, id) => r.slide.elements.find((e) => e.id === id).y;
  for (const [p, a] of [['title', 'meta'], ['section', 'meta'], ['takeaway', 'body'], ['finish', 'meta']]) { const one = text('title', 't'), both = [one, text(a, 'x')]; assert.equal(y(layoutSlide(slide(p, [one]), ctx), one.id), y(layoutSlide(slide(p, both), ctx), one.id), p); }
  { const a = text('a', 'x'), open = layoutSlide(slide('two-column', [a]), ctx), held = layoutSlide(slide('two-column', [a], { held: ['a-heading'] }), ctx), full = layoutSlide(slide('two-column', [a, text('a-heading', 'x')]), ctx);
    assert.ok(y(held, a.id) > y(open, a.id)); assert.equal(y(held, a.id), y(full, a.id)); assert.equal(held.slide.elements.length, 1); assert.equal(layoutSlide(held.slide, ctx).slide, held.slide); }
  // Title slides: four texts in three sizes, one group in the middle; the title stays where it is whichever of the others are used.
  for (const p of ['title', 'title-left']) {
    const names = ['eyebrow', 'title', 'meta', 'details'], all = layoutSlide(slide(p, names.map((a) => text(a, 'x'))), ctx).slide.elements, [e, ti, m, de] = all;
    assert.ok(e.y < ti.y && ti.y < m.y && m.y < de.y, p);
    assert.deepEqual(all.map((x) => x.style.fontSize), [T.caption.size, T.text.deckTitle.size, T.text.meta.size, T.caption.size]); assert.ok(m.style.fontSize > e.style.fontSize);
    assert.ok(Math.abs((e.y - T.space.marginTop) - (bottom - de.y - de.h)) <= 1, `${p}: centred as a group`);
    assert.ok(all.every((x) => x.style.align === (p === 'title' ? 'center' : 'left')));
    for (const some of [['title'], ['title', 'details'], ['eyebrow', 'title'], ['title', 'meta']]) assert.equal(layoutSlide(slide(p, some.map((a) => text(a, 'x'))), ctx).slide.elements[some.indexOf('title')].y, ti.y, `${p}: ${some}`);
    // Saved before these areas existed: two areas, at the places of 1.4.0.
    const two = layoutSlide(slide(p, [text('title', 'x'), text('meta', 'x')], { cover: undefined }), ctx), [t0, m0] = two.slide.elements;
    assert.deepEqual(Object.keys(two.areas), ['title', 'meta']); assert.equal(m0.y - t0.y - t0.h, T.space.title);
  }
  const eq = (k) => layoutSlide(slide('equation', [text('title', 't'), math('equation', 'x'.repeat(k))]), ctx);
  assert.equal(eq(20).slide.elements[1].style.fontSize, T.fit.equation.steps[0]);
  assert.equal(eq(78).slide.elements[1].style.fontSize, T.fit.equation.steps[1]);
  assert.equal(eq(200).issues[0].kind, 'too-wide');

  // Images: ratio kept, caption height reserved, taller text leaves less room.
  const fig = (body) => layoutSlide(slide('figure', [text('title', 't'), text('body', body), image('media', 800, 600, { caption: 'caption' })]), ctx).slide.elements[2];
  const small = fig('a\nb\nc\nd'), big = fig('a');
  assert.ok(small.h < big.h); assert.ok(Math.abs(big.w / big.h - 4 / 3) < 0.01);
  assert.ok(big.y + big.h + T.caption.gap + 22 <= bottom + 1, 'caption inside the margin');
  assert.equal(big.x + big.captionFrame.dx, L); assert.equal(big.captionFrame.w, W);
  // Small pictures are not enlarged beyond the limit.
  const tiny = layoutSlide(slide('figure', [image('media', 100, 50)]), { ...ctx, assets: { a: { id: 'a', width: 100, height: 50 } } }).slide.elements[0];
  assert.equal(tiny.w, 100 * T.image.maxUpscale);

  // Ratios: widths follow them and always add up; nonsense falls back to the preset.
  const cols = (r) => layoutSlide(slide('two-column', [text('a', 'a'), text('b', 'b')], r ? { ratios: { columns: r } } : {}), ctx).slide.elements;
  const [a, b] = cols([60, 40]);
  assert.equal(a.w + b.w + T.space.column, W); assert.ok(Math.abs(a.w / b.w - 1.5) < 0.01);
  assert.deepEqual(cols([1]).map((e) => e.w), cols().map((e) => e.w));

  // Table Auto Fit: a smaller step when the slide would overflow; column widths add up.
  const table = (rows) => { const t = newTable(640, 360, { rows, cols: 3 }); return { ...t, id: 'tbl', rows: t.rows.map((r) => r.map(() => cellText('1'))), slot: { area: 'media', order: 0 } }; };
  const res = (rows) => layoutSlide(slide('result', [text('title', 't'), table(rows)]), ctx);
  assert.equal(res(4).slide.elements[1].textStyle.fontSize, T.fit.table.steps[0]);
  assert.equal(res(11).slide.elements[1].textStyle.fontSize, T.fit.table.steps[1]);
  assert.equal(res(4).slide.elements[1].cols.reduce((x, y) => x + y, 0), W);
  assert.ok(res(30).issues.length);

  // Free and frozen elements keep their identity.
  const free = { ...text('body', 'free'), slot: undefined }, held = text('body', 'held');
  const mixed = layoutSlide(slide('content', [free, held, text('title', 't')]), { ...ctx, frozen: new Set([held.id]) }).slide.elements;
  assert.equal(mixed[0], free); assert.equal(mixed[1], held);
  console.log('layout-engine: ok');
} finally { await server.close(); }
