/**
 * The operations file: which operations there are, which fields they take, and how Markdown and picture files in them become what
 * the engine works with (cli/engine/ops.ts). Every mistake in the file is found before anything runs, and all are reported at once.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { closest, MslidesError, MslidesErrors } from './errors.mjs';
import { MarkdownError, mdToDoc } from './markdown.mjs';

// ---------- kinds of fields ----------
// A kind is a function (value, context) -> value for the engine; it throws a Wrong for a wrong one.
class Wrong extends Error { constructor(message, fix, more = {}) { super(message); Object.assign(this, { fix, more }); } }
const wrong = (message, fix, more) => { throw new Wrong(message, fix, more); };
const kindOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `${JSON.stringify(v)}`);

const text = (v) => (typeof v === 'string' ? v : wrong(`is ${kindOf(v)}`, 'Give a text in quotes.'));
const words = (v) => (text(v).trim() ? v : wrong('is empty', 'Give it a text.'));
const flag = (v) => (typeof v === 'boolean' ? v : wrong(`is ${kindOf(v)}`, 'Give true or false.'));
const number = (v) => (Number.isFinite(v) ? v : wrong(`is ${kindOf(v)}`, 'Give a number, without quotes.'));
const positive = (v) => (number(v) > 0 ? v : wrong(`is ${v}`, 'Give a number above 0.'));
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : wrong(`is ${kindOf(v)}`, 'Give a whole number from 0.'));
const color = (v) => (typeof v === 'string' && /^#[\da-f]{6}$/i.test(v) ? v : wrong(`is ${kindOf(v)}`, 'Write a color as "#rrggbb".'));
const alphaColor = (v) => (typeof v === 'string' && /^#[\da-f]{6}([\da-f]{2})?$/i.test(v) ? v : wrong(`is ${kindOf(v)}`, 'Write a color as "#rrggbb" (or "#rrggbbaa").'));
const orNull = (kind) => (v, c) => (v === null ? null : kind(v, c));
const oneOf = (...values) => (v) => (values.includes(v) ? v : wrong(`is ${kindOf(v)}`, `Use ${values.map((x) => JSON.stringify(x)).join(', ')}.`));
const list = (kind) => (v, c) => (Array.isArray(v) ? v.map((x, i) => at(`[${i}]`, () => kind(x, c))) : wrong(`is ${kindOf(v)}`, 'Give a list: […].'));
const at = (step, run) => { try { return run(); } catch (e) { if (e instanceof Wrong) e.more.step = step + (e.more.step ?? ''); throw e; } };

const FONTS = ['NanumSquare', 'Pretendard', 'Noto Serif KR'];
const NAME = /^[\w-]+$/;
const name = (v) => (typeof v === 'string' && NAME.test(v) ? v : wrong(`is ${kindOf(v)}`, 'Use letters, digits, - and _.'));
const arxiv = (v) => (typeof v === 'string' && /^(\d{4}\.\d{4,5}|[a-z-]+(\.[A-Z]{2})?\/\d{7})$/.test(v) ? v : wrong(`is ${kindOf(v)}`, 'Write the arXiv number as "1706.03762", without version.'));
const paper = (v) => { const id = text(v).replace(/^arxiv:/, ''); arxiv(id); return id; };
const link = (v) => (typeof v === 'string' && /^(https?:\/\/.|#slide-.)/.test(v) ? v : wrong(`is ${kindOf(v)}`, 'Use "https://…", "#slide-<id>" or "#slide-$name".'));
/** A slide of the file (its id) or one added in this file ($name). */
const slide = (v, c) => {
  if (typeof v === 'string' && (v.startsWith('$') || !c.deck || c.deck.slides.some((s) => s.id === v))) return v;
  const byNumber = /^\d+$/.test(String(v)) && c.deck?.slides[Number(v) - 1];
  return wrong(`there is no slide ${kindOf(v)}`, byNumber ? `Give the id, not the number: slide ${v} is "${byNumber.id}".` : 'Run "mslides outline <file>" for the slide ids. A slide added in this file is "$name".', { code: 'unknown-slide' });
};
const element = (v, c) => {
  if (typeof v === 'string' && c.elements?.has(v)) return v;
  const isSlide = c.deck?.slides.findIndex((s) => s.id === v) ?? -1;
  return wrong(`there is no element ${kindOf(v)}`, isSlide >= 0 ? `That is the id of slide ${isSlide + 1}. "mslides show <file> ${isSlide + 1}" gives the ids of its elements.` : 'Run "mslides show <file> <slide>" for the ids of the elements.', { code: 'unknown-element' });
};
const markdown = (options) => (v, c) => {
  try { return check(mdToDoc(text(v), options), options); } catch (e) {
    if (e instanceof MarkdownError) wrong(e.message, e.fix, { code: 'bad-markdown', line: e.line });
    throw e;
  }
};
const check = (doc, options) => (options?.cell && /"type":"mathInline"/.test(JSON.stringify(doc))
  ? wrong('has an equation, and table cells cannot hold equations', 'Write O(n²), √d or θ with Unicode letters, or put the equation next to the table. For a dollar sign write \\$.', { code: 'equation-in-cell' }) : doc);
const md = markdown(), cellMd = markdown({ cell: true });
const document = (v) => (v?.type === 'doc' && Array.isArray(v.content) ? v : wrong(`is ${kindOf(v)}`, 'Give the "doc" that show printed, with its texts changed; or use "md".'));

const PICTURES = [
  ['image/png', (b) => b.subarray(0, 4).toString('latin1') === '\x89PNG'], ['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8],
  ['image/gif', (b) => b.subarray(0, 4).toString('latin1') === 'GIF8'], ['image/webp', (b) => b.subarray(8, 12).toString('latin1') === 'WEBP'],
  ['image/svg+xml', (b) => /<svg[\s>]/.test(b.subarray(0, 4000).toString('utf8'))],
];
/** Reads a picture file; the same picture is stored once. */
const picture = (v, c) => {
  const file = path.resolve(c.dir, words(v));
  let bytes;
  try { bytes = readFileSync(file); } catch { wrong(`there is no picture ${v}`, `Paths are relative to the operations file; this one means ${file}.`, { code: 'picture-not-found' }); }
  const mime = PICTURES.find(([, is]) => is(bytes))?.[0] ?? wrong(`${v} is not a picture MathSlides can show`, 'Use PNG, JPEG, WebP, GIF or SVG.', { code: 'bad-picture' });
  const id = createHash('sha256').update(bytes).digest('hex').slice(0, 10);
  c.assets[id] = { id, mime, dataUrl: `data:${mime};base64,${bytes.toString('base64')}`, width: 0, height: 0 };
  c.from[id] = v;
  return id;
};

/** An object with known fields; `!` after a name = required. */
const object = (fields, { oneIn, what = 'field' } = {}) => (v, c) => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) wrong(`is ${kindOf(v)}`, 'Give an object: {…}.');
  const known = Object.fromEntries(Object.entries(fields).map(([k, kind]) => [k.replace('!', ''), kind]));
  const out = {};
  for (const k of Object.keys(v)) {
    if (!Object.hasOwn(known, k)) { const near = closest(k, Object.keys(known)); wrong(`there is no ${what} "${k}"`, `${near ? `Did you mean "${near}"? ` : ''}Possible: ${Object.keys(known).join(', ')}.`, { code: 'unknown-field', step: `.${k}` }); }
  }
  for (const k of Object.keys(fields)) if (k.endsWith('!') && !Object.hasOwn(v, k.slice(0, -1))) wrong(`"${k.slice(0, -1)}" is missing`, `Needed: ${Object.keys(fields).filter((x) => x.endsWith('!')).map((x) => x.slice(0, -1)).join(', ')}.`, { code: 'missing-field' });
  if (oneIn && oneIn.filter((k) => Object.hasOwn(v, k)).length !== 1) wrong(`needs one of ${oneIn.map((k) => `"${k}"`).join(', ')}`, 'Give exactly one of them.', { code: 'missing-field' });
  for (const [k, x] of Object.entries(v)) out[k] = at(`.${k}`, () => known[k](x, c));
  if (out.md) { out.doc = out.md; delete out.md; }
  return out;
};

// ---------- blocks and free elements ----------
const share = (v) => (number(v) >= 0 && v <= 1 ? v : wrong(`is ${v}`, 'Give a part of the picture from 0 to 1.'));
const crop = object({ 'x!': share, 'y!': share, 'w!': share, 'h!': share });
const table = (v, c) => {
  const t = object({ 'rows!': list(list(cellMd)), header: flag })(v, c), widths = t.rows.map((r) => r.length);
  if (!widths.length || !widths[0]) wrong('has no cells', 'Give "rows": [["A", "B"], ["1", "2"]].');
  const odd = widths.findIndex((w) => w !== widths[0]);
  if (odd > 0) wrong(`row ${odd} has ${widths[odd]} cells, the first row has ${widths[0]}`, 'Give every row the same number of cells; "" is an empty one.');
  return t;
};
const blockFields = { md, doc: document, image: picture, table, caption: words, link, crop };
const block = (v, c) => {
  if (typeof v === 'string') return { doc: md(v, c) };
  const b = object(blockFields, { oneIn: ['md', 'doc', 'image', 'table'] })(v, c);
  if (!b.image) for (const k of ['link', 'crop']) if (b[k]) wrong(`"${k}" is for pictures`, k === 'link' ? 'In a text write [words](https://…).' : 'Leave it out.', { step: `.${k}` });
  return b;
};
const areas = (v, c) => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) wrong(`is ${kindOf(v)}`, 'Give {"title": "…", "body": "…"}.');
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, at(`.${k}`, () => (Array.isArray(x) ? list(block)(x, c) : [block(x, c)]))]));
};
const ratios = (v, c) => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) wrong(`is ${kindOf(v)}`, 'Give {"columns": [60, 40]}.');
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, at(`.${k}`, () => { if (!['columns', 'rows'].includes(k)) wrong(`there is no "${k}"`, 'Use "columns", or "rows" in two-row.'); return list(positive)(x, c); })]));
};
const style = object({ fontSize: positive, color: alphaColor, align: oneOf('left', 'center', 'right'), lineHeight: positive, fill: orNull(alphaColor), fontWeight: positive, paraGap: number, fontFamily: oneOf(...FONTS) }, { what: 'style' });
const box = { x: number, y: number, w: positive };
const paint = { fill: orNull(alphaColor), stroke: orNull(alphaColor), strokeWidth: positive, radius: number, shaft: share, head: share, textStyle: style };
const pen = { stroke: alphaColor, strokeWidth: positive, arrowStart: flag, arrowEnd: flag, dashed: flag };
const ends = { x1: number, y1: number, x2: number, y2: number };
const needed = (fields) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [`${k}!`, v]));
const type = text;
const ELEMENTS = {
  text: object({ type, ...needed(box), md, doc: document, style, borderColor: alphaColor, caption: words }, { oneIn: ['md', 'doc'] }),
  shape: object({ type, 'shape!': oneOf('rect', 'roundRect', 'ellipse', 'blockArrow'), ...needed({ ...box, h: positive }), md, doc: document, ...paint, caption: words }),
  line: object({ type, ...needed(ends), ...pen, caption: words }),
  image: object({ type, 'image!': picture, ...needed(box), h: positive, crop, link, radius: number, borderColor: alphaColor, caption: words }),
  emoji: object({ type, 'emoji!': words, 'x!': number, 'y!': number, w: positive, caption: words }),
};
const freeElement = (v, c) => {
  const make = typeof v === 'object' && v && Object.hasOwn(ELEMENTS, v.type) && ELEMENTS[v.type];
  return make ? make(v, c) : wrong(`has the type ${kindOf(v?.type)}`, `Give "type": ${Object.keys(ELEMENTS).map((k) => `"${k}"`).join(', ')}. Tables stand in areas of a layout.`);
};
/** What updateElement may change, per type of element; null takes an optional field away. */
const CHANGES = {
  text: { ...box, style, borderColor: orNull(alphaColor) },
  shape: { ...box, h: positive, shape: oneOf('rect', 'roundRect', 'ellipse', 'blockArrow'), ...paint },
  line: { ...ends, ...pen },
  image: { ...box, h: positive, crop: orNull(crop), link: orNull(link), radius: orNull(number), borderColor: orNull(alphaColor) },
  emoji: { x: number, y: number, w: positive, h: positive, emoji: words },
  table: { x: number, y: number, headerRow: flag, borderColor: orNull(color), textStyle: object({ fontSize: positive, color: alphaColor, lineHeight: positive }) },
};
const changes = (v, c, op) => { const t = c.elements?.get(op.el)?.type; const out = object(CHANGES[t] ?? {}, { what: `field of a ${t}` })(v, c); return Object.keys(out).length ? out : wrong('is empty', 'Name at least one field to change.'); };

// ---------- operations ----------
const content = { md, doc: document };
export const OPERATIONS = {
  setDeck: { title: words, themeColor: color, fontFamily: oneOf(...FONTS) },
  addCitation: { 'arxiv!': arxiv, 'title!': words, 'authors!': list(words), 'year!': count },
  addSlide: { layout: text, areas, name, after: slide, notes: text, citations: list(paper), elements: list(freeElement), ratios },
  setLayout: { 'slide!': slide, 'layout!': text },
  setCompact: { 'slide!': slide, on: flag },
  splitSlide: { 'slide!': slide },
  setRatios: { 'slide!': slide, 'ratios!': orNull(ratios) },
  setNotes: { 'slide!': slide, 'notes!': text },
  setCitations: { 'slide!': slide, 'citations!': list(paper) },
  moveSlide: { 'slide!': slide, after: slide },
  deleteSlide: { 'slide!': slide },
  setText: { 'el!': element, ...content },
  replaceText: { 'el!': element, 'find!': words, 'with!': text, all: flag },
  setCell: { 'el!': element, 'row!': count, 'col!': count, md: cellMd, doc: document },
  insertRow: { 'el!': element, 'at!': count, 'cells!': list(cellMd) },
  insertColumn: { 'el!': element, 'at!': count, 'cells!': list(cellMd) },
  deleteRow: { 'el!': element, 'at!': count },
  deleteColumn: { 'el!': element, 'at!': count },
  setImage: { 'el!': element, 'image!': picture },
  setCaption: { 'el!': element, 'caption!': orNull(text) },
  addBlock: { 'slide!': slide, 'area!': text, 'block!': block },
  addElement: { 'slide!': slide, 'element!': freeElement },
  updateElement: { 'el!': element, 'set!': changes },
  deleteElement: { 'el!': element },
};
const NEEDS_TEXT = ['setText', 'setCell'];

/** Parses the text of an operations file: { base, ops }. */
export function parseOps(source, name) {
  let data;
  try { data = JSON.parse(source.replace(/^\uFEFF/, '')); } catch (e) {
    const pos = Number(/position (\d+)/.exec(e.message)?.[1]), before = Number.isFinite(pos) ? source.slice(0, pos) : '', escape = /escape/i.test(e.message);
    throw new MslidesError('bad-json', `${name} is not valid JSON: ${e.message.replace(/ \(line.*$/, '')}${before ? `, line ${before.split('\n').length}, near ${JSON.stringify(source.slice(Math.max(0, pos - 25), pos + 15))}` : ''}`,
      escape ? 'In JSON every backslash of LaTeX is doubled: "$\\\\alpha$".' : 'Check quotes, commas and brackets there. Line breaks inside a text are written \\n.');
  }
  if (Array.isArray(data)) data = { ops: data };
  if (typeof data !== 'object' || data === null || !Array.isArray(data.ops)) throw new MslidesError('bad-operations', `${name} has no list "ops"`, 'Write {"base": {"<slide id>": "<base>"}, "ops": [{"op": "…"}]}.');
  const extra = Object.keys(data).find((k) => !['base', 'ops'].includes(k));
  if (extra) throw new MslidesError('unknown-field', `${name} has a field "${extra}"`, 'Only "base" and "ops" stand at the top.');
  if (!data.ops.length) throw new MslidesError('bad-operations', `${name} has no operations`, 'Put at least one operation into "ops".');
  const base = data.base ?? {};
  if (typeof base !== 'object' || Array.isArray(base) || Object.values(base).some((v) => typeof v !== 'string')) throw new MslidesError('bad-operations', '"base" is not an object of texts', 'Write "base": {"<slide id>": "<base from show>"}.');
  return { base, ops: data.ops };
}

/** Checks all operations and prepares them for the engine. `deck` = the deck they are for (absent = a new one). */
export function prepareOps(ops, dir, deck) {
  const c = { dir, deck, elements: deck && new Map(deck.slides.flatMap((s) => s.elements.map((e) => [e.id, e]))), assets: {}, from: {} }, errors = [];
  const owner = (el) => deck?.slides.find((s) => s.elements.some((e) => e.id === el))?.id;
  const ready = ops.map((o, i) => {
    const where = { op: i + 1, ...(typeof o?.op === 'string' ? { operation: o.op } : {}) };
    if (!o || typeof o !== 'object' || !Object.hasOwn(OPERATIONS, o.op)) {
      const near = typeof o?.op === 'string' && closest(o.op, Object.keys(OPERATIONS));
      errors.push(new MslidesError('unknown-operation', `there is no operation ${kindOf(o?.op ?? null)}`, `${near ? `Did you mean "${near}"? ` : ''}Possible: ${Object.keys(OPERATIONS).join(', ')}.`, where));
      return null;
    }
    const { op, ...rest } = o;
    const fields = Object.fromEntries(Object.entries(OPERATIONS[op]).map(([k, kind]) => [k, (v) => kind(v, c, o)]));
    try {
      if (!deck && rest.el !== undefined) wrong('a new deck has no elements to change yet', 'Write the content directly into addSlide, or make the deck first and then use apply.', { step: '.el' });
      return { op, ...object(fields, { oneIn: NEEDS_TEXT.includes(op) ? ['md', 'doc'] : undefined })(rest, c) };
    } catch (e) {
      if (!(e instanceof Wrong)) throw e;
      const { step, line, code = 'bad-value' } = e.more, field = step?.replace(/^\./, ''), id = owner(o.el) ?? (deck?.slides.some((s) => s.id === o.slide) ? o.slide : undefined);
      errors.push(new MslidesError(code, field && /^(is|has|needs) /.test(e.message) ? `"${field}" ${e.message}` : e.message, e.fix, { ...where, ...(field ? { field } : {}), ...(line ? { line } : {}), ...(id ? { slide: id } : {}), ...(c.elements?.has(o.el) ? { el: o.el } : {}) }));
      return null;
    }
  });
  if (errors.length) throw new MslidesErrors(errors);
  return { ops: ready, assets: c.assets, from: c.from };
}

/** Refuses to change a slide that is not as it was when the caller read it. */
export function checkBases(base, ops, deck, baseOf, { required }) {
  const number = new Map(deck.slides.map((s, i) => [s.id, i + 1])), owner = new Map(deck.slides.flatMap((s) => s.elements.map((e) => [e.id, s.id]))), errors = [];
  for (const [id, was] of Object.entries(base)) {
    const s = deck.slides.find((x) => x.id === id), now = s && baseOf(s);
    if (!s) errors.push(new MslidesError('changed-since-read', `slide ${id} of "base" is not in the deck any more`, 'Run "mslides outline <file>" and read the slides again.', { slide: id }));
    else if (now !== was) errors.push(new MslidesError('changed-since-read', `the slide was changed since it was read (base ${was}, now ${now})`, `Run "mslides show <file> ${number.get(id)}" and repeat the edit on what it says now.`, { slide: id, n: number.get(id) }));
  }
  if (required) {
    const touched = new Set(ops.flatMap((o) => [o.slide, owner.get(o.el)]).filter((id) => number.has(id)));
    for (const id of touched) if (!Object.hasOwn(base, id)) errors.push(new MslidesError('base-missing', 'an operation changes this slide, but "base" does not name it', `Run "mslides show <file> ${number.get(id)}", then add "base": {"${id}": "<its base>"} to the operations file.`, { slide: id, n: number.get(id) }));
  }
  if (errors.length) throw new MslidesErrors(errors);
}
