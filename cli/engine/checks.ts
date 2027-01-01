import { getSchema } from '@tiptap/core';
import { plainText } from '../../src/editor/docUtils';
import { makeExtensions } from '../../src/editor/extensions';
import { renderTex } from '../../src/math/mathjax';
import { findArea, LAYOUT_PRESETS, layoutRoot } from '../../src/model/layout/presets';
import { toHref } from '../../src/model/linkUrl';
import { isDeadLink, linkedSlideId } from '../../src/model/slideLink';
import { tableProblems } from '../../src/model/table';
import type { Asset, Deck, PMNode, Slide, SlideElement } from '../../src/model/types';
import { layoutInfo } from '../../src/store/layout';

/** Something worth a look. `error` = broken or unreadable, `warning` = probably wrong, `info` = often on purpose. */
export interface Finding { level: 'error' | 'warning' | 'info'; code: string; message: string; fix: string; slide?: string; n?: number; el?: string; with?: string }

/** What to do about each kind of finding. */
const FIX: Record<string, string> = {
  'duplicate-id': 'Two things share an id. Open and save the deck in MathSlides, or make the copy again with an operation.',
  'unknown-layout': 'Use setLayout with one of the layouts of "mslides layouts".',
  'bad-document': 'Send the text again with setText (or setCell) as "md".',
  'bad-latex': 'Correct the LaTeX. In JSON every backslash is doubled: "$\\\\frac{a}{b}$".',
  'empty-equation': 'Write the equation or remove it.',
  'dead-link': 'Link to a slide that exists (#slide-<id> from outline), or remove the link.',
  'bad-link': 'Use https://…, http://… or #slide-<id>.',
  'bad-table': 'Every row needs as many cells as the table has columns.',
  'missing-image': 'Give the picture again with setImage, or delete the element.',
  'unknown-area': 'Use setLayout with the layout you want: it moves the content to its areas.',
  'dead-anchor': 'Its target is gone. Delete the mark, or place it again.',
  'too-wide': 'Shorten the longest word, equation or code line, or give it a wider area.',
  'shape-text-overflow': 'Shorten the text, or make the shape larger (updateElement).',
  invisible: 'Move it onto the slide (updateElement) or delete it.',
  'off-slide': 'Move or shrink it (updateElement); the slide is 1280 × 720.',
  'text-on-text': 'Move one of the two (updateElement), or put both into areas of a layout.',
  'covered-text': 'Move the object, or add it before the text so that it lies behind.',
  'partial-overlap': 'Move the text completely onto the object or completely off it.',
  distorted: 'Set w and h in the proportions of the picture.',
  'empty-part': 'Put content behind the part slide ("after": "$part-N"), or take the line out of the contents list.',
  'no-title': 'Fill the area "title".',
  dense: 'Say it in fewer words, move detail to notes, or make two slides.',
  sparse: 'Add what shows the point (picture, equation, table), take a layout for little text, or merge it with its neighbour.',
  'object-overlap': 'Look at the picture of the slide; move one of them if it is not on purpose.',
  label: 'Nothing, if the text is meant to lie there.',
  'low-resolution': 'Use a larger picture if it looks blurred.',
  'small-text': 'Make it larger if the audience has to read it.',
  orphan: 'Shorten or lengthen the text by a word if it bothers you.',
};
const SCHEMAS = { box: getSchema(makeExtensions(false)), toc: getSchema(makeExtensions(false, { toc: true })), cell: getSchema(makeExtensions(false, { cell: true })) };

type Report = (level: Finding['level'], code: string, message: string, more?: Partial<Finding>) => void;
const reporter = (out: Finding[], slide: Slide, n: number): Report => (level, code, message, more) =>
  out.push({ level, code, slide: slide.id, n, message, fix: FIX[code] ?? '', ...more });

/** The structure: ids, texts that the editor can open, equations, links, tables, pictures. */
export function checkDocuments(deck: Deck, assets: Record<string, Asset>, out: Finding[]) {
  const seen = new Set<string>();
  deck.slides.forEach((s, i) => {
    const report = reporter(out, s, i + 1);
    const own = (id: string, el?: string) => { if (seen.has(id)) report('error', 'duplicate-id', `the id ${id} is used twice`, { el }); seen.add(id); };
    const checkLink = (h: string, el: string) => {
      if (linkedSlideId(h) !== null) { if (isDeadLink(deck, h)) report('error', 'dead-link', `the link ${h} leads to a slide that does not exist`, { el }); } else if (!/^https?:\/\//i.test(h) || !toHref(h)) report('error', 'bad-link', `the link "${h.slice(0, 80)}" cannot be opened`, { el });
    };
    const checkDoc = (doc: PMNode, kind: keyof typeof SCHEMAS, el: string, where = '') => {
      try { SCHEMAS[kind].nodeFromJSON(doc).check(); } catch (e) { report('error', 'bad-document', `the editor cannot open this text${where}: ${String((e as Error).message).slice(0, 160)}`, { el }); return; }
      const walk = (n: PMNode) => {
        if (n.type === 'mathInline' || n.type === 'mathBlock') {
          const latex: string = n.attrs?.latex ?? '', r = renderTex(latex, n.type === 'mathBlock');
          if (!latex.trim()) report('warning', 'empty-equation', 'there is an equation without LaTeX', { el });
          else if ('error' in r) report('error', 'bad-latex', `${r.error}, in ${latex.slice(0, 80)}`, { el });
        }
        n.marks?.forEach((m) => { if (m.attrs?.href) checkLink(m.attrs.href, el); });
        n.content?.forEach(walk);
      };
      walk(doc);
    };
    own(s.id);
    if (s.layout && !Object.hasOwn(LAYOUT_PRESETS, s.layout.preset)) report('error', 'unknown-layout', `there is no layout "${s.layout.preset}"`);
    for (const e of s.elements) {
      own(e.id, e.id);
      if ((e.type === 'text' || e.type === 'shape') && e.doc) checkDoc(e.doc, e.type === 'text' && e.role === 'toc' ? 'toc' : 'box', e.id);
      if (e.type === 'table') { tableProblems(e).forEach((p) => report('error', 'bad-table', p, { el: e.id })); e.rows.forEach((r, y) => r.forEach((c, x) => checkDoc(c.doc, 'cell', e.id, ` (row ${y}, col ${x})`))); }
      if (e.type === 'image') { if (!assets[e.assetId]) report('error', 'missing-image', `the picture ${e.assetId} is not in the file`, { el: e.id }); if (e.link) checkLink(e.link, e.id); }
      if (e.slot && s.layout && layoutRoot(s) && !findArea(layoutRoot(s), e.slot.area)) report('error', 'unknown-area', `the layout ${s.layout.preset} has no area "${e.slot.area}"`, { el: e.id });
      if (e.anchor && !s.elements.some((x) => x.id === e.anchor!.to)) report('warning', 'dead-anchor', 'it follows an element that is gone', { el: e.id });
    }
  });
}

// ---------- what can only be seen when it is drawn ----------
type Rect = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;
interface Drawn { e: SlideElement; z: number; node: Element; box: DOMRect; ink: DOMRect[]; body: HTMLElement | null }
const SLACK = 2;

/** Where glyphs and equations are, not the box around them. */
function inkOf(node: Element): DOMRect[] {
  const out: DOMRect[] = [], walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const t = walker.currentNode;
    if (!t.textContent!.trim()) continue;
    const r = document.createRange();
    r.selectNodeContents(t);
    out.push(...[...r.getClientRects()].filter((x) => x.width > 1 && x.height > 1));
  }
  node.querySelectorAll('.math-inline svg,.math-block svg').forEach((s) => out.push(s.getBoundingClientRect()));
  return out;
}
const common = (a: Rect, b: Rect) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
const within = (a: Rect, b: Rect, slack = 4) => a.left >= b.left - slack && a.right <= b.right + slack && a.top >= b.top - slack && a.bottom <= b.bottom + slack;
const sizeOf = (rects: DOMRect[]) => rects.reduce((t, r) => t + r.width * r.height, 0) || 1;
const covered = (a: DOMRect[], b: Rect[]) => a.reduce((t, p) => t + b.reduce((u, q) => u + common(p, q), 0), 0);
const around = (rects: Rect[]): Rect => ({ left: Math.min(...rects.map((r) => r.left)), top: Math.min(...rects.map((r) => r.top)), right: Math.max(...rects.map((r) => r.right)), bottom: Math.max(...rects.map((r) => r.bottom)) });

/** Words, with two Korean, Chinese or Japanese letters as one, since they are about that wide. */
const wordsIn = (t: string) => { const cjk = t.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g)?.length ?? 0; return Math.round(cjk / 2.5) + (t.replace(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g, ' ').match(/[\p{L}\p{N}]+/gu)?.length ?? 0); };
const textOf = (e: SlideElement): string => ((e.type === 'text' || e.type === 'shape') && e.doc ? plainText(e.doc as never) : e.type === 'table' ? e.rows.flat().map((c) => plainText(c.doc as never)).join(' ') : '');

function linesOf(body: Element): string[] {
  const out: { top: number; bottom: number; text: string }[] = [], walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT), r = document.createRange();
  while (walker.nextNode()) {
    const t = walker.currentNode as Text;
    let i = 0;
    for (const ch of t.data) {
      r.setStart(t, i); r.setEnd(t, i + ch.length); i += ch.length;
      const b = r.getClientRects()[0], line = out[out.length - 1];
      if (!b?.height) continue;
      if (line && b.top < line.bottom - b.height * 0.4 && b.bottom > line.top + b.height * 0.4) line.text += ch;
      else out.push({ top: b.top, bottom: b.bottom, text: ch });
    }
  }
  return out.map((l) => l.text.trim()).filter(Boolean);
}

export function checkRendering(deck: Deck, assets: Record<string, Asset>, out: Finding[]) {
  deck.slides.forEach((s, i) => {
    const page = document.getElementById(`slide-${s.id}`)!, P = page.getBoundingClientRect(), report = reporter(out, s, i + 1), info = layoutInfo(deck, s, assets);
    for (const x of info.issues) {
      const { compact, split } = info.relief;
      const ways = ['Use fewer words, or a layout with more room (setLayout).', ...(compact ? [`setCompact ${compact === 'solves' ? 'solves it' : 'helps but is not enough'}.`] : []), ...(split ? ['splitSlide moves the rest to a new slide.'] : [])];
      report('error', 'overflow', `the content of area "${x.area}" is ${x.kind === 'too-tall' ? 'too tall' : 'too wide'}`, { fix: ways.join(' '), el: s.elements.find((e) => e.slot?.area === x.area)?.id });
    }
    info.shapes.forEach((el) => report('error', 'shape-text-overflow', 'the text does not fit in its shape', { el }));

    const generated = s.kind === 'subtitle' || s.kind === 'references';
    const next = deck.slides[i + 1];
    if (s.kind === 'subtitle' && (!next || next.kind === 'subtitle' || next.kind === 'thanks' || next.kind === 'references')) report('warning', 'empty-part', 'no slide follows this part slide');
    if (!generated && s.layout && findArea(layoutRoot(s), 'title') && !s.elements.some((e) => e.slot?.area === 'title' && textOf(e).trim())) report('warning', 'no-title', 'the slide has no title');
    const words = s.elements.reduce((n, e) => n + (e.cropped ? 0 : wordsIn(textOf(e))), 0);
    if (words > 90 && !s.kind) report('warning', 'dense', `about ${words} words on one slide`);

    const list: Drawn[] = [];
    s.elements.forEach((e, z) => {
      const node = e.cropped ? null : page.querySelector(`[data-el-id="${CSS.escape(e.id)}"]`);
      if (node) list.push({ e, z, node, box: node.getBoundingClientRect(), ink: e.type === 'text' || e.type === 'table' || e.type === 'shape' ? inkOf(node) : [], body: node.querySelector<HTMLElement>('.tb-content') });
    });
    if (!s.kind && s.layout && ['content', 'two-column', 'three-column', 'image-left', 'image-right'].includes(s.layout.preset)) {
      const rects = list.flatMap((d) => (d.ink.length ? d.ink : [d.box])), end = rects.length ? around(rects).bottom - P.top : 0;
      if (end && end < 400) report('warning', 'sparse', `the content ends ${Math.round(end)}px from the top of the slide (720px high); below it is nothing`);
    }
    for (const d of list) checkElement(d, P, info.shapes, assets, report);
    for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) checkPair(list[a], list[b], report);
  });
}

function checkElement({ e, node, box, ink, body }: Drawn, P: DOMRect, reported: string[], assets: Record<string, Asset>, report: Report) {
  const el = e.id;
  const rects = ink.length ? ink : e.type === 'line' ? [new DOMRect(P.left + Math.min(e.x1, e.x2), P.top + Math.min(e.y1, e.y2), Math.abs(e.x2 - e.x1) || 1, Math.abs(e.y2 - e.y1) || 1)] : e.type === 'text' ? [] : [box];
  if (rects.length) {
    const u = around(rects), over = Math.round(Math.max(P.left - u.left, P.top - u.top, u.right - P.right, u.bottom - P.bottom));
    if (u.right < P.left || u.left > P.right || u.bottom < P.top || u.top > P.bottom) report('warning', 'invisible', 'it lies completely outside the slide', { el });
    else if (over > SLACK) report(ink.length ? 'error' : 'info', 'off-slide', `${e.type} reaches ${over}px past the edge of the slide`, { el });
  }
  if (e.type === 'text' && body && body.scrollWidth > box.width + SLACK) report('error', 'too-wide', `the content is ${Math.round(body.scrollWidth - box.width)}px wider than its box`, { el });
  if (e.type === 'shape' && body && body.offsetHeight > box.height + SLACK && !reported.includes(el)) report('error', 'shape-text-overflow', 'the text does not fit in its shape', { el });
  const a = e.type === 'image' ? assets[e.assetId] : undefined;
  if (e.type === 'image' && a?.width && a.height) {
    const c = e.crop ?? { w: 1, h: 1 }, want = (a.width * c.w) / (a.height * c.h), got = e.w / e.h, off = Math.abs(got / want - 1), pixels = (a.width * c.w) / e.w;
    if (off > 0.02) report(off > 0.08 ? 'warning' : 'info', 'distorted', `width : height is ${got.toFixed(2)}, the picture has ${want.toFixed(2)}`, { el, ...(e.slot ? { fix: 'Give the picture again with setImage: that restores its proportions.' } : {}) });
    if (pixels < 0.8 && !a.mime.includes('svg')) report('info', 'low-resolution', `${pixels.toFixed(2)} picture pixels per slide pixel`, { el });
  }
  const small = [...node.querySelectorAll('p,td')].map((p) => parseFloat(getComputedStyle(p).fontSize)).filter((x) => x < 12);
  if (small.length) report('info', 'small-text', `text of ${Math.min(...small)}px`, { el });
  if (e.type === 'text' && body) {
    const lines = linesOf(body), last = lines[lines.length - 1];
    if (lines.length > 1 && [...last].length <= 2 && lines[lines.length - 2].length > 12) report('info', 'orphan', `the last line is only "${last}"`, { el });
  }
}

/** Overlaps. On purpose: linked marks, lines, emoji, a label inside a shape or picture. Not: text on text, text cut by an edge. */
function checkPair(A: Drawn, B: Drawn, report: Report) {
  if (A.e.anchor?.to === B.e.id || B.e.anchor?.to === A.e.id || [A, B].some((x) => x.e.type === 'line' || x.e.type === 'emoji')) return;
  const pair = { el: A.e.id, with: B.e.id };
  if (A.ink.length && B.ink.length && A.e.type !== 'shape' && B.e.type !== 'shape') {
    const f = covered(A.ink, B.ink) / Math.min(sizeOf(A.ink), sizeOf(B.ink));
    if (f > 0.04) report('error', 'text-on-text', `two texts lie on each other (${Math.round(f * 100)}% of the smaller one)`, pair);
    return;
  }
  const text = A.e.type === 'text' ? A : B.e.type === 'text' ? B : null, other = text === A ? B : A;
  if (!text) {
    const f = common(A.box, B.box) / Math.min(sizeOf([A.box]), sizeOf([B.box]));
    if (f > 0.02 && f < 0.9 && A.e.type !== 'shape' && B.e.type !== 'shape') report('info', 'object-overlap', `${A.e.type} and ${B.e.type} overlap by ${Math.round(f * 100)}%`, pair);
    return;
  }
  if (!text.ink.length) return;
  const f = covered(text.ink, [other.box]) / sizeOf(text.ink), at = { el: text.e.id, with: other.e.id };
  if (f < 0.03) return;
  const fill = other.e.type === 'shape' ? other.e.fill : '', hollow = other.e.type === 'shape' && !fill, translucent = !!fill && /^#[\da-f]{8}$/i.test(fill);
  if (other.z > text.z && !hollow && !translucent && f > 0.1) report('warning', 'covered-text', `${other.e.type} lies over ${Math.round(f * 100)}% of the text`, at);
  else if (hollow || text.ink.every((r) => within(r, other.box))) report('info', 'label', `text on a ${other.e.type}`, at);
  else report('warning', 'partial-overlap', `the text runs over the edge of a ${other.e.type}`, at);
}
