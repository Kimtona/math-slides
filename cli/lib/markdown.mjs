/**
 * Markdown of a text box <-> the document MathSlides stores (ProseMirror JSON). The syntax is listed in docs/ai/FORMAT_SPEC.md.
 * docToMd gives Markdown only when mdToDoc makes exactly the same document out of it; otherwise the text stays JSON.
 */
export class MarkdownError extends Error {
  constructor(message, fix, line) { super(message); Object.assign(this, { fix, line }); }
}
const fail = (message, fix, line) => { throw new MarkdownError(message, fix, line); };

const THEOREMS = ['block', 'theorem', 'definition', 'lemma', 'proposition', 'example', 'remark'];
const STYLE_KEYS = { color: 'color', size: 'fontSize', font: 'fontFamily' };
const COLOR = /^(#[\da-f]{6}([\da-f]{2})?|rgba?\([\d., %]+\))$/i; // pasted texts have rgb(…)
const paragraph = (content, attrs) => ({ type: 'paragraph', ...(attrs ? { attrs } : {}), ...(content.length ? { content } : {}) });

export function mdToDoc(md, { cell = false } = {}) {
  const text = String(md);
  // "\frac" with a single backslash is a form feed and "rac" in JSON.
  const lost = /[\f\v\x08]|\r(?!\n)/.exec(text);
  if (lost) fail('there is a control character where a backslash was meant', 'Double every backslash in JSON: "\\\\frac", "\\\\beta", "\\\\rho".', text.slice(0, lost.index).split('\n').length);
  const lines = text.replace(/\r\n/g, '\n').split('\n').map((s, i) => ({ s, n: i + 1 }));
  const torn = lines.find(({ s }, i) => (s.replace(/\\./g, '').split('$').length % 2 === 0) && AFTER_N.test(lines[i + 1]?.s ?? ''));
  if (torn) fail(LOST, DOUBLE, torn.n);
  const content = blocks(lines, cell);
  return { type: 'doc', content: content.length ? content : [paragraph([])] };
}

const LOST = 'an equation has lost a backslash (a tab or line break where \\t… or \\n… was meant)', DOUBLE = 'Double every backslash in JSON: "\\\\theta", "\\\\nabla", "\\\\nu".';
/** What is left of LaTeX commands that begin with \n when the backslash was not doubled. */
const AFTER_N = /^(abla|eq|u|ot|i|e|ewline|leq|geq|mid|less|otin|exists|earrow|warrow)\b/;
function latexOf(source, line) {
  if (source.includes('\t') || source.split('\n').slice(1).some((l) => AFTER_N.test(l))) fail(LOST, DOUBLE, line);
  return source.trim();
}

// ---------- Markdown -> document ----------
/** Blocks out of lines { s: text, n: line number }. */
function blocks(lines, cell) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const { s, n } = lines[i], t = s.trim();
    if (!t) continue;
    if (!cell) {
      /** Lines up to the closing one; `i` is left on it. */
      const until = (closes, open) => {
        const from = i + 1;
        for (i = from; i < lines.length; i++) if (closes(lines[i].s.trim())) return lines.slice(from, i);
        return fail(`${open} is not closed`, `Put ${open.startsWith(':::') ? ':::' : open.slice(0, 3)} on a line of its own at the end.`, n);
      };
      if (t.startsWith('$$')) {
        if (t.length > 3 && t.endsWith('$$')) { out.push({ type: 'mathBlock', attrs: { latex: latexOf(t.slice(2, -2), n) } }); continue; }
        const inner = until((x) => x.endsWith('$$'), '$$'), end = lines[i].s.trim().slice(0, -2);
        out.push({ type: 'mathBlock', attrs: { latex: latexOf([t.slice(2), ...inner.map((l) => l.s), end].join('\n'), n) } });
        continue;
      }
      let m = /^```(\S*)$/.exec(t);
      if (m) {
        const code = until((x) => x === '```', '```').map((l) => l.s).join('\n');
        out.push({ type: 'codeBlock', ...(m[1] ? { attrs: { language: m[1] } } : {}), ...(code ? { content: [{ type: 'text', text: code }] } : {}) });
        continue;
      }
      m = /^:::\s*(\w+)\s*(.*)$/.exec(t);
      if (m) {
        const [, name, rest] = m;
        if (name !== 'callout' && !THEOREMS.includes(name)) fail(`there is no block :::${name}`, `Use :::callout, ${THEOREMS.map((x) => `:::${x}`).join(', ')}.`, n);
        let depth = 1;
        const inner = blocks(until((x) => { if (/^:::\s*\w/.test(x)) depth++; else if (x === ':::') depth--; return !depth; }, `:::${name}`), false);
        const content = inner.length ? inner : [paragraph([])];
        out.push(name === 'callout' ? { type: 'callout', attrs: { icon: rest || '💡' }, content } : { type: 'academicBlock', attrs: { type: name, ...(rest ? { title: rest } : {}) }, content });
        continue;
      }
      if (t.startsWith('>')) {
        const quoted = [];
        for (; i < lines.length && lines[i].s.trim().startsWith('>'); i++) quoted.push({ ...lines[i], s: lines[i].s.replace(/^\s*> ?/, '') });
        i--;
        out.push({ type: 'blockquote', content: blocks(quoted, false) });
        continue;
      }
      m = /^[-*] \[([ xX])\] (.*)$/.exec(t);
      if (m) { out.push({ type: 'todoItem', attrs: { checked: m[1] !== ' ' }, content: inline(m[2], n) }); continue; }
      if (ITEM.test(t)) {
        const indent = s.search(/\S/), list = [];
        const belongs = ({ s: x }) => { const d = x.search(/\S/); return d > indent || (d === indent && ITEM.test(x.trim()) && !/^\s*[-*] \[[ xX]\] /.test(x)); };
        for (; i < lines.length && lines[i].s.trim() && belongs(lines[i]); i++) list.push({ ...lines[i], s: lines[i].s.slice(indent) });
        i--;
        out.push(...lists(list));
        continue;
      }
      if (/^#{1,6} /.test(t)) fail('there are no # headings in a text', 'Put titles into the area "title" and headings into "a-heading", "b-heading"; or write a **bold** line. For the sign itself write \\#.', n);
      if (/^!\[[^\]]*\]\(/.test(t)) fail('pictures are not written in Markdown', 'Give the area a block {"image": "file.png", "caption": "…"}.', n);
      if (/^\|.*\|$/.test(t)) fail('tables are not written in Markdown', 'Give the area a block {"table": {"rows": [["A", "B"], ["1", "2"]]}}.', n);
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) fail('there are no --- dividers in a text', 'Leave it out, or use two areas.', n);
    }
    let text = t; // a backslash at the end of a line breaks the line inside the paragraph
    while (/(^|[^\\])(\\\\)*\\$/.test(text) && i + 1 < lines.length) text = `${text.slice(0, -1)}\n${lines[++i].s.trim()}`;
    if (text === '{empty}') { out.push(paragraph([])); continue; }
    const size = cell ? null : /^\{size=([\d.]+)\} ?/.exec(text);
    out.push(paragraph(inline(size ? text.slice(size[0].length) : text, n), size ? { fontSize: Number(size[1]) } : undefined));
  }
  return out;
}

const ITEM = /^([-*] |\d+\. )/;
function lists(lines) {
  const out = [];
  let list = null;
  for (let i = 0; i < lines.length; i++) {
    const { s, n } = lines[i], [, , number, text] = /^([-*]|(\d+)\.) (.*)$/.exec(s), type = number ? 'orderedList' : 'bulletList', sub = [];
    while (i + 1 < lines.length && /^\s/.test(lines[i + 1].s)) sub.push(lines[++i]);
    const pad = Math.min(...sub.map((l) => l.s.search(/\S/)));
    const first = text.trim() ? blocks([{ s: text, n }], false)[0] : paragraph([]);
    if (first.type !== 'paragraph') fail('a list item starts with a line of text', 'Put the equation or block on the next line, three spaces further in.', n);
    if (list?.type !== type) { list = { type, ...(number ? { attrs: { start: Number(number) } } : {}), content: [] }; out.push(list); }
    list.content.push({ type: 'listItem', content: [first, ...blocks(sub.map((l) => ({ ...l, s: l.s.slice(pad) })), false)] });
  }
  return out;
}

/** Place of the closing `end` from `i` on, skipping escapes, equations and code; -1 = none. */
function closing(s, i, end) {
  for (let k = i; k < s.length; k++) {
    if (s[k] === '\\') { k++; continue; }
    if (s.startsWith(end, k)) {
      if (end === '*' && s[k + 1] === '*') { const e = closing(s, k + 2, '**'); if (e > 0) { k = e + 1; continue; } }
      return k;
    }
    const other = end !== '$' && (s[k] === '$' ? closing(s, k + 1, '$') : s[k] === '`' ? s.indexOf('`', k + 1) : -1);
    if (other > 0) k = other;
  }
  return -1;
}
function closingBracket(s, i) {
  for (let k = i, depth = 1; k < s.length; k++) {
    if (s[k] === '\\') k++;
    else if (s[k] === '$') { const e = closing(s, k + 1, '$'); if (e > 0) k = e; } else if (s[k] === '[') depth++;
    else if (s[k] === ']' && --depth === 0) return k;
  }
  return -1;
}

const TOGGLES = { '**': 'bold', '~~': 'strike', '++': 'underline' };
function inline(s, line, marks = []) {
  const out = [];
  let buffer = '';
  const marked = marks.length ? { marks } : {};
  const flush = () => { if (buffer) out.push({ type: 'text', text: buffer, ...marked }); buffer = ''; };
  const wrap = (inner, ...more) => { flush(); out.push(...inline(inner, line, [...marks, ...more])); };
  const html = /<\/?(br|b|i|u|em|strong|sub|sup|span|p)\b[^>]*>/i.exec(s);
  if (html) fail(`HTML (${html[0]}) is not read`, 'Use **bold**, *italic*, ++underline++, $x_1$, and \\ at the end of a line for a line break.', line);
  for (let i = 0; i < s.length; i++) {
    const c = s[i], two = s.slice(i, i + 2);
    let e, m;
    if (s.startsWith('&#32;', i)) { buffer += ' '; i += 4; continue; }
    if (c === '\\' && i + 1 < s.length) {
      if (s[i + 1] === '(' || /^\\\[[^\]$]*\\[a-z]{2}/i.test(s.slice(i))) fail('equations are written with $, not with \\( or \\[', 'Write $x^2$ in a line and $$x^2$$ for an equation of its own.', line);
      if (/[a-z]/i.test(s[i + 1])) fail(`the LaTeX command ${/^\\[a-z]+/i.exec(s.slice(i))[0]} is outside of an equation`, 'Put the equation between $ and $. For a plain dollar sign write \\$. For a backslash write \\\\.', line);
      buffer += s[++i]; continue;
    }
    if (c === '\n') { flush(); out.push({ type: 'hardBreak', ...marked }); continue; }
    if (c === '$' && (e = closing(s, i + 1, '$')) > i + 1) { flush(); out.push({ type: 'mathInline', attrs: { latex: latexOf(s.slice(i + 1, e), line) }, ...marked }); i = e; continue; }
    if (c === '`' && (e = s.indexOf('`', i + 1)) > i + 1) { flush(); out.push({ type: 'text', text: s.slice(i + 1, e), marks: [...marks, { type: 'code' }] }); i = e; continue; }
    if (TOGGLES[two] && (e = closing(s, i + 2, two)) > i + 2) { wrap(s.slice(i + 2, e), { type: TOGGLES[two] }); i = e + 1; continue; }
    if (c === '*' && two !== '**' && (e = closing(s, i + 1, '*')) > i + 1) { wrap(s.slice(i + 1, e), { type: 'italic' }); i = e; continue; }
    if (c === '[' && (e = closingBracket(s, i + 1)) > 0) {
      const inner = s.slice(i + 1, e), rest = s.slice(e + 1);
      if ((m = /^\(([^()\s]+(?:\([^()\s]*\)[^()\s]*)*)\)/.exec(rest))) {
        if (!/^(https?:\/\/.|#slide-.)/.test(m[1])) fail(`the link "${m[1]}" cannot be opened`, 'Use https://…, #slide-<id>, or #slide-$name for a slide added in this file.', line);
        wrap(inner, { type: 'userLink', attrs: { href: m[1] } }); i = e + m[0].length; continue;
      }
      if ((m = /^\{((?:\w+=(?:"[^"]*"|[^\s}"]+)\s*)+)\}/.exec(rest))) { wrap(inner, ...styles(m[1], line)); i = e + m[0].length; continue; }
    }
    buffer += c;
  }
  flush();
  return out;
}
function styles(source, line) {
  const marks = [], style = {};
  for (const [, key, quoted, bare] of source.matchAll(/(\w+)=(?:"([^"]*)"|([^\s}"]+))/g)) {
    const value = quoted ?? bare;
    if (key !== 'hl' && !STYLE_KEYS[key]) fail(`there is no style "${key}"`, 'Use color, hl, size or font.', line);
    if ((key === 'hl' || key === 'color') && !COLOR.test(value)) fail(`"${value}" is not a color`, 'Write #rrggbb.', line);
    if (key === 'size' && !(value > 0)) fail(`"${value}" is not a size`, 'Write a number of px.', line);
    if (key === 'hl') marks.push({ type: 'highlight', attrs: { color: value } }); else style[STYLE_KEYS[key]] = key === 'size' ? Number(value) : value;
  }
  return [...marks, ...(Object.keys(style).length ? [{ type: 'textStyle', attrs: style }] : [])];
}

// ---------- document -> Markdown ----------
const cannot = (what) => { throw new MarkdownError(what); };
const set = (attrs) => Object.fromEntries(Object.entries(attrs ?? {}).filter(([, v]) => v !== null && v !== undefined));
const escaped = (t) => t.replace(/[\\$`*[\]]|~~|\+\+/g, (x) => [...x].map((c) => `\\${c}`).join('')).replace(/^#/, '\\#');
/** Line breaks inside an inline equation mean nothing to LaTeX (unless there is a comment), so they become spaces. */
const oneLine = (latex) => (latex.includes('%') ? latex : latex.replace(/\s*\n\s*/g, ' ').trim());
const MARKS = {
  userLink: (t, a) => `[${t}](${a.href})`,
  bold: (t) => `**${t}**`, italic: (t) => `*${t}*`, underline: (t) => `++${t}++`, strike: (t) => `~~${t}~~`,
  highlight: (t, a) => `[${t}]{hl=${a.color}}`,
  textStyle: (t, a) => `[${t}]{${Object.entries(a).map(([k, v]) => { const key = Object.keys(STYLE_KEYS).find((x) => STYLE_KEYS[x] === k) ?? cannot(k); return `${key}=${/[\s}"]/.test(String(v)) ? `"${v}"` : v}`; }).join(' ')}}`,
};
const OUTERMOST = [...Object.keys(MARKS), 'code'];
const usedMarks = (n) => (n.marks ?? []).filter((m) => m.type !== 'textStyle' || Object.keys(set(m.attrs)).length);

function runs(nodes) {
  let out = '';
  for (let i = 0; i < nodes.length;) {
    const n = nodes[i], outer = usedMarks(n).sort((a, b) => OUTERMOST.indexOf(a.type) - OUTERMOST.indexOf(b.type))[0];
    if (!outer) {
      if (n.type === 'text') out += escaped(n.text);
      else if (n.type === 'hardBreak') out += '\\\n';
      else if (n.type === 'mathInline') out += n.attrs?.colors ? cannot('symbols with their own color') : `$${oneLine(n.attrs?.latex ?? '')}$`;
      else cannot(n.type);
      i++;
      continue;
    }
    if (!OUTERMOST.includes(outer.type)) cannot(`mark ${outer.type}`);
    const same = (m) => JSON.stringify(m) === JSON.stringify(outer), group = [];
    for (; i < nodes.length && (nodes[i].marks ?? []).some(same); i++) group.push({ ...nodes[i], marks: nodes[i].marks.filter((m) => !same(m)) });
    if (outer.type === 'code') out += group.some((g) => g.type !== 'text' || g.text.includes('`')) ? cannot('code with a backtick') : `\`${group.map((g) => g.text).join('')}\``;
    else out += MARKS[outer.type](runs(group), set(outer.attrs));
  }
  return out;
}
function toLines(nodes) {
  return (nodes ?? []).flatMap((n) => {
    const a = set(n.attrs), only = (...known) => Object.keys(a).forEach((k) => known.includes(k) || cannot(`${n.type} with ${k}`));
    switch (n.type) {
      case 'paragraph': {
        only('fontSize');
        const text = runs(n.content ?? []).split('\n').map((l) => l.replace(/^ +| +(?=\\?$)/g, (x) => '&#32;'.repeat(x.length))).join('\n');
        return ((a.fontSize ? `{size=${a.fontSize}} ` : '') + (text || '{empty}')).split('\n');
      }
      case 'mathBlock': only('latex'); return ['$$', ...(a.latex ?? '').split('\n'), '$$'];
      case 'codeBlock': only('language'); return [`\`\`\`${a.language ?? ''}`, ...(n.content ?? []).map((c) => c.text).join('').split('\n'), '```'];
      case 'callout': only('icon'); return [`:::callout ${a.icon ?? '💡'}`, ...toLines(n.content), ':::'];
      case 'academicBlock': only('type', 'title'); return [`:::${a.type ?? 'block'}${a.title ? ` ${a.title}` : ''}`, ...toLines(n.content), ':::'];
      case 'blockquote': return toLines(n.content).map((l) => `> ${l}`);
      case 'todoItem': only('checked'); return [`- [${a.checked ? 'x' : ' '}] ${runs(n.content ?? [])}`];
      case 'bulletList': case 'orderedList':
        return (n.content ?? []).flatMap((item, i) => { const [first, ...rest] = toLines(item.content); return [(n.type === 'bulletList' ? '- ' : `${(a.start ?? 1) + i}. `) + first, ...rest.map((l) => `   ${l}`)]; });
      default: return cannot(n.type);
    }
  });
}

/** The same for documents that mean the same (absent attributes, order of marks, ids of the contents list). */
export function canonical(n) {
  const attrs = set(n.attrs);
  delete attrs.sectionId;
  if (n.type === 'mathInline' && attrs.latex) attrs.latex = oneLine(attrs.latex);
  if (n.type === 'orderedList' && attrs.start === 1) delete attrs.start;
  if (n.type === 'academicBlock' && attrs.title === '') delete attrs.title;
  const marks = usedMarks(n).map((m) => ({ type: m.type, attrs: Object.fromEntries(Object.entries(set(m.attrs)).sort()) })).sort((a, b) => (a.type < b.type ? -1 : 1));
  return { type: n.type, attrs: Object.fromEntries(Object.entries(attrs).sort()), text: n.text, marks, content: (n.content ?? []).map(canonical) };
}
export const sameDoc = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/** { md }, or { why } when Markdown cannot hold the whole text. */
export function docToMd(doc, options) {
  try {
    const lines = toLines(doc.content).join('\n'), md = lines === '{empty}' ? '' : lines;
    return sameDoc(mdToDoc(md, options), doc) ? { md } : { why: 'the text has parts that look like Markdown' };
  } catch (e) { if (e instanceof MarkdownError) return { why: e.message }; throw e; }
}
