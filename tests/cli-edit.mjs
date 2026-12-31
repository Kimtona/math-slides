/** `mslides` as a program, with the real engine: making, editing, refusing, checking and drawing decks. Needs dist-cli/page (npm run cli:build). */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { layoutsDoc } from '../cli/build/layouts-doc.mjs';
import { engine } from '../cli/lib/engine.mjs';
import { baseOf } from '../cli/lib/files.mjs';
import { mslides, mslidesEnv } from './cli-command.mjs';
import { makeTempDir } from './tmp-utils.mjs';

const root = path.join(import.meta.dirname, '..'), dir = makeTempDir('mathslides-cli-edit-'), at = (f) => path.join(dir, f);
/** Runs mslides with --json; `during` runs while it works. */
function cli(args, { input, during } = {}) {
  return new Promise((resolve) => {
    const p = spawn(...mslides(...args, '--json'), { cwd: dir, env: mslidesEnv() });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.stdin.end(input ?? '');
    during?.(p);
    p.on('close', (exit) => { assert.equal(err, '', args.join(' ')); resolve({ exit, ...JSON.parse(out) }); });
  });
}
const good = async (...a) => { const r = await cli(...a); assert.equal(r.ok, true, JSON.stringify(r.errors ?? r.findings, null, 1)); return r; };
const refused = async (args, code, options) => { const r = await cli(args, options); assert.equal(r.exit, 1); assert.equal(r.ok, false); assert.equal(r.errors[0].code, code, JSON.stringify(r.errors)); assert.ok(r.errors.every((e) => e.message && e.fix)); return r.errors[0]; };
const save = (name, x) => { fs.writeFileSync(at(name), JSON.stringify(x)); return name; };
const load = (name) => JSON.parse(fs.readFileSync(at(name), 'utf8'));
let count = 0;
const ops = (list, base) => save(`ops-${++count}.json`, { ...(base ? { base } : {}), ops: list });
const files = () => fs.readdirSync(dir).filter((f) => !f.startsWith('ops-')).sort();

// ---------- what is generated from the app has to fit the app ----------
const layouts = JSON.parse(fs.readFileSync(path.join(root, 'cli/data/layouts.json'), 'utf8'));
assert.deepEqual(await engine('layouts'), layouts, 'the layouts have changed: npm run cli:data');
assert.equal(fs.readFileSync(path.join(root, 'docs/ai/LAYOUTS.md'), 'utf8'), layoutsDoc(layouts), 'npm run cli:data');

// ---------- a deck of the time before layouts: free boxes, fields nobody knows, symbols with colors, a merged table ----------
const p = (...content) => ({ type: 'paragraph', content }), t = (text, ...marks) => ({ type: 'text', text, ...(marks.length ? { marks } : {}) }), doc = (...content) => ({ type: 'doc', content });
const style = { fontSize: 25, color: '#111111', align: 'left', lineHeight: 1.35, fill: null };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const free = (id, y, d, more) => ({ style, id, type: 'text', x: 80.5, y, w: 700, h: 34, doc: d, ...more });
const cell = (s) => ({ doc: doc(p(t(s))) });
const old = {
  format: 'mathslides', version: 1, savedBy: 'someone',
  deck: { slides: [
    { notes: 'private', id: 'one', background: '#ffffff', elements: [free('title', 40, doc(p(t('Old title', { type: 'bold' })))), free('math', 200, doc(p(t('see '), { type: 'mathInline', attrs: { latex: 'a+b', colors: { src: 'a+b', items: [{ i: 0, c: '#ff0000' }] } } }, t(' here'))))] },
    { id: 'two', background: '#fafafa', custom: 7, elements: [free('body', 100, doc(p(t('Hello '), t('bold', { type: 'bold' }), t(' world'))), { note: 'unknown field' }), { id: 'pic', type: 'image', assetId: 'img1', x: 700, y: 300, w: 200, h: 200 }, { id: 'link', type: 'text', x: 80, y: 500, w: 300, h: 34, style, doc: doc(p(t('back', { type: 'userLink', attrs: { href: '#slide-one' } }))) }], notes: '' },
    { id: '-9three', background: '#ffffff', notes: '', elements: [{ id: 'table', type: 'table', x: 100, y: 100, w: 600, h: 150, cols: [200, 200, 200], style: 'minimal', headerRow: true, textStyle: style, rows: [[{ ...cell('Wide'), colSpan: 2 }, { ...cell(''), covered: true }, cell('C')], [cell('1'), cell('2'), cell('3')]] }] },
  ], version: 1, title: 'Old', id: 'deck-old', titleElementId: 'title', later: { x: [1, 2] } },
  assets: { img1: { id: 'img1', mime: 'image/png', dataUrl: PNG, width: 1, height: 1 } },
};
save('old.mslides', old);
const originalBytes = fs.readFileSync(at('old.mslides')), base = Object.fromEntries(old.deck.slides.map((s) => [s.id, baseOf(s)]));
const untouched = () => assert.ok(fs.readFileSync(at('old.mslides')).equals(originalBytes), 'the original has changed');

const shown = await good(['show', 'old.mslides', '1', 'two', '-9three']);
assert.deepEqual(shown.slides.map((s) => s.base), Object.values(base));
assert.equal(shown.slides[0].elements[0].md, '**Old title**'); assert.ok(shown.slides[0].elements[1].doc && shown.slides[0].elements[1].whyNoMarkdown, 'colors of symbols stay JSON');
assert.deepEqual(shown.slides[2].elements[0].rows, [['Wide', null, 'C'], ['1', '2', '3']]);
assert.deepEqual((await good(['outline', 'old.mslides'])).slides.map((s) => s.title), ['Old title', 'Hello bold world', '']);

{ // one text of one slide: everything else stays as it is, byte for byte
  const r = await good(['apply', 'old.mslides', ops([{ op: 'replaceText', el: 'body', find: 'world', with: 'there' }], { two: base.two })]);
  assert.deepEqual(r.changed.map((c) => c.slide), ['two']); assert.equal(r.unchanged, 2); assert.equal(path.basename(r.written), 'old.ai.mslides');
  untouched();
  const now = load('old.ai.mslides'), { id, slides: [one, two, three], ...rest } = now.deck, { id: oldId, slides: [o1, o2, o3], ...oldRest } = old.deck;
  assert.equal(JSON.stringify([one, three, rest, now.assets]), JSON.stringify([o1, o3, oldRest, old.assets])); assert.notEqual(id, oldId, 'a copy is a document of its own');
  assert.equal(now.savedBy, 'someone');
  assert.equal(JSON.stringify(two), JSON.stringify(o2).replace(' world', ' there'), 'nothing but the word is different on the slide itself');
  assert.equal(r.changed[0].base, baseOf(two));
  await refused(['apply', 'old.mslides', ops([{ op: 'setNotes', slide: 'two', notes: 'x' }], { two: base.two })], 'file-exists');
  // going on with the base that apply gave, in the file itself, and back again from the backup
  const before = fs.readFileSync(at('old.ai.mslides'));
  const s = await good(['apply', 'old.ai.mslides', ops([{ op: 'setText', el: 'body', md: 'New $x^2$' }, { op: 'setCell', el: 'table', row: 1, col: 0, md: '**7**' }], { two: r.changed[0].base, '-9three': base['-9three'] }), '--in-place']);
  assert.equal(load('old.ai.mslides').deck.id, id, 'editing in place keeps the document'); assert.ok(fs.readFileSync(s.backup).equals(before));
  fs.copyFileSync(s.backup, at('restored.mslides')); assert.equal((await good(['show', 'restored.mslides', 'two'])).slides[0].base, r.changed[0].base); assert.notEqual((await cli(['validate', 'restored.mslides'])).exit, 1, 'a backup opens');
  await refused(['apply', 'old.ai.mslides', ops([{ op: 'setText', el: 'body', md: 'x' }], { two: r.changed[0].base }), '--in-place'], 'changed-since-read');
}

{ // refusals: nothing is written, the place is named
  const before = files(), attempt = async (list, code, where = {}) => { const e = await refused(['apply', 'old.mslides', ops(list, base), '--out', 'never.mslides'], code); for (const [k, v] of Object.entries(where)) assert.equal(e[k], v, `${code}: ${k}`); };
  const fine = { op: 'setNotes', slide: 'one', notes: 'would be written' };
  await Promise.all([
    attempt([fine, { op: 'replaceText', el: 'body', find: 'nowhere', with: 'x' }], 'text-not-found', { op: 2, slide: 'two', n: 2, el: 'body' }),
    attempt([fine, { op: 'addBlock', slide: 'two', area: 'body', block: 'x' }], 'unknown-area', { op: 2, slide: 'two', n: 2 }),
    attempt([fine, { op: 'setCell', el: 'table', row: 0, col: 1, md: 'x' }], 'covered-cell', { op: 2, n: 3, el: 'table' }),
  ]);
  await Promise.all([
    attempt([{ op: 'deleteSlide', slide: 'one' }, { op: 'setText', el: 'title', md: 'x' }], 'unknown-element', { op: 2, el: 'title' }),
    attempt([fine, { op: 'setText', el: 'body', doc: doc({ type: 'paragraph', content: [{ type: 'nonsense' }] }) }], 'bad-document', { slide: 'two', n: 2, el: 'body' }),
    attempt([fine, { op: 'addSlide', layout: 'content', areas: { bodyy: 'x' } }], 'unknown-area', { op: 2 }),
  ]);
  await refused(['apply', 'old.mslides', ops([fine]), '--out', 'never.mslides'], 'base-missing');
  await refused(['apply', 'old.mslides', ops([fine], base), '--out', 'old.mslides'], 'would-overwrite');
  fs.symlinkSync(at('old.mslides'), at('link.mslides')); await refused(['apply', 'old.mslides', ops([fine], base), '--out', 'link.mslides', '--force'], 'would-overwrite'); fs.rmSync(at('link.mslides'));
  fs.writeFileSync(at('bad.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><g></svg>');
  await refused(['apply', 'old.mslides', ops([{ op: 'addSlide', areas: { body: { image: 'bad.svg' } } }]), '--out', 'never.mslides'], 'bad-picture'); fs.rmSync(at('bad.svg'));
  for (const [args, code] of [[['aply'], 'usage'], [['apply', 'old.mslides'], 'usage'], [['show', 'old.mslides', '9'], 'unknown-slide'], [['outline', 'old.mslides', '--force'], 'usage'], [['outline', 'old.mslides', '--nope'], 'usage'], [['render', 'old.mslides'], 'usage'], [['outline', 'gone.mslides'], 'file-not-found'], [['apply', 'old.mslides', 'gone.json', '--out', 'never.mslides'], 'file-not-found']]) await refused(args, code);
  await refused(['apply', 'old.mslides', '-', '--out', 'never.mslides'], 'bad-json', { input: '{"ops": [{"op": "setText", "md": "\\alpha"}]}' });
  assert.deepEqual(files(), before, 'a refused edit leaves no file behind'); untouched();
}

{ // the app saves the file while mslides is working on it
  fs.copyFileSync(at('old.mslides'), at('shared.mslides'));
  const theirs = JSON.stringify({ ...old, deck: { ...old.deck, title: 'saved by the app' } }), before = files();
  await refused(['apply', 'shared.mslides', ops([{ op: 'setNotes', slide: 'one', notes: 'mine' }], base), '--in-place'], 'changed-while-working', { during: () => setTimeout(() => fs.writeFileSync(at('shared.mslides'), theirs), 500) });
  assert.equal(fs.readFileSync(at('shared.mslides'), 'utf8'), theirs); assert.deepEqual(files(), before);
  // killed in the middle of the work: the file is whole and the next edit works
  await new Promise((resolve) => { const k = spawn(...mslides('apply', at('shared.mslides'), at(ops([{ op: 'setNotes', slide: 'one', notes: 'mine' }], base)), '--in-place'), { stdio: 'ignore', env: mslidesEnv() }); setTimeout(() => k.kill('SIGKILL'), 400); k.on('close', resolve); });
  assert.equal(fs.readFileSync(at('shared.mslides'), 'utf8'), theirs);
  await good(['apply', 'shared.mslides', ops([{ op: 'setNotes', slide: 'one', notes: 'mine' }], base), '--in-place']);
}

// ---------- a new deck with every kind of content, then every operation ----------
fs.writeFileSync(at('plot.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><rect width="600" height="300" fill="#dde6f3"/></svg>');
fs.writeFileSync(at('square.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#dde6f3"/></svg>');
const made = await good(['new', ops([
  { op: 'addCitation', arxiv: '1706.03762', title: 'Attention Is All You Need', authors: ['Ashish Vaswani', 'Noam Shazeer'], year: 2017 },
  { op: 'addSlide', layout: 'title', areas: { eyebrow: 'Test', title: 'A new deck', meta: 'Subtitle', details: 'Today' } },
  { op: 'addSlide', layout: 'toc', areas: { title: 'Contents', body: '1. First\n2. Second' } },
  { op: 'addSlide', after: '$part-1', name: 'eq', layout: 'equation', citations: ['1706.03762'], notes: 'say it', areas: { title: 'An equation', lead: 'It says:', equation: '$$\\frac{a}{b}$$', body: '- $a$: one\n- more on [the table](#slide-$table)' } },
  { op: 'addSlide', layout: 'figure', name: 'fig', areas: { title: 'A picture', body: 'Look:', media: { image: 'plot.svg', caption: 'A plot' } } },
  { op: 'addSlide', after: '$part-2', name: 'table', layout: 'result', areas: { title: 'A table', media: { table: { rows: [['A', 'B'], ['1', '**2**'], ['3', '4']] } }, body: 'It shows **this**.' } },
  { op: 'addSlide', layout: 'two-column', name: 'cols', areas: { title: 'Two sides', a: ['- one\n- two\n- three\n- four\n- five\n- six\n- seven', { image: 'plot.svg' }], b: '- one\n- two\n- three\n- four\n- five\n- six\n- seven\n- eight' } },
  { op: 'addSlide', layout: 'blank', name: 'draw', elements: [{ type: 'shape', shape: 'roundRect', x: 100, y: 200, w: 240, h: 100, md: 'Box', fill: '#eef3fb' }, { type: 'line', x1: 340, y1: 250, x2: 460, y2: 250, arrowEnd: true }, { type: 'text', x: 480, y: 230, w: 300, md: 'free' }, { type: 'emoji', emoji: '🎯', x: 900, y: 200 }, { type: 'image', image: 'plot.svg', x: 100, y: 400, w: 300 }] },
  { op: 'addSlide', layout: 'finish', areas: { title: 'End' } },
]), '--out', 'new.mslides']);
assert.equal(made.summary.errors, 0, JSON.stringify(made.findings));
{
  const { deck, assets } = load('new.mslides');
  assert.deepEqual(deck.slides.map((s) => s.kind ?? s.layout.preset), ['title', 'toc', 'subtitle', 'equation', 'figure', 'subtitle', 'result', 'two-column', 'blank', 'thanks', 'references']);
  assert.equal(deck.title, 'A new deck'); assert.equal(Object.keys(assets).length, 1, 'the same picture is stored once'); assert.deepEqual([Object.values(assets)[0].width, Object.values(assets)[0].height], [600, 300]);
  assert.ok(JSON.stringify(deck).includes(`#slide-${made.names.$table}`)); assert.ok(!JSON.stringify(deck).includes('slide-$'), 'names became ids');
  assert.deepEqual(deck.slides[8].elements.map((e) => e.type), ['shape', 'line', 'text', 'emoji', 'image']); assert.equal(deck.slides[8].elements[4].h, 150, 'a picture keeps its proportions');
}
const view = async (name) => (await good(['show', name, ...load(name).deck.slides.map((s, i) => (s.id.startsWith('--') ? String(i + 1) : s.id))])).slides;
let slides = await view('new.mslides');
const byArea = (slide, area) => slides.find((s) => s.slide === slide).elements.find((e) => e.area === area);
const bases = () => Object.fromEntries(slides.map((s) => [s.slide, s.base]));
const { $eq: eq, $fig: fig, $table: tab, $cols: cols, $draw: draw } = made.names;
const table = byArea(tab, 'media').id, [shape, line, freeText, , image] = slides.find((s) => s.slide === draw).elements.map((e) => e.id);
await good(['apply', 'new.mslides', ops([
  { op: 'setDeck', title: 'Named' }, { op: 'setText', el: byArea(eq, 'title').id, md: 'Changed' }, { op: 'replaceText', el: byArea(eq, 'body').id, find: 'one', with: 'uno' },
  { op: 'insertRow', el: table, at: 1, cells: ['x', 'y'] }, { op: 'insertColumn', el: table, at: 2, cells: ['C', 'z', '', ''] }, { op: 'deleteRow', el: table, at: 3 }, { op: 'deleteColumn', el: table, at: 0 },
  { op: 'setImage', el: byArea(fig, 'media').id, image: 'square.svg' }, { op: 'setCaption', el: byArea(fig, 'media').id, caption: 'New caption' }, { op: 'setCitations', slide: fig, citations: ['1706.03762'] },
  { op: 'setLayout', slide: fig, layout: 'image-right' }, { op: 'setRatios', slide: fig, ratios: { columns: [40, 60] } }, { op: 'setCompact', slide: cols }, { op: 'addBlock', slide: tab, area: 'body', block: 'More.' },
  { op: 'updateElement', el: shape, set: { x: 120, fill: null, textStyle: { fontSize: 20 } } }, { op: 'updateElement', el: line, set: { x2: 500, dashed: true } }, { op: 'updateElement', el: freeText, set: { style: { fontSize: 40 } } }, { op: 'deleteElement', el: image },
  { op: 'addElement', slide: draw, element: { type: 'text', x: 100, y: 500, w: 300, md: 'added' } }, { op: 'moveSlide', slide: draw, after: eq },
  { op: 'setText', el: byArea(slides[1].slide, 'body').id, md: '1. First\n2. Between\n3. Second' }, { op: 'addSlide', after: '$part-2', areas: { title: 'Between', body: 'x' } },
], bases()), '--out', 'all.mslides']);
{
  const { deck, assets } = load('all.mslides'), find = (id) => deck.slides.find((s) => s.id === id), el = (s, id) => find(s).elements.find((e) => e.id === id);
  slides = await view('all.mslides');
  assert.deepEqual(deck.slides.map((s) => s.kind ?? s.layout.preset), ['title', 'toc', 'subtitle', 'equation', 'blank', 'image-right', 'subtitle', 'content', 'subtitle', 'result', 'two-column', 'thanks', 'references']);
  assert.equal(deck.title, 'Named'); assert.deepEqual(slides.find((s) => s.slide === tab).elements.find((e) => e.id === table).rows, [['B', 'C'], ['y', 'z'], ['**2**', '']]);
  assert.match(byArea(eq, 'body').md, /\$a\$: uno/); assert.equal(find(cols).layout.density, 'compact'); assert.deepEqual(find(fig).layout.ratios, { columns: [40, 60] });
  const s = el(draw, shape), l = el(draw, line), f = el(draw, freeText); assert.deepEqual([s.x, s.fill, s.textStyle.fontSize], [120, null, 20]); assert.deepEqual([l.w, l.dashed], [160, true]); assert.ok(f.h > 45, 'the height follows the text'); assert.equal(el(draw, image), undefined);
  assert.deepEqual(deck.sections.map((x) => x.title), ['First', 'Between', 'Second']); assert.equal(deck.sections[2].subtitleSlideId, made.names['$part-2'], 'a part keeps its slide'); const pic = el(fig, byArea(fig, 'media').id); assert.ok(Math.abs(pic.w - pic.h) < 2, 'another picture has its own proportions, in an area too'); assert.equal(Object.keys(assets).length, 2);
}
{ // generated texts and places that belong to the layout
  const part = slides[2], all = bases();
  await Promise.all([
    refused(['apply', 'all.mslides', ops([{ op: 'setText', el: part.elements[0].id, md: 'x' }], all)], 'generated-text'), refused(['apply', 'all.mslides', ops([{ op: 'deleteSlide', slide: part.slide }], all)], 'generated-slide'),
    refused(['apply', 'all.mslides', ops([{ op: 'updateElement', el: byArea(eq, 'title').id, set: { x: 5 } }], all)], 'placed-by-layout'),
  ]);
  const gone = await good(['apply', 'all.mslides', ops([{ op: 'deleteSlide', slide: tab }], all), '--out', 'gone.mslides']);
  assert.ok(gone.findings.some((f) => f.code === 'dead-link' && f.slide === eq && f.fix), 'a link that lost its slide is reported, although its slide was not named');
  assert.equal(JSON.stringify(load('gone.mslides').deck.slides.find((s) => s.id === eq)), JSON.stringify(load('all.mslides').deck.slides.find((s) => s.id === eq)));
}

{ // what validate finds, and too much text
  const many = Array.from({ length: 24 }, (_, i) => `- point ${i + 1} with a few words`).join('\n');
  const r = await good(['new', ops([
    { op: 'addSlide', layout: 'title', areas: { title: 'Bad' } }, { op: 'addSlide', name: 'full', areas: { title: 'Too much', body: many } }, { op: 'addSlide', areas: { body: 'No title, almost empty' } },
    { op: 'addSlide', layout: 'blank', elements: [{ type: 'text', x: 100, y: 100, w: 400, md: 'one text' }, { type: 'text', x: 105, y: 104, w: 400, md: 'on another' }, { type: 'text', x: 1100, y: 400, w: 400, md: 'a long text that leaves the slide' }, { type: 'text', x: 100, y: 300, w: 300, md: 'hidden text' }, { type: 'shape', shape: 'rect', x: 90, y: 290, w: 320, h: 60, fill: '#223344' }, { type: 'shape', shape: 'rect', x: 600, y: 500, w: 60, h: 30, md: 'far too much text for it' }, { type: 'image', image: 'plot.svg', x: 700, y: 100, w: 100, h: 100 }] },
    { op: 'addSlide', areas: { title: 'Bad equation', body: '$\\frac{a}$\n\n$\\nosuchcommand$ and [nowhere](#slide-nothing)' } },
  ]), '--out', 'bad.mslides']);
  const v = await cli(['validate', 'bad.mslides']), found = new Set(v.findings.map((f) => f.code));
  assert.equal(v.exit, 2); assert.equal(v.ok, false);
  for (const c of ['overflow', 'dense', 'no-title', 'sparse', 'text-on-text', 'off-slide', 'covered-text', 'shape-text-overflow', 'distorted', 'bad-latex', 'dead-link']) assert.ok(found.has(c), `${c} is not found: ${[...found]}`);
  assert.ok(v.findings.every((f) => f.fix && f.slide && f.n), 'every finding has a place and a way out');
  assert.deepEqual(new Set(r.findings.map((f) => f.code)), found, 'new reports the same');
  assert.ok((await cli(['validate', 'bad.mslides', '3'])).findings.every((f) => f.n === 3));
  const id = r.names.$full, split = await good(['apply', 'bad.mslides', ops([{ op: 'splitSlide', slide: id }], { [id]: baseOf(load('bad.mslides').deck.slides[1]) }), '--in-place']);
  assert.ok(split.slides > r.slides); assert.ok(!split.findings.some((f) => f.code === 'overflow'));
  const broken = load('new.mslides'); broken.deck.slides[3].elements[0].x = 'left'; broken.deck.slides[4].layout.preset = 'no-such'; save('broken.mslides', broken);
  const b = await cli(['validate', 'broken.mslides']); assert.equal(b.exit, 2); assert.ok(b.findings.some((f) => f.code === 'schema' && f.n === 4)); assert.ok(b.findings.some((f) => f.n === 5));
}
{ // pictures of slides
  const r = await good(['render', 'new.mslides', '4', '7', '--out', 'shots', '--sheet']);
  assert.deepEqual(r.pictures.map((x) => path.basename(x.file)), ['004.png', '007.png']);
  for (const f of ['004.png', '007.png', 'overview.png']) { const b = fs.readFileSync(at(`shots/${f}`)); assert.equal(b.subarray(1, 4).toString(), 'PNG'); if (f !== 'overview.png') assert.deepEqual([b.readUInt32BE(16), b.readUInt32BE(20)], [1280, 720]); assert.ok(b.length > 5000, `${f} is empty`); }
}
{ // the example in the documents
  const example = path.join(root, 'docs/ai/examples/gradient-descent/ops.json'), r = await good(['new', example, '--out', 'example.mslides']);
  assert.deepEqual([r.summary.errors, r.summary.warnings], [0, 0]);
}
// ---------- dist-cli runs on its own, without the source beside it ----------
{
  const place = makeTempDir('mathslides-cli-alone-'), alone = path.join(place, 'mslides'), deck = path.join(place, 'a.mslides'), list = path.join(place, 'ops.json');
  fs.cpSync(path.join(root, 'dist-cli'), alone, { recursive: true }); fs.symlinkSync(path.join(root, 'node_modules'), path.join(alone, 'node_modules'));
  assert.equal(fs.readFileSync(path.join(alone, 'lib/fileLock.cjs'), 'utf8'), fs.readFileSync(path.join(root, 'electron/fileLock.cjs'), 'utf8'), 'the lock of the app and of mslides is the same one');
  fs.writeFileSync(list, JSON.stringify({ ops: [{ op: 'addSlide', layout: 'title', areas: { title: 'Alone' } }] }));
  const run = (...args) => new Promise((resolve) => { const p = spawn(process.execPath, [path.join(alone, 'mslides.mjs'), ...args, '--json'], { cwd: place, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; }); p.on('close', () => { try { resolve(JSON.parse(out)); } catch { resolve({ ok: false, out }); } }); });
  for (const args of [['new', list, '--out', deck], ['apply', deck, list, '--in-place']]) { const r = await run(...args); assert.ok(r.ok, JSON.stringify(r)); }
  assert.equal(JSON.parse(fs.readFileSync(deck, 'utf8')).deck.slides.length, 2); assert.ok(!fs.existsSync(`${deck}.lock`));
}
untouched();
console.log('PASS cli edit: new, apply, untouched slides, refusals, conflicts, findings, pictures, example, on its own');
