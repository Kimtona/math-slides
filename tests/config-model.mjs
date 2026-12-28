/** Pure logic of config.txt: parser, validation, template, and creation defaults (headless, no Electron). Run: node tests/config-model.mjs */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import { makeTempDir } from './tmp-utils.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ root, configLoader: 'runner', cacheDir: makeTempDir('mathslides-vite-'), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
try {
  const c = await server.ssrLoadModule('/src/model/config.ts');
  const d = await server.ssrLoadModule('/src/model/defaults.ts');
  const ok = (text) => { const r = c.parseConfig(text); assert.ok(r.ok, JSON.stringify(r.errors)); return r.config; };
  const bad = (text) => { const r = c.parseConfig(text); assert.equal(r.ok, false, 'expected an error for: ' + text); return r.errors; };

  // ---- built-in defaults: the four sizes ----
  assert.deepEqual({ ...c.DEFAULT_CONFIG }, { font: 'NanumSquare', heading1: 64, heading2: 40, heading3: 25, bodySize: 25, captionSize: 16, shapeFill: null, shapeStroke: '#000000', shapeStrokeWidth: 1, imageRadiusPreset: 50 });
  assert.deepEqual({ ...c.getConfig() }, { ...c.DEFAULT_CONFIG }, 'active config starts as the defaults');
  assert.deepEqual(ok(''), { ...c.DEFAULT_CONFIG }, 'empty file = defaults');
  assert.deepEqual(ok(c.configTemplate()), { ...c.DEFAULT_CONFIG }, 'the generated template parses to exactly the defaults');
  assert.equal(c.configTemplate(), `# ✦ MathSlides Configuration
# Changes apply to new elements. Save and press Cmd+Shift+, to reload.

# ✎ Typography
font = NanumSquare
heading-1 = 64
heading-2 = 40
heading-3 = 25
body-size = 25
caption-size = 16

# ◇ Shapes
shape-fill = none
shape-stroke = #000000
shape-stroke-width = 1px

# ▧ Images
image-radius-preset = 50px
`, 'the generated template is exactly the minimal layout (unitless typography = the toolbar numbers)');
  // the toolbar's built-in sizes are exactly the template numbers, and pt remains accepted (existing files keep working)
  const T = (await server.ssrLoadModule('/src/model/typography.ts')).TYPOGRAPHY;
  assert.deepEqual([T.h1, T.h2, T.h3, T.body, T.caption], [64, 40, 25, 25, 16]);
  const now = (line) => ok(line + '\ncaption-size = 16'); // a file of this version: every size counts as written
  assert.deepEqual([now('heading-1 = 80').heading1, now('heading-1 = 60pt').heading1, now('heading-1 = 80px').heading1], [80, 80, 80]);
  assert.deepEqual([now('heading-2 = 37.5pt').heading2, now('heading-3 = 22.5pt').heading3, now('body-size = 18.75pt').bodySize], [50, 30, 25], 'old pt templates still resolve to the same sizes');
  // Files written before 1.4 list the built-in sizes of that time: untouched ones become today's, changed ones stay.
  const oldFile = '# mine\nfont = Pretendard\nheading-1 = 60pt\nheading-2 = 44\nheading-3 = 30\nbody-size = 25\n\nshape-fill = none\n', sizes = (r) => [r.heading1, r.heading2, r.heading3, r.bodySize, r.captionSize];
  assert.deepEqual(sizes(ok(oldFile)), [64, 44, 25, 25, 16]);
  // Settings writes into that file: only the size lines change, the meaning of the file does not.
  const upgraded = c.withSizeSettings(oldFile);
  assert.equal(upgraded, '# mine\nfont = Pretendard\nheading-1 = 64\nheading-2 = 44\nheading-3 = 25\nbody-size = 25\ncaption-size = 16\n\nshape-fill = none\n');
  assert.deepEqual([oldFile, upgraded, 'heading-1 = 50pt\n', 'heading-1 = 80\n', 'heading-1 = x\n', ''].map(c.hasOldSizes), [true, false, false, true, false, false]);
  assert.deepEqual(ok(upgraded), ok(oldFile)); assert.equal(c.withSizeSettings(upgraded), upgraded, 'nothing to change: same text');
  assert.deepEqual(sizes(ok(c.withSizeSettings(upgraded, { heading1: 80 }))), [80, 44, 25, 25, 16], '80 can be chosen on purpose');
  assert.equal(c.withSizeSettings('heading-1 = 45pt\r\n# heading-2 = 9\r\nbody-size=20', { captionSize: 18 }), 'heading-1 = 45pt\r\nheading-2 = 40\r\nheading-3 = 25\r\n# heading-2 = 9\r\nbody-size=20\r\ncaption-size = 18', 'units, spacing, comments and line ends stay');
  assert.equal(c.withSizeSettings(null, { bodySize: 27 }), c.configTemplate().replace('body-size = 25', 'body-size = 27'), 'no file yet: the template');
  assert.equal(c.withSizeSettings('heading-1 = abc\n', { heading1: 50 }), null, 'a file with errors is not written over');
  assert.deepEqual(['64', ' 24.5 ', '6', '300', '5', '301', '', 'abc', '-4', '1e2', '4.5.6', '.'].map((v) => c.readSize(v, 'heading1')), [64, 24.5, 6, 300, null, null, null, null, null, null, null, null]);
  assert.deepEqual([c.readSize('40', 'captionSize'), c.readSize('41', 'captionSize')], [40, null]); bad('caption-size = 41');
  console.log('PASS built-in defaults, template, older files and Settings edits');

  // ---- syntax ----
  const full = ok(`# comment\n\n  font   =   Pretendard  \nheading-1=50pt\nheading-2 = 40\nheading-3 = 24.5px\nbody-size = 20px\nshape-fill = #abc\nshape-stroke=#FF0000\nshape-stroke-width = 2px\nimage-radius-preset = 30px\n`);
  assert.deepEqual({ ...full }, { font: 'Pretendard', heading1: 66.67, heading2: 40, heading3: 24.5, bodySize: 20, captionSize: 16, shapeFill: '#AABBCC', shapeStroke: '#FF0000', shapeStrokeWidth: 2, imageRadiusPreset: 30 });
  assert.equal(ok('shape-fill = none').shapeFill, null); assert.equal(ok('shape-fill = NONE').shapeFill, null);
  assert.equal(ok('heading-1 = 45pt').heading1, 60); assert.equal(ok('heading-1 = 72px').heading1, 72); assert.equal(ok('heading-1 = 72').heading1, 72, 'bare number = px');
  assert.equal(ok('heading-1 = 18.75PT').heading1, 25, 'units are case-insensitive');
  assert.equal(ok('font = noto serif kr').font, 'Noto Serif KR', 'font ids match case-insensitively and may contain spaces');
  assert.equal(ok('# heading-1 = 99\nheading-2 = 41').heading1, 64, 'commented-out line is ignored');
  assert.equal(ok('heading-1 = 70\r\nheading-2 = 41\r\n').heading2, 41, 'CRLF'); assert.equal(ok('﻿heading-1 = 70').heading1, 70, 'BOM');
  assert.equal(ok('image-radius-preset = 0').imageRadiusPreset, 0);
  console.log('PASS valid configuration, comments, whitespace, colors, none, units');

  // ---- errors: whole file or nothing, with line numbers ----
  const e1 = bad('heading-1 = 70\nheading-2 = abc\nbogus = 1\nheading-2 = 40');
  assert.deepEqual(e1.map((e) => [e.line, e.key]), [[2, 'heading-2'], [3, 'bogus'], [4, 'heading-2']], 'every problem reported with its line');
  assert.match(e1[1].message, /unknown key/); assert.match(e1[2].message, /duplicate heading-2 \(first set on line 2\)/);
  assert.match(c.describeConfigErrors(e1), /^Config error on line 2: invalid heading-2: .* \(\+2 more\)$/);
  for (const t of ['heading-1 = 50em', 'heading-1 = 50 pt pt', 'heading-1 = -5', 'heading-1 = NaN', 'heading-1 = Infinity', 'heading-1 = 1e3', 'heading-1 = 5', 'heading-1 = 301', 'heading-1 = ', 'heading-1 = pt',
    'shape-fill = red', 'shape-fill = #12', 'shape-fill = #GGGGGG', 'shape-stroke = none', 'shape-stroke-width = 0', 'shape-stroke-width = 51px', 'image-radius-preset = -1', 'image-radius-preset = 1001',
    'font = Comic Sans', 'font =', 'just words', '= 5', 'Heading-1 = 5', '__proto__ = 5', 'constructor = 1']) bad(t);
  assert.equal(bad('heading-1 = 50em')[0].line, 1); assert.match(bad('heading-1 = 50em')[0].message, /unsupported unit "em"/);
  assert.equal(bad('shape-fill = red')[0].key, 'shape-fill');
  assert.equal(bad('heading-1 = 70 # note')[0].line, 1, 'there are no trailing comments');
  console.log('PASS unknown/duplicate keys, invalid numbers, units, colors, fonts, ranges');

  // ---- creation defaults follow the active config, existing elements never change ----
  const before = { text: d.newText(0, 0), shape: d.newShape('rect', 0, 0), title: d.newTitleSlide().slide, content: d.newContentSlide() };
  assert.equal(before.text.style.fontSize, 25); assert.equal('fontFamily' in before.text.style, false, 'default font is not stamped: legacy boxes and new boxes look the same');
  assert.deepEqual([before.shape.fill, before.shape.stroke, before.shape.strokeWidth, 'textStyle' in before.shape], [null, '#000000', 1, false]);
  assert.deepEqual([1, 2, 3, 4, 9].map(d.headingSize), [64, 40, 25, 25, 25]);
  const snapshot = JSON.stringify(before);

  c.setConfig(ok('font = Pretendard\nheading-1 = 50pt\nheading-2 = 40\nheading-3 = 24\nbody-size = 20\nshape-fill = #FFFFFF\nshape-stroke = #FF0000\nshape-stroke-width = 3px'));
  assert.equal(JSON.stringify(before), snapshot, 'existing elements and slides are plain data: nothing changes');
  assert.deepEqual([1, 2, 3, 4].map(d.headingSize), [66.67, 40, 24, 20]);
  const t = d.newText(0, 0);
  assert.deepEqual([t.style.fontSize, t.style.fontFamily, t.h], [20, 'Pretendard', Math.round(20 * 1.35)]);
  const s = d.newShape('ellipse', 0, 0);
  assert.deepEqual([s.fill, s.stroke, s.strokeWidth], ['#FFFFFF', '#FF0000', 3]);
  assert.deepEqual(s.textStyle, { fontSize: 20, color: '#000000', align: 'center', lineHeight: 1.35, fill: null, fontFamily: 'Pretendard' }, 'shape text keeps the configured body size/font');
  assert.deepEqual(d.shapeTextStyle(before.shape), { fontSize: 25, color: '#000000', align: 'center', lineHeight: 1.35, fill: null }, 'a shape without a stored textStyle still falls back to the BUILT-IN style');
  const ts = d.newTitleSlide().slide.elements;
  assert.deepEqual(ts.map((e) => [e.style.fontSize, e.style.fontFamily]), [[66.67, 'Pretendard'], [24, 'Pretendard']], 'templates use the configured sizes and font');
  c.setConfig(ok('body-size = 25px\nshape-fill = none')); // sizes back at built-in, font default
  assert.equal('textStyle' in d.newShape('rect', 0, 0), false, 'nothing stamped when the config equals the built-ins');
  c.resetConfig();
  assert.equal(JSON.stringify({ text: d.newText(0, 0, {}), }).includes('fontFamily'), false);
  console.log('PASS creation defaults follow config; existing elements and built-in fallbacks unchanged');

  // ---- application menu: the two accelerators exist exactly once and nothing else uses them ----
  const { buildMenuTemplate } = createRequire(import.meta.url)('../electron/menu.cjs');
  for (const platform of ['darwin', 'win32', 'linux']) {
    const calls = [];
    const flat = (items) => items.flatMap((i) => [i, ...(i.submenu ? flat(i.submenu) : [])]);
    const items = flat(buildMenuTemplate({ platform, openConfig: () => calls.push('open'), reloadConfig: () => calls.push('reload') }));
    const acc = items.filter((i) => i.accelerator);
    assert.deepEqual(acc.map((i) => [i.id, i.accelerator]), [['open-config', 'CmdOrCtrl+,'], ['reload-config', 'CmdOrCtrl+Shift+,']], platform + ': only the two config accelerators');
    items.find((i) => i.id === 'open-config').click(); items.find((i) => i.id === 'reload-config').click();
    assert.deepEqual(calls, ['open', 'reload']);
    assert.ok(items.some((i) => i.role === 'copy') && items.some((i) => i.role === 'paste') && items.some((i) => i.role === 'cut'), 'clipboard roles kept');
  }
  console.log('PASS application menu accelerators');
} finally {
  await server.close();
}
console.log('ALL PASS');
