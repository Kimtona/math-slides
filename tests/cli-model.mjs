/** `mslides` without Electron: Markdown, checks of operations files, keeping what was not touched, and saving safely. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeSchema } from '../cli/build/schema.mjs';
import { listErrors } from '../cli/lib/errors.mjs';
import { baseOf, readDeck, saveDeck, sha } from '../cli/lib/files.mjs';
import { docToMd, mdToDoc, sameDoc } from '../cli/lib/markdown.mjs';
import { mergeAssets, mergeDeck } from '../cli/lib/merge.mjs';
import { checkBases, parseOps, prepareOps } from '../cli/lib/ops.mjs';
import { checkSchema } from '../cli/lib/schema-check.mjs';
import { makeTempDir } from './tmp-utils.mjs';

const root = path.join(import.meta.dirname, '..'), dir = makeTempDir('mathslides-cli-model-');
const codes = (run) => { try { run(); } catch (e) { return listErrors(e).map((x) => { assert.ok(x.message && x.fix, `no message or fix: ${JSON.stringify(x)}`); return x.code; }); } return []; };
const errorsOf = (run) => { try { run(); } catch (e) { return listErrors(e); } return []; };

// ---------- Markdown ----------
for (const md of [
  'plain', '**bold** and *italic* and ++under++ and ~~gone~~ and `code $x$`', '**a *b* c**', 'in $x^2$ a line', '$$\n\\frac{a}{b}\n$$', '- a\n- b\n   - c\n   - d\n- e', '1. a\n2. b\n   $$\n   x\n   $$', '3. from three',
  '- [ ] open\n- [x] done', '> quoted\n> twice', '```python\nfor i in x:\n    # no heading\n\n    pass\n```', ':::callout 🎯\ntext\n:::', ':::theorem Name\n- a\n$$\nx\n$$\n:::', ':::callout 💡\n:::lemma\na\n:::\n:::',
  '[web](https://a.org/b_(c)) and [slide](#slide-abc)', '[red]{color=#c0392b} [mark]{hl=#fff3a3} [big]{size=30}', '{size=22} small', 'one\\\ntwo', '', 'a\n{empty}\nb', '\\$5 and \\*star\\* \\[a\\] \\\\', '\\# no heading', '&#32; kept', '한글 **굵게** $\\theta$ 그리고 🎉',
]) {
  const doc = mdToDoc(md), back = docToMd(doc);
  assert.ok(back.md !== undefined, `${md}: ${back.why}`);
  assert.ok(sameDoc(mdToDoc(back.md), doc), md);
}
for (const text of ['# x', '- x', '1. x', '> x', '$5 $6', '* a', '| a |', '---', ':::x', '```', '{size=2} x', '{empty}', '\\alpha', '\\(x\\)', '<br>', '  spaces  ', '[a](b)', '![a](b)', 'a\\']) { // text that looks like Markdown: comes back the same or stays JSON
  const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }, { md } = docToMd(doc);
  if (md !== undefined) assert.ok(sameDoc(mdToDoc(md), doc), `${text} became ${md}`);
}
assert.equal(docToMd({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'mathInline', attrs: { latex: 'x', colors: { src: 'x', items: [] } } }] }] }).md, undefined, 'colors of symbols are not dropped silently');
assert.equal(docToMd({ type: 'doc', content: [{ type: 'paragraph', attrs: { heading: { level: 1 } }, content: [{ type: 'text', text: 'x' }] }] }).md, undefined, 'nor are attributes Markdown does not know');
for (const [bad, line] of [['# Title', 1], ['a\n| a | b |', 2], ['![x](y.png)', 1], ['a\nb\n---', 3], ['x <br> y', 1], ['the \\alpha', 1], ['\\(x\\)', 1], ['\\[\\frac{a}{b}\\]', 1], ['$$x', 1], ['```\ncode', 1], [':::callout', 1], [':::nothing\n:::', 1], ['[a](file.html)', 1],
  ['[a]{colour=#ff0000}', 1], ['[a]{color=red}', 1], ['a $\frac{a}{b}$', 1], ['$\theta$', 1], ['a\n$x \nabla y$', 2], ['- $$x$$', 1]]) {
  assert.throws(() => mdToDoc(bad), (e) => { assert.ok(e.fix, bad); if (line) assert.equal(e.line, line, bad); return true; }, bad);
}

// ---------- operations files ----------
const text = (t) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });
const style = { fontSize: 25, color: '#111111', align: 'left', lineHeight: 1.3, fill: null };
const box = (id, t, more) => ({ id, type: 'text', x: 1, y: 2, w: 3, h: 4, doc: text(t), style, ...more });
const deck = { version: 1, id: 'deck', title: 'T', futureField: { kept: true }, slides: [
  { id: 's1', background: '#ffffff', elements: [box('e1', 'one'), { id: 't1', type: 'table', x: 0, y: 0, w: 100, h: 50, cols: [100], rows: [[{ doc: text('c') }]], style: 'minimal', headerRow: true, textStyle: style }], notes: '' },
  { id: 's2', background: '#ffffff', elements: [box('e2', 'two')], notes: 'n' }] };
const prepared = (ops, d = deck) => prepareOps(ops, dir, d);
assert.deepEqual(codes(() => parseOps('{"ops": [{"op": "setText", "md": "$\\alpha$"}]}', 'x')), ['bad-json']);
assert.match(errorsOf(() => parseOps('{"ops": [{"md": "\\alpha"}]}', 'x'))[0].fix, /doubled/);
for (const [source, code] of [['', 'bad-json'], ['{}', 'bad-operations'], ['null', 'bad-operations'], ['{"ops": []}', 'bad-operations'], ['{"ops": [{}], "bases": {}}', 'unknown-field'], ['{"ops": [{}], "base": ["x"]}', 'bad-operations'], ['{"ops": [{}], "base": {"s": 1}}', 'bad-operations']]) assert.deepEqual(codes(() => parseOps(source, 'x')), [code], source);
fs.writeFileSync(path.join(dir, 'not-a-picture.png'), 'hello');
for (const [op, code, field] of [
  [null, 'unknown-operation'], [{ op: 'setTxt' }, 'unknown-operation'], [{ op: 'toString' }, 'unknown-operation'], [{ op: 'setText', el: 'e1' }, 'missing-field'], [{ op: 'setText', el: 'e1', md: 'a', doc: text('a') }, 'missing-field'],
  [{ op: 'setText', el: 'nope', md: 'a' }, 'unknown-element', 'el'], [{ op: 'setText', el: 's1', md: 'a' }, 'unknown-element', 'el'], [{ op: 'setText', el: 'e1', md: 5 }, 'bad-value', 'md'], [{ op: 'setText', el: 'e1', md: 'a\n# b' }, 'bad-markdown', 'md'],
  [{ op: 'setText', el: 'e1', text: 'a' }, 'unknown-field', 'text'], [{ op: 'setText', el: 'e1', doc: { type: 'paragraph' } }, 'bad-value', 'doc'], [{ op: 'deleteSlide', slide: 'x' }, 'unknown-slide', 'slide'], [{ op: 'deleteSlide', slide: 2 }, 'unknown-slide', 'slide'],
  [{ op: 'setCell', el: 't1', row: -1, col: 0, md: 'a' }, 'bad-value', 'row'], [{ op: 'setCell', el: 't1', row: 0, col: 0, md: '$x$' }, 'equation-in-cell', 'md'],
  [{ op: 'addSlide', areas: { body: ['a', { md: 'b', image: 'c' }] } }, 'missing-field', 'areas.body[1]'], [{ op: 'addSlide', areas: { body: { image: 'missing.png' } } }, 'picture-not-found', 'areas.body.image'], [{ op: 'addSlide', areas: { body: { image: 'not-a-picture.png' } } }, 'bad-picture', 'areas.body.image'],
  [{ op: 'addSlide', areas: { body: { table: { rows: [['a', 'b'], ['c']] } } } }, 'bad-value', 'areas.body.table'], [{ op: 'addSlide', areas: ['a'] }, 'bad-value', 'areas'], [{ op: 'addSlide', elements: [{ type: 'table' }] }, 'bad-value', 'elements[0]'],
  [{ op: 'addSlide', elements: [{ type: 'text', x: 1, y: 1, md: 'a' }] }, 'missing-field', 'elements[0]'], [{ op: 'addSlide', elements: [{ type: 'line', x1: 0, y1: 0, x2: 1, y2: 1, stroke: 'red' }] }, 'bad-value', 'elements[0].stroke'],
  [{ op: 'updateElement', el: 'e1', set: { id: 'x' } }, 'unknown-field', 'set.id'], [{ op: 'updateElement', el: 'e1', set: { x: null } }, 'bad-value', 'set.x'], [{ op: 'updateElement', el: 'e1', set: {} }, 'bad-value', 'set'], [{ op: 'setDeck', themeColor: 'blue' }, 'bad-value', 'themeColor'],
  [{ op: 'addCitation', arxiv: 'x', title: 't', authors: ['a'], year: 2020 }, 'bad-value', 'arxiv'],
]) {
  const [e] = errorsOf(() => prepared([op]));
  assert.ok(e, JSON.stringify(op));
  assert.equal(e.code, code, JSON.stringify(op)); assert.equal(e.field, field, JSON.stringify(op)); assert.equal(e.op, 1); assert.ok(e.fix, JSON.stringify(op));
}
{ // all mistakes at once, each with its place
  const all = errorsOf(() => prepared([{ op: 'setText', el: 'e2', md: '# a' }, { op: 'setNotes', slide: 's1', notes: 'fine' }, { op: 'setNote' }]));
  assert.deepEqual(all.map((e) => [e.op, e.code, e.slide, e.el]), [[1, 'bad-markdown', 's2', 'e2'], [3, 'unknown-operation', undefined, undefined]]);
  assert.match(all[1].fix, /"setNotes"/);
  assert.match(errorsOf(() => prepared([{ op: 'deleteSlide', slide: '2' }]))[0].fix, /"s2"/, 'a slide number is answered with its id');
}
assert.deepEqual(codes(() => prepareOps([{ op: 'setText', el: 'e1', md: 'a' }], dir)), ['bad-value'], 'a new deck has nothing to change');
const guard = (base, ops, required = true) => codes(() => checkBases(base, ops, deck, baseOf, { required }));
const now = Object.fromEntries(deck.slides.map((s) => [s.id, baseOf(s)]));
assert.deepEqual(guard(now, [{ op: 'setText', el: 'e1' }, { op: 'deleteSlide', slide: 's2' }]), []);
assert.deepEqual(guard({}, [{ op: 'setText', el: 'e1' }, { op: 'deleteSlide', slide: 's2' }]), ['base-missing', 'base-missing']);
assert.deepEqual(guard({ s1: 'old' }, [{ op: 'setText', el: 'e1' }]), ['changed-since-read']);
assert.deepEqual(guard({ s1: 'old' }, [], false), ['changed-since-read'], 'a wrong base is refused even when none is required');
assert.deepEqual(guard({ gone: 'x' }, []), ['changed-since-read']);
assert.deepEqual(guard({}, [{ op: 'addSlide', after: 's1' }]), [], 'adding behind a slide does not change it');

// ---------- what was not touched keeps its JSON ----------
{
  const opened = structuredClone(deck), edited = structuredClone(deck);
  for (const d of [opened, edited]) { d.slides[0].elements[0].h = 99; d.slides[1].elements[0].h = 99; d.filledIn = true; } // what the app fills in when it opens a file
  edited.slides[1].elements[0].doc = text('new'); edited.slides[1].elements.push(box('e3', 'three'));
  const merged = mergeDeck(deck, opened, edited);
  assert.equal(JSON.stringify(merged.slides[0]), JSON.stringify(deck.slides[0]));
  assert.deepEqual(merged.slides[1].elements[0], { ...deck.slides[1].elements[0], doc: text('new') }, 'only the text is new');
  assert.deepEqual(Object.keys(merged), Object.keys(deck)); assert.deepEqual(merged.futureField, { kept: true });
  const image = (id) => ({ id: `i${id}`, type: 'image', assetId: id }), withImages = (...ids) => ({ slides: [{ elements: ids.map(image) }] });
  assert.deepEqual(Object.keys(mergeAssets({ a: 1, b: 2, unused: 3 }, { c: 4, d: 5 }, withImages('a', 'b'), withImages('a', 'c'))), ['a', 'unused', 'c'], 'a removed picture leaves the file; one that was never used stays');
}

// ---------- the schema follows the types of the app ----------
const schema = JSON.parse(fs.readFileSync(path.join(root, 'cli/data/mslides.schema.json'), 'utf8'));
assert.deepEqual(schema, JSON.parse(JSON.stringify(makeSchema(root))), 'src/model/types.ts has changed: npm run cli:data');
const file = { format: 'mathslides', version: 1, deck, assets: {} };
assert.deepEqual(checkSchema(schema, file), []);
for (const [change, at] of [[(f) => { f.deck.slides[0].elements[0].x = '1'; }, '/deck/slides/0/elements/0/x'], [(f) => { delete f.deck.slides[1].notes; }, '/deck/slides/1'], [(f) => { f.deck.slides[0].elements[1].type = 'grid'; }, '/deck/slides/0/elements/1'], [(f) => { f.format = 'x'; }, '/format']]) {
  const broken = structuredClone(file); change(broken);
  assert.equal(checkSchema(schema, broken)[0]?.path, at);
}

// ---------- saving ----------
const talk = path.join(dir, 'talk.mslides'), list = () => fs.readdirSync(dir).filter((f) => f.startsWith('talk')).sort(), write = (d) => fs.writeFileSync(talk, JSON.stringify(d));
const next = { ...file, deck: { ...deck, title: 'next' } }, code = (run) => codes(run)[0];
write(file);
const original = fs.readFileSync(talk);
{ // replaced in one step, the old file is kept, and can be put back
  fs.chmodSync(talk, 0o640);
  const saved = saveDeck(talk, next, { expected: readDeck(talk).sha });
  assert.equal(readDeck(talk).data.deck.title, 'next');
  assert.equal(path.basename(saved.backup), 'talk.backup-1.mslides');
  assert.ok(fs.readFileSync(saved.backup).equals(original), 'the backup is the old file, byte for byte');
  assert.equal(fs.statSync(talk).mode & 0o777, 0o640);
  assert.equal(path.basename(saveDeck(talk, file, { expected: readDeck(talk).sha }).backup), 'talk.backup-2.mslides', 'an earlier backup is never replaced');
  fs.copyFileSync(saved.backup, talk);
  assert.ok(fs.readFileSync(talk).equals(original)); assert.deepEqual(readDeck(talk).data, file);
  assert.deepEqual(list(), ['talk.backup-1.mslides', 'talk.backup-2.mslides', 'talk.mslides'], 'nothing else is left');
}
const clean = list(), { sha: expected } = readDeck(talk);
const untouched = (why, bytes = original) => { assert.ok(fs.readFileSync(talk).equals(bytes), why); assert.deepEqual(list(), clean, `${why}: no leftovers`); };
{ // somebody saved the file: before mslides starts to save, and at the last moment, after the backup was made
  const theirs = Buffer.from(JSON.stringify({ ...file, deck: { ...deck, title: 'theirs' } }));
  fs.writeFileSync(talk, theirs);
  assert.equal(code(() => saveDeck(talk, next, { expected })), 'changed-while-working'); untouched('changed before', theirs);
  fs.writeFileSync(talk, original);
  assert.equal(code(() => saveDeck(talk, next, { expected, beforeSwap: ({ temp, copy }) => { assert.ok(fs.existsSync(temp) && fs.existsSync(copy)); fs.writeFileSync(talk, theirs); } })), 'changed-while-working'); untouched('changed at the last moment', theirs);
  fs.writeFileSync(talk, original);
  assert.equal(code(() => saveDeck(talk, next, { expected, beforeSwap: () => fs.rmSync(talk) })), 'changed-while-working');
  assert.ok(!fs.existsSync(talk), 'a file that was deleted meanwhile does not come back'); fs.writeFileSync(talk, original); untouched('deleted');
}
{ // any failure on the way leaves the old file
  assert.equal(code(() => saveDeck(talk, next, { expected, beforeSwap: () => { throw new Error('power cut'); } })), 'cannot-write'); untouched('failure while saving');
  fs.chmodSync(talk, 0o440);
  assert.equal(code(() => saveDeck(talk, next, { expected })), 'cannot-write'); untouched('write-protected');
  fs.chmodSync(talk, 0o640);
  const locked = path.join(dir, 'locked'); fs.mkdirSync(locked); fs.writeFileSync(path.join(locked, 'a.mslides'), original); fs.chmodSync(locked, 0o555);
  assert.equal(code(() => saveDeck(path.join(locked, 'a.mslides'), next, { expected })), 'cannot-write'); assert.deepEqual(fs.readdirSync(locked), ['a.mslides']); fs.chmodSync(locked, 0o755);
  assert.equal(code(() => saveDeck(path.join(dir, 'no/folder/a.mslides'), next)), 'cannot-write');
}
{ // new files, two at a time, links
  const fresh = path.join(dir, 'fresh.mslides');
  saveDeck(fresh, file); assert.equal(sha(fs.readFileSync(fresh)), sha(JSON.stringify(file)));
  assert.equal(code(() => saveDeck(fresh, next)), 'changed-while-working', 'a file that appeared meanwhile is not replaced');
  assert.equal(code(() => saveDeck(talk, next, { expected, beforeSwap: () => saveDeck(talk, next, { expected }) })), 'locked'); untouched('two at a time');
  fs.writeFileSync(`${talk}.lock`, '999999'); saveDeck(talk, file, { expected, keep: false }); untouched('a lock of a process that is gone');
  const link = path.join(dir, 'link.mslides'); fs.symlinkSync(talk, link);
  saveDeck(link, next, { expected, keep: false });
  assert.ok(fs.lstatSync(link).isSymbolicLink()); assert.equal(readDeck(talk).data.deck.title, 'next');
}
for (const [content, expectedCode] of [['', 'not-a-deck'], ['{"format":"mathslides"', 'not-a-deck'], ['{"a":1}', 'not-a-deck'], ['null', 'not-a-deck'], ['{"format":"mathslides","version":2,"deck":{}}', 'newer-format'], ['{"format":"mathslides","version":1,"deck":{"slides":[]}}', 'not-a-deck'], ['{"format":"mathslides","version":1,"deck":{"slides":[null]}}', 'not-a-deck']]) {
  fs.writeFileSync(talk, content); assert.equal(code(() => readDeck(talk)), expectedCode, content);
}
assert.equal(code(() => readDeck(path.join(dir, 'nothing.mslides'))), 'file-not-found'); assert.equal(code(() => readDeck(dir)), 'cannot-read');
console.log('PASS cli model: Markdown, operations files, untouched JSON, schema, saving');
