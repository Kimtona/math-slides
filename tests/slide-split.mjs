/** Splitting an overflowing slide, compact view, Auto Fit of shape text, marks on cropped-away parts and of deleted targets. Headless. Run: node tests/slide-split.mjs */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { makeTempDir } from './tmp-utils.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ root, configLoader: 'runner', cacheDir: makeTempDir('mathslides-vite-'), server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const load = (p) => server.ssrLoadModule(p);
  const { layoutSlide } = await load('/src/model/layout/engine.ts');
  const { splitSlide, canSplit } = await load('/src/model/layout/split.ts');
  const { applyPreset } = await load('/src/model/layout/remap.ts');
  const { LAYOUT_IDS, areaNames, LAYOUT_PRESETS } = await load('/src/model/layout/presets.ts');
  const { anchorAt, frameOf, followTargets, leftBehind } = await load('/src/model/anchor.ts');
  const { fitShapes, fitSizes } = await load('/src/model/shapeFit.ts');
  const { DEFAULT_DESIGN: T } = await load('/src/model/design.ts');
  const { plainText } = await load('/src/editor/docUtils.ts');
  const d = await load('/src/model/defaults.ts');

  // One line per paragraph / item / line of code (more when long); equations are three lines tall.
  const lines = (n, w, fs) => n.type === 'mathBlock' ? 3 : n.type === 'codeBlock' ? plainText({ type: 'doc', content: [n] }).split('\n').length
    : n.type === 'paragraph' ? Math.max(1, Math.ceil((plainText(n).length * fs * 0.6) / w)) : (n.content ?? []).reduce((s, c) => s + lines(c, w, fs), 0);
  const ctx = { tokens: T, measure: {
    text: (el, w) => ({ h: Math.round(lines(el.doc, w, el.style.fontSize) * el.style.fontSize * el.style.lineHeight), tooWide: false }),
    table: (el) => ({ h: el.rows.length * 40, tooWide: false }), caption: () => 22,
  } };
  const rows = () => null;
  const p = (t, attrs) => ({ type: 'paragraph', ...(attrs ? { attrs } : {}), content: t ? [{ type: 'text', text: t }] : [] });
  const math = (latex) => ({ type: 'mathBlock', attrs: { latex } });
  const list = (type, items) => ({ type, content: items.map((t) => ({ type: 'listItem', content: [p(t)] })) });
  const text = (area, content, order = 0) => ({ ...d.newText(0, 0, { doc: { type: 'doc', content } }), slot: { area, order } });
  const image = (area, o = {}) => ({ id: d.uid(), type: 'image', assetId: 'x', x: 0, y: 0, w: 600, h: 400, slot: { area, order: 0 }, ...o });
  const slide = (preset, elements, layout = {}) => layoutSlide({ id: d.uid(), background: '#FFFFFF', notes: 'note', reference: 'Ref 2024', elements, layout: { preset, ...layout } }, ctx).slide;
  const tall = (s) => layoutSlide(s, ctx).issues.filter((i) => i.kind === 'too-tall');
  const split = (s) => splitSlide(s, ctx, rows);
  const said = (s, area) => s.elements.filter((e) => e.type === 'text' && e.slot && (!area || e.slot.area === area)).map((e) => plainText(e.doc)).join('\n');
  const n = (k, t = '항목') => Array.from({ length: k }, (_, i) => `${t} ${i + 1}`);

  // --- a long list: everything is there once, in order, under the same title; every part fits ---
  const long = slide('content', [text('title', [p('실험 설정')]), text('body', [p('순서는 다음과 같다'), list('orderedList', n(40))])]);
  const parts = split(long);
  assert.ok(parts.length >= 3, `${parts.length} slides`);
  assert.equal(parts.flatMap((s) => tall(s)).length, 0, 'every part fits');
  assert.equal(parts.map((s) => said(s, 'body')).join('\n'), said(long, 'body'), 'nothing lost, nothing twice');
  assert.deepEqual(parts.map((s) => said(s, 'title')), ['실험 설정', ...Array(parts.length - 1).fill('실험 설정 (계속)')]);
  assert.equal(parts[0].id, long.id); assert.equal(new Set(parts.map((s) => s.id)).size, parts.length);
  const ids = parts.flatMap((s) => s.elements.map((e) => e.id)); assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  assert.deepEqual(parts.map((s) => s.notes), ['note', ...Array(parts.length - 1).fill('')]); assert.ok(parts.every((s) => s.reference === 'Ref 2024'));
  const starts = parts.slice(1).map((s) => s.elements.find((e) => e.slot.area === 'body').doc.content[0]);
  assert.ok(starts.every((l) => l.attrs.start === Number(l.content[0].content[0].content[0].text.split(' ')[1])), 'numbering goes on');
  assert.ok(parts.every((s) => s.elements.every((e) => e.type !== 'text' || e.slot.area !== 'body' || e.style.fontSize === 24)), 'text is never shrunk');
  assert.equal(said(split(slide('content', [text('title', [p('Setup')]), text('body', n(30).map((t) => p(t)))]))[1], 'title'), 'Setup (cont.)');
  const nearly = split(slide('content', [text('title', [p('t')]), text('body', n(17).map((t) => p(t)))]));
  assert.ok(nearly.at(-1).elements.find((e) => e.slot.area === 'body').doc.content.length >= 2, 'no single line alone on the next slide');

  // --- what belongs together stays together ---
  for (let lead = 8; lead < 15; lead++) {
    const body = [...n(lead).map((t) => p(t)), p('소제목', { heading: { level: 3 }, fontSize: 28 }), p('손실은 다음과 같다'), math('L'), p('여기서 L은 손실이다'), ...n(6, '뒤').map((t) => p(t))];
    const r = split(slide('content', [text('title', [p('t')]), text('body', body)])); if (!r) continue;
    const at = (needle) => r.findIndex((s) => said(s, 'body').includes(needle));
    assert.equal(at('소제목'), at('손실은')); assert.equal(at('손실은'), at('$$L$$')); assert.equal(at('$$L$$'), at('여기서'), `equation keeps its sentences (${lead})`);
  }
  const eq = split(slide('equation', [text('title', [p('t')]), text('lead', n(10).map((t) => p(t))), text('equation', [math('E')]), text('body', [p('where E is energy'), ...n(5).map((t) => p(t))])]));
  assert.equal(eq.length, 2); assert.equal(eq[0].layout.preset, 'content', 'a part without the equation is an ordinary text slide'); assert.equal(eq[1].layout.preset, 'equation');
  assert.ok(said(eq[1]).includes('항목 10') && said(eq[1]).includes('where E'));

  // --- picture + caption + linked and loose marks move together ---
  const pic = image('media', { id: 'pic', caption: '그림 1' });
  const fig = slide('figure', [text('title', [p('t')]), text('body', n(13).map((t) => p(t))), pic]);
  const box = d.newShape('rect', 0, 0), place = (s, m, f) => { const t = s.elements.find((e) => e.id === 'pic'); return { ...m, x: t.x + t.w * f, y: t.y + t.h * f, w: t.w * 0.2, h: t.h * 0.2 }; };
  const linked = place(fig, { ...box, id: 'linked' }, 0.5), loose = place(fig, { ...box, id: 'loose' }, 0.1), far = { ...box, id: 'far', x: 1200, y: 10, w: 20, h: 20 };
  const target = fig.elements.find((e) => e.id === 'pic');
  const marked = { ...fig, elements: [...fig.elements, { ...linked, anchor: anchorAt(linked, 'pic', frameOf(target, rows)) }, loose, far] };
  const [f1, f2] = split(marked);
  assert.deepEqual(f1.elements.filter((e) => !e.slot).map((e) => e.id), ['far']); assert.equal(f1.layout.preset, 'content');
  const pic2 = f2.elements.find((e) => e.id === 'pic'); assert.equal(pic2.caption, '그림 1'); assert.ok(pic2.w > target.w, 'the picture uses its new room');
  for (const [id, f] of [['linked', 0.5], ['loose', 0.1]]) {
    const m = f2.elements.find((e) => e.id === id);
    assert.ok(Math.abs((m.x - pic2.x) / pic2.w - f) < 0.01 && Math.abs(m.w / pic2.w - 0.2) < 0.01, `${id} points at the same place`); assert.equal(!!m.anchor, id === 'linked');
  }
  assert.equal(followTargets(f2, undefined, true, rows), f2, 'stable');
  // A mark on a line of text goes with that line.
  const body = long.elements.find((e) => e.slot.area === 'body'), row = 20, lh = 24 * 1.45;
  const under = { ...box, id: 'under', x: body.x, y: body.y + row * lh, w: 200, h: 30 };
  const withMark = split({ ...long, elements: [...long.elements, { ...under, anchor: anchorAt(under, body.id, frameOf(body, rows)) }] });
  const on = withMark.find((s) => s.elements.some((e) => e.id === 'under')), text2 = on.elements.find((e) => e.slot?.area === 'body'), m2 = on.elements.find((e) => e.id === 'under');
  assert.equal(m2.anchor.to, text2.id); const line = Math.round((m2.y - text2.y) / lh);
  assert.equal(said(on, 'body').split('\n')[line], said(long, 'body').split('\n')[row], 'the mark is still at its line');

  // --- columns continue on their own; code by lines; what cannot be divided ---
  const cmp = split(slide('compare', [text('title', [p('t')]), text('a-heading', [p('A')]), text('b-heading', [p('B')]), text('a', n(25).map((t) => p(t))), text('b', [p('짧음')]), text('body', [p('결론')])]));
  assert.ok(said(cmp[0], 'b') === '짧음' && !said(cmp[0], 'body') && said(cmp.at(-1), 'body') === '결론', 'the conclusion comes last'); assert.equal(said(cmp[1], 'a-heading'), 'A'); assert.equal(said(cmp[1], 'b-heading'), '');
  const code = split(slide('code', [text('title', [p('t')]), text('code', [{ type: 'codeBlock', attrs: { language: 'python' }, content: [{ type: 'text', text: n(40, 'x =').join('\n') }] }])]));
  assert.equal(code.map((s) => said(s, 'code')).join('\n'), n(40, 'x =').join('\n')); assert.ok(code.every((s) => s.elements.find((e) => e.slot.area === 'code').doc.content[0].attrs.language === 'python'));
  assert.equal(split(slide('content', [text('body', [p('긴 문단 '.repeat(400))])])), null); assert.equal(split(slide('content', [text('body', [p('짧음')])])), null);
  assert.equal(canSplit({ ...slide('toc', []), kind: 'toc' }), false); assert.equal(canSplit(slide('title', [])), false);
  // Whatever the layout: splitting ends, loses nothing and leaves fewer problems.
  for (const id of LAYOUT_IDS) {
    const names = areaNames(LAYOUT_PRESETS[id].root); if (!names.length) continue;
    const s = slide(id, names.map((a) => (a === 'media' ? image(a, { id: 'm' }) : text(a, a === 'title' || a.endsWith('heading') ? [p(a)] : n(14, a).map((t) => p(t))))));
    const r = split(s); if (!r) continue;
    const words = (list) => list.flatMap((x) => said(x).split('\n')).filter((w) => /\d$/.test(w)).sort();
    assert.deepEqual(words(r), words([s]), id); assert.equal(r.flatMap((x) => tall(x)).length, 0, id);
    assert.equal(r.flatMap((x) => x.elements).filter((e) => e.type === 'image').length, names.includes('media') ? 1 : 0, id);
  }
  // Compact stays with the slide when its layout changes.
  assert.equal(applyPreset(slide('content', [], { density: 'compact' }), 'two-column').layout.density, 'compact'); assert.equal(applyPreset(slide('content', [], { density: 'compact' }), 'blank').layout.density, undefined);

  // --- a crop hides marks on what it takes away, and brings them back ---
  const img = { ...image('media', { id: 'i', x: 100, y: 100, w: 400, h: 200 }), slot: undefined };
  const mk = (e) => ({ ...e, anchor: anchorAt(e, 'i', frameOf(img, rows)) });
  const right = mk({ ...box, id: 'right', x: 420, y: 150, w: 50, h: 50 }), left = mk({ ...box, id: 'left', x: 120, y: 150, w: 50, h: 50 }), wide = mk({ ...box, id: 'wide', x: 110, y: 110, w: 380, h: 100 });
  const arrow = mk(d.newLine(150, 150, 450, 150, true)), beside = mk({ ...box, id: 'beside', x: 520, y: 150, w: 50, h: 50 });
  const s0 = { id: 's', background: '#fff', notes: '', elements: [img, right, left, wide, arrow, beside] };
  const cropTo = (s, w) => { const next = { ...s, elements: s.elements.map((e) => (e.id === 'i' ? { ...e, crop: w < 1 ? { x: 0, y: 0, w, h: 1 } : undefined, w: 400 * w } : e)) }; return followTargets(next, s, false, rows); };
  const hidden = (s) => s.elements.filter((e) => e.cropped).map((e) => e.id);
  const s1 = cropTo(s0, 0.5); assert.deepEqual(hidden(s1), ['right', arrow.id], 'by the tip of an arrow; partly visible and outside labels stay');
  assert.deepEqual(hidden(cropTo(s1, 1)), []); assert.deepEqual(cropTo(s1, 1).elements.slice(1), s0.elements.slice(1), 'back exactly where they were');
  const label = { ...box, id: 'label', x: 310, y: 150, w: 50, h: 50 }, s2 = { ...s1, elements: [...s1.elements, label] }, s3 = { ...s2, elements: s2.elements.map((e) => (e.id === 'label' ? { ...e, anchor: anchorAt(e, 'i', frameOf(s1.elements[0], rows)) } : e)) };
  assert.ok(!hidden(followTargets(s3, s2, false, rows)).includes('label'), 'a label put beside a cropped picture stays');
  // Target deleted: visible marks stay and are reported, hidden ones go with it.
  const s4 = followTargets({ ...s1, elements: s1.elements.slice(1) }, s1, false, rows);
  assert.deepEqual(s4.elements.map((e) => e.id), ['left', 'wide', 'beside']); assert.deepEqual(leftBehind(s1, s4).map((e) => e.id), ['left', 'wide', 'beside']);
  assert.deepEqual(leftBehind(s0, { ...s0, elements: s0.elements.map((e) => { const { anchor: _, ...r } = e; return { ...r, noAutoLink: true }; }) }), [], 'unlinking by hand is not reported');

  // --- text in shapes: a few steps, never below 16, back to the wanted size; a size set by hand ends it ---
  assert.deepEqual([fitSizes(25), fitSizes(14)], [[25, 23, 21, 19, 17, 16], [14]]);
  const shape = { ...d.newShape('rect', 0, 0, 200, 100), doc: d.textDoc('x') }, on1 = (e, max, before) => fitShapes({ id: 's', background: '', notes: '', elements: [e] }, before && { id: 's', background: '', notes: '', elements: [before] }, (x) => (x.textStyle?.fontSize ?? 25) <= max).elements[0];
  assert.equal(shape.autoFit, 25); assert.equal(on1(shape, 30), shape, 'untouched while it fits');
  const small = on1(shape, 20); assert.equal(small.textStyle.fontSize, 19); assert.equal(on1(small, 5).textStyle.fontSize, 16); assert.equal(on1({ ...small, w: 400 }, 30, small).textStyle.fontSize, 25);
  const own = on1({ ...small, textStyle: { ...small.textStyle, fontSize: 30 } }, 20, small); assert.deepEqual([own.textStyle.fontSize, own.autoFit], [30, undefined]);
  const { autoFit: _a, ...older } = shape; assert.equal(on1(older, 5), older, 'shapes of older files are left alone');
  console.log('slide-split: ok');
} finally { await server.close(); }
