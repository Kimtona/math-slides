import type { ID, LayoutId, PMNode, Slide, SlideElement, TextElement } from '../types';
import { uid } from '../defaults';
import { plainText } from '../../editor/docUtils';
import { anchorAt, followTargets, frameOf, type RowEdges } from '../anchor';
import { boxOf } from '../geometry';
import { layoutSlide, type LayoutContext } from './engine';
import { applyPreset } from './remap';
import { blocksIn } from './drop';
import { isSlotted } from './presets';

/**
 * Continues a slide whose content does not fit on a new one: as much as fits stays, in reading order, and the rest moves on under the same
 * title. Only between things that can stand apart: paragraphs, list items, lines of code, pictures, tables. A picture keeps its caption and
 * the marks on it, a heading its text, an equation the line that introduces it and the "where ..." after it. Pure, no DOM and no store.
 */

/** Areas read one after the other … */
const STACKED: Partial<Record<LayoutId, string[]>> = {
  content: ['body'], figure: ['body', 'media'], equation: ['lead', 'equation', 'body'], code: ['lead', 'code', 'body'], result: ['media', 'body'], 'two-row': ['a', 'b'],
};
/** … and areas side by side, which overflow and continue independently; `after` = what follows all of them. */
const BESIDE: Partial<Record<LayoutId, { columns: string[]; after?: string }>> = {
  'two-column': { columns: ['a', 'b'] }, 'three-column': { columns: ['a', 'b', 'c'] }, compare: { columns: ['a', 'b'], after: 'body' },
  'image-left': { columns: ['media', 'body'] }, 'image-right': { columns: ['body', 'media'] },
};

/** The smallest thing that can move on. `from` = top-level node of the text it is part of (list items and code lines come from the same one). */
interface Unit { el: SlideElement; node?: PMNode; from?: number; index?: number; line?: string }

const isList = (n: PMNode) => n.type === 'bulletList' || n.type === 'orderedList';
const codeText = (n: PMNode) => (n.content ?? []).map((c) => c.text ?? '').join('');

function unitsOf(el: SlideElement): Unit[] {
  if (el.type !== 'text' || el.role) return [{ el }];
  return (el.doc.content ?? []).flatMap((node, from): Unit[] =>
    isList(node) ? (node.content ?? []).map((item, index) => ({ el, node: item, from, index }))
      : node.type === 'codeBlock' ? codeText(node).split('\n').map((line, index) => ({ el, node, from, index, line }))
      : [{ el, node, from }]);
}

/** The text made of some of its units. */
function docOf(el: TextElement, units: Unit[]): PMNode {
  const content: PMNode[] = [];
  for (let i = 0; i < units.length;) {
    const { from, index, node, line } = units[i], source = el.doc.content![from!];
    let j = i + 1;
    while (j < units.length && units[j].from === from) j++;
    if (isList(source)) content.push({ ...source, ...(source.type === 'orderedList' ? { attrs: { ...source.attrs, start: (source.attrs?.start ?? 1) + index! } } : {}), content: units.slice(i, j).map((u) => u.node!) });
    else if (line !== undefined) { const text = units.slice(i, j).map((u) => u.line).join('\n'); content.push({ ...source, content: text ? [{ type: 'text', text }] : [] }); }
    else content.push(node!);
    i = j;
  }
  return { ...el.doc, content };
}

const EXPLAINS = /^\s*(여기서|이때|단[,\s]|where\b|here\b|with\b)/i;
/** Whether `a` must stay on the same slide as what comes right after it. */
function staysWith(a: Unit, b: Unit): boolean {
  const n = a.node, m = b.node;
  if (!n || a.line !== undefined) return false;
  if (n.type === 'mathBlock') return !!m && m.type === 'paragraph' && EXPLAINS.test(plainText(m));
  if (n.type !== 'paragraph') return false;
  const text = plainText(n).trim(), level = n.attrs?.heading?.level;
  return !!text && ((level && level < 4) || m?.type === 'mathBlock' || /[:：]$/.test(text));
}

const copyOf = (e: SlideElement): SlideElement => ({ ...e, id: uid() });

/** "Title" → "Title (계속)" / "Title (cont.)", once. */
function continued(e: SlideElement): SlideElement {
  if (e.type !== 'text') return copyOf(e);
  const text = plainText(e.doc), add = /[가-힣]/.test(text) ? ' (계속)' : ' (cont.)', nodes = e.doc.content ?? [], last = nodes[nodes.length - 1];
  if (!text.trim() || text.trimEnd().endsWith(add.trim()) || last?.type !== 'paragraph') return copyOf(e);
  const marks = [...(last.content ?? [])].reverse().find((n) => n.type === 'text')?.marks;
  return { ...copyOf(e), doc: { ...e.doc, content: [...nodes.slice(0, -1), { ...last, content: [...(last.content ?? []), { type: 'text', text: add, ...(marks ? { marks } : {}) }] }] } } as SlideElement;
}

/** A layout without its main thing looks empty: such a part takes the layout that suits what it has. */
function suited(slide: Slide, ctx: LayoutContext): Slide {
  const p = slide.layout!.preset, has = (a: string) => blocksIn(slide, a).length > 0;
  const to: LayoutId = (p === 'image-left' || p === 'image-right') && has('media') && !has('body') ? 'figure'
    : ((p === 'image-left' || p === 'image-right' || p === 'figure' || p === 'result') && !has('media')) || (p === 'equation' && !has('equation')) || (p === 'code' && !has('code'))
      || (p === 'two-row' && has('a') !== has('b')) ? 'content' : p;
  return to === p ? slide : applyPreset(slide, to, ctx.tokens?.color);
}

export const canSplit = (slide: Slide) => !!slide.layout && !slide.kind && !!(STACKED[slide.layout.preset] || BESIDE[slide.layout.preset]);

/** The slide and the ones that continue it, or null when nothing can move on. */
export function splitSlide(slide: Slide, ctx: LayoutContext, rows: RowEdges, depth = 0): Slide[] | null {
  if (!canSplit(slide)) return null;
  const tall = layoutSlide(slide, ctx).issues.filter((i) => i.kind === 'too-tall').map((i) => i.area);
  if (!tall.length) return null;
  const parts = splitOnce(slide, tall, ctx, rows);
  if (!parts) return null;
  const more = depth < 12 ? splitSlide(parts[1], ctx, rows, depth + 1) : null;
  return [parts[0], ...(more ?? [parts[1]])];
}

function splitOnce(slide: Slide, tall: string[], ctx: LayoutContext, rows: RowEdges): [Slide, Slide] | null {
  const preset = slide.layout!.preset, beside = BESIDE[preset];
  const inAreas = (areas: string[]) => areas.flatMap((a) => blocksIn(slide, a).flatMap(unitsOf));
  /** The slide with these units taken away, laid out; `check` = areas that have to fit now. */
  const fits = (away: Unit[], check?: string[]) => {
    const issues = layoutSlide(suited(take(slide, away, false), ctx), ctx).issues.filter((i) => i.kind === 'too-tall');
    return !issues.some((i) => !check || check.includes(i.area));
  };
  /** As many units as fit; at least one stays and one goes. */
  const tail = (units: Unit[], away: Unit[], check?: string[]): Unit[] => {
    if (units.length < 2) return [];
    const all = units.map((_, k) => k).slice(1), good = all.filter((k) => !staysWith(units[k - 1], units[k])), cuts = good.length ? good : all;
    let lo = 0, hi = cuts.length - 1, best = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (fits([...away, ...units.slice(cuts[mid])], check)) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    // Not one lonely line on the next slide.
    if (best > 1 && units.length - cuts[best] === 1 && units[cuts[best]].node && units[cuts[best]].el === units[cuts[best] - 1].el) best--;
    return units.slice(cuts[best]);
  };

  let away: Unit[];
  if (beside) {
    const after = beside.after ? inAreas([beside.after]) : [];
    if (after.length && fits(after)) away = after;
    else away = [...beside.columns.filter((a) => tall.includes(a)).flatMap((a) => tail(inAreas([a]), after, [a])), ...after];
  } else away = tail(inAreas(STACKED[preset]!), []);
  if (!away.length) return null;

  // Free marks go with what they are linked to, or lie on.
  const moved = new Map<ID, 'all' | 'part'>();
  for (const u of away) moved.set(u.el.id, unitsOf(u.el).length === away.filter((x) => x.el === u.el).length ? 'all' : 'part');
  const first = place(suited(take(slide, away, false), ctx)), ids = new Map<ID, ID>();
  let second = place(suited(take(slide, away, true, ids), ctx));

  const slotted = slide.elements.filter((e) => isSlotted(slide, e)), going: SlideElement[] = [], loose = new Set<ID>();
  for (const e of slide.elements) {
    if (isSlotted(slide, e)) continue;
    const b = boxOf(e), x = b.x + b.w / 2, y = b.y + b.h / 2;
    const target = e.anchor ? slotted.find((t) => t.id === e.anchor!.to) : [...slotted].reverse().find((t) => x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h);
    if (!target || !moved.has(target.id)) continue;
    let anchor = e.anchor ?? anchorAt(e, target.id, frameOf(target, rows));
    if (moved.get(target.id) === 'part') {
      const rest = second.elements.find((t) => t.id === ids.get(target.id)), cut = target.h - (rest?.h ?? 0);
      if (!rest || (anchor.v1 + anchor.v2) / 2 < cut) continue;
      anchor = { ...anchor, to: rest.id, v1: anchor.v1 - cut, v2: anchor.v2 - cut };
    }
    if (!e.anchor) loose.add(e.id);
    going.push({ ...e, anchor });
  }
  if (going.length) {
    second = follow({ ...second, elements: [...second.elements, ...going] });
    if (loose.size) second = { ...second, elements: second.elements.map((e) => { if (!loose.has(e.id)) return e; const { anchor: _, ...rest } = e; return rest as SlideElement; }) };
  }
  const gone = new Set(going.map((e) => e.id));
  return [follow({ ...first, elements: first.elements.filter((e) => !gone.has(e.id)) }), second];

  function place(s: Slide) { return layoutSlide(s, ctx).slide; }
  function follow(s: Slide) { return followTargets(s, undefined, true, rows); }
}

/** The part of a slide without the units that move on, or (`next`) a new slide with only those. `ids` = new ids of texts that are on both. */
function take(slide: Slide, away: Unit[], next: boolean, ids?: Map<ID, ID>): Slide {
  const goes = new Map<ID, Unit[]>();
  for (const u of away) goes.set(u.el.id, [...(goes.get(u.el.id) ?? []), u]);
  const cutAreas = new Set(away.map((u) => u.el.slot!.area));
  const elements = slide.elements.flatMap((e): SlideElement[] => {
    if (!isSlotted(slide, e)) return next ? [] : [e];
    const mine = goes.get(e.id);
    if (!mine) return !next ? [e] : e.slot!.area === 'title' ? [continued(e)] : cutAreas.has(e.slot!.area.replace(/-heading$/, '')) && e.slot!.area.endsWith('-heading') ? [copyOf(e)] : [];
    const all = unitsOf(e);
    if (mine.length === all.length) return next ? [e] : [];
    const key = (u: Unit) => `${u.from}.${u.index ?? ''}`, set = new Set(mine.map(key)), part = { ...e, doc: docOf(e as TextElement, all.filter((u) => set.has(key(u)) === next)) } as TextElement;
    if (!next) return [part];
    part.id = uid(); ids?.set(e.id, part.id);
    return [part];
  });
  if (next) { const { held: _, ...layout } = slide.layout!; return { ...slide, id: uid(), notes: '', layout, elements }; }
  return { ...slide, elements };
}
