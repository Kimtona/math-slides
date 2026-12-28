import type { Anchor, Box, ID, ImageCrop, LineElement, Slide, SlideElement, TableElement } from './types';
import { boxOf } from './geometry';
import { lineBox, uid } from './defaults';
import { cropOf, sourceRect } from './imageCrop';
import { isSlotted } from './layout/presets';

/**
 * Object anchoring: a free mark (box, arrow, label...) linked to a picture, table or text follows it. The mark keeps its place in the
 * coordinates of its target, so it always points at the same thing:
 *   picture → the whole original image (what is cropped away does not matter);  table → column and row (1.5 = middle of the 2nd);
 *   text    → distance in pixels from its corner (only the position follows).
 * The stored place is the source of truth: following never adds up rounding errors. Pure, no DOM and no store.
 */
export interface Frame { xs: number[]; ys: number[] }
/** Row boundaries of a table relative to its top (measured), or null when nothing can be measured. */
export type RowEdges = (t: TableElement) => number[] | null;

const edgesOf = (start: number, sizes: number[]) => sizes.reduce((a, s) => [...a, a[a.length - 1] + s], [start]);

export function frameOf(t: SlideElement, rowEdges: RowEdges): Frame {
  if (t.type === 'image') { const r = sourceRect(t, cropOf(t)); return { xs: [r.x, r.x + r.w], ys: [r.y, r.y + r.h] }; }
  if (t.type === 'table') {
    const rows = rowEdges(t);
    return { xs: edgesOf(t.x, t.cols), ys: rows?.length === t.rows.length + 1 ? rows.map((y) => t.y + y) : edgesOf(t.y, t.rows.map(() => t.h / t.rows.length)) };
  }
  return { xs: [t.x, t.x + 1], ys: [t.y, t.y + 1] };
}

/** Position ↔ coordinate along one axis; beyond the first and last part it goes on at their scale. */
const at = (edges: number[], v: number) => { const i = Math.max(0, Math.min(edges.length - 2, Math.floor(v))); return edges[i] + (v - i) * (edges[i + 1] - edges[i]); };
const coord = (edges: number[], p: number) => {
  let i = 0;
  while (i < edges.length - 2 && p >= edges[i + 1]) i++;
  return i + (p - edges[i]) / (edges[i + 1] - edges[i] || 1);
};

/** Two points that define a mark: the ends of a line, else opposite corners. */
const points = (e: SlideElement) => (e.type === 'line' ? [e.x1, e.y1, e.x2, e.y2] : [e.x, e.y, e.x + e.w, e.y + e.h]);

export function anchorAt(e: SlideElement, to: ID, f: Frame, auto?: boolean): Anchor {
  const [x1, y1, x2, y2] = points(e);
  return { to, u1: coord(f.xs, x1), v1: coord(f.ys, y1), u2: coord(f.xs, x2), v2: coord(f.ys, y2), ...(auto ? { auto: true as const } : {}) };
}

/** The mark at its place on the target; the same object when it is there already. */
export function follow(e: SlideElement, target: SlideElement, f: Frame): SlideElement {
  const a = e.anchor!;
  const x1 = at(f.xs, a.u1), y1 = at(f.ys, a.v1), x2 = at(f.xs, a.u2), y2 = at(f.ys, a.v2);
  const same = (...pairs: [number, number][]) => pairs.every(([p, q]) => Math.abs(p - q) <= 0.51);
  if (e.type === 'line') {
    if (same([x1, e.x1], [y1, e.y1], [x2, e.x2], [y2, e.y2])) return e;
    const l = { ...e, x1: Math.round(x1), y1: Math.round(y1), x2: Math.round(x2), y2: Math.round(y2) } as LineElement;
    return { ...l, ...lineBox(l) };
  }
  let w = Math.max(4, x2 - x1), h = Math.max(4, y2 - y1);
  if (e.type !== 'shape') {
    // Text keeps its size (it stays readable), emoji and pictures their proportions: these follow with their center.
    const k = e.type === 'text' || target.type !== 'image' ? 1 : Math.min(w / e.w, h / e.h);
    w = e.w * k; h = e.h * k;
  }
  const x = (x1 + x2) / 2 - w / 2, y = (y1 + y2) / 2 - h / 2;
  if (same([x, e.x], [y, e.y], [x + w, e.x + e.w], [y + h, e.y + e.h])) return e;
  return { ...e, x: Math.round(x), y: Math.round(y), ...(e.type === 'text' ? {} : { w: Math.round(w), h: Math.round(h) }) } as SlideElement;
}

// ---------- rows and columns added to or removed from a table ----------

/** New index of every old row (or column), found through its cells, which keep their identity; -1 = removed. */
function moves(from: unknown[][], to: unknown[][]): number[] {
  return from.map((cells) => to.findIndex((n) => n.some((c) => cells.includes(c))));
}
const transpose = <T,>(m: T[][]): T[][] => (m[0] ?? []).map((_, c) => m.map((r) => r[c]));

/** One axis of an anchor after such a change; null = everything it marked is gone. */
function moveSpan(a: number, b: number, map: number[]): [number, number] | null {
  const [lo, hi] = a <= b ? [a, b] : [b, a], n = map.length;
  // An edge just across a boundary (a box drawn slightly larger than its row) belongs to the row it surrounds.
  let i = Math.max(0, Math.min(n - 1, Math.floor(lo + 0.25))), j = Math.max(i, Math.min(n - 1, Math.ceil(hi - 0.25) - 1));
  let df = lo - i, dt = hi - j;
  while (i <= j && map[i] < 0) { i++; df = Math.min(df, 0); }
  while (j >= i && map[j] < 0) { j--; dt = Math.max(dt, 1); }
  if (i > j) return null;
  const r: [number, number] = [map[i] + df, map[j] + dt];
  return a <= b ? r : [r[1], r[0]];
}

function regrid(a: Anchor, from: TableElement, to: TableElement): Anchor | null {
  let { u1, u2, v1, v2 } = a;
  if (from.rows.length !== to.rows.length) { const s = moveSpan(v1, v2, moves(from.rows, to.rows)); if (!s) return null; [v1, v2] = s; }
  if (from.cols.length !== to.cols.length) { const s = moveSpan(u1, u2, moves(transpose(from.rows), transpose(to.rows))); if (!s) return null; [u1, u2] = s; }
  return { ...a, u1, u2, v1, v2 };
}

// ---------- after an edit ----------

const placeOf = (e: SlideElement) => points(e).join();
const unlinked = (e: SlideElement): SlideElement => { const { anchor: _a, cropped: _c, ...rest } = e; return rest as SlideElement; };

/** Whether a crop still shows what a mark on the picture is about: the tip of an arrow, the middle of a text or emoji, any part of another mark. */
function inCrop(e: SlideElement, a: Anchor, c: ImageCrop): boolean {
  const tip = e.type === 'line' && e.arrowEnd !== e.arrowStart, mid = e.type !== 'line' && e.type !== 'shape';
  const [u1, v1, u2, v2] = tip ? (e.arrowEnd ? [a.u2, a.v2, a.u2, a.v2] : [a.u1, a.v1, a.u1, a.v1])
    : mid ? [(a.u1 + a.u2) / 2, (a.v1 + a.v2) / 2, (a.u1 + a.u2) / 2, (a.v1 + a.v2) / 2] : [a.u1, a.v1, a.u2, a.v2];
  const eps = 0.005, over = (p: number, q: number, from: number, len: number) => Math.max(p, q) > from - eps && Math.min(p, q) < from + len + eps;
  return over(u1, u2, c.x, c.w) && over(v1, v2, c.y, c.h);
}

/** Hides a mark when a crop takes away what it points at, and brings it back when the crop shows that again. A mark the user put beside a cropped picture stays. */
function cropMark(e: SlideElement, target: SlideElement, before: SlideElement | undefined): SlideElement {
  if (target.type !== 'image' || !e.anchor) return e;
  const seen = inCrop(e, e.anchor, cropOf(target));
  if (e.cropped) { if (!seen) return e; const { cropped: _, ...rest } = e; return rest as SlideElement; }
  if (seen || before?.type !== 'image' || before.crop === target.crop) return e;
  return inCrop(e, e.anchor, cropOf(before)) ? { ...e, cropped: true } : e;
}

/**
 * Brings the links of a slide up to date after an edit (`before` = the slide before it, undefined = just loaded). A mark the edit moved
 * itself gets its new place on the target; every other mark goes where its target went. Links to something that is gone are dropped,
 * the mark stays (unless a crop had hidden it: then it goes with its target). Same object when nothing changed.
 */
export function followTargets(slide: Slide, before: Slide | undefined, loaded: boolean, rowEdges: RowEdges): Slide {
  if (!slide.elements.some((e) => e.anchor)) return slide;
  const now = new Map(slide.elements.map((e) => [e.id, e])), old = new Map((before?.elements ?? []).map((e) => [e.id, e]));
  let changed = false;
  const elements = slide.elements.flatMap((e) => {
    if (!e.anchor) return [e];
    const next = one(e);
    if (next !== e) changed = true;
    return e.cropped && !next.anchor && !now.has(e.anchor.to) ? [] : [next];
  });
  return changed ? { ...slide, elements } : slide;

  function one(e: SlideElement): SlideElement {
    const a = e.anchor!, target = now.get(a.to), was = old.get(e.id);
    if (!target || target === e || target.anchor || isSlotted(slide, e)) return unlinked(e);
    const frame = frameOf(target, rowEdges);
    if (!loaded && (!was || placeOf(was) !== placeOf(e))) {
      const fresh = anchorAt(e, a.to, frame, a.auto);
      return JSON.stringify(fresh) === JSON.stringify(a) ? e : { ...e, anchor: fresh };
    }
    const prev = old.get(a.to);
    if (target.type === 'table' && prev?.type === 'table' && prev.rows !== target.rows) {
      const moved = regrid(a, prev, target);
      if (!moved) return unlinked(e);
      if (JSON.stringify(moved) !== JSON.stringify(a)) return follow({ ...e, anchor: moved }, target, frame);
    }
    return cropMark(follow(e, target, frame), target, prev);
  }
}

/** Copies with new ids; links between the copied elements point at the copies. */
export function withNewIds<T extends SlideElement>(els: T[]): T[] {
  const ids = new Map(els.map((e) => [e.id, uid()]));
  return els.map((e) => ({ ...e, id: ids.get(e.id)!, ...(e.anchor ? { anchor: { ...e.anchor, to: ids.get(e.anchor.to) ?? e.anchor.to } } : {}) }));
}

// ---------- what can be linked to what ----------

/** Marks an edit left behind because what they were linked to (a picture, a table row...) was removed in it. */
export function leftBehind(before: Slide, after: Slide): SlideElement[] {
  if (before === after || !before.elements.some((e) => e.anchor)) return [];
  const old = new Map(before.elements.map((e) => [e.id, e])), now = new Map(after.elements.map((e) => [e.id, e]));
  return after.elements.filter((e) => {
    const to = !e.anchor && !e.noAutoLink ? old.get(e.id)?.anchor?.to : undefined, a = to && old.get(to), b = to && now.get(to);
    return !!to && (!b || (a && a.type === 'table' && b.type === 'table' && (a.rows.length !== b.rows.length || a.cols.length !== b.cols.length)));
  });
}

export const marksOf = (slide: Slide, ids: readonly ID[]) => slide.elements.filter((e) => e.anchor && ids.includes(e.anchor.to));

/** Free elements that can follow another one. Tables cannot, nor anything that others are linked to (no chains). */
export const canFollow = (slide: Slide, e: SlideElement) =>
  e.type !== 'table' && !isSlotted(slide, e) && !(e.type === 'text' && e.role) && !marksOf(slide, [e.id]).length;
export const canLead = (e: SlideElement) => (e.type === 'image' || e.type === 'table' || e.type === 'text') && !e.anchor;

const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + 1) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + 1);
export const touches = (a: SlideElement, b: SlideElement) => overlap(boxOf(a), boxOf(b)) > 0;

/** Targets the user can choose from for these marks: pictures, tables and text placed by the layout. */
export const targetsFor = (slide: Slide, ids: readonly ID[]) =>
  slide.elements.filter((e) => canLead(e) && !ids.includes(e.id) && (e.type !== 'text' || isSlotted(slide, e)));

/** The target that is clearly meant: selected together with the marks, else the only picture or table they lie on or that there is. */
export function obviousTarget(slide: Slide, selection: readonly ID[]): { marks: SlideElement[]; target: SlideElement | null } {
  const sel = slide.elements.filter((e) => selection.includes(e.id));
  const leads = sel.filter((e) => (e.type === 'image' || e.type === 'table' || isSlotted(slide, e)) && canLead(e));
  const marks = sel.filter((e) => canFollow(slide, e));
  if (leads.length === 1 && sel.length > 1) return { marks: marks.filter((e) => e !== leads[0]), target: leads[0] };
  const pics = targetsFor(slide, marks.map((e) => e.id)).filter((e) => e.type !== 'text');
  const under = pics.filter((p) => marks.length && marks.every((m) => touches(m, p)));
  return { marks, target: under.length === 1 ? under[0] : !under.length && pics.length === 1 && targetsFor(slide, []).length === 1 ? pics[0] : null };
}

/** A box drawn around the edge of a picture still counts as being on it. */
const SLACK = 8;
/**
 * Target of an automatic link, deliberately strict: a shape, line or emoji that the user put completely on a picture or table placed by
 * the layout, in front of it. Never text or pictures, never on slides without a layout, never again after the user unlinked it.
 */
export function autoTarget(slide: Slide, e: SlideElement): SlideElement | null {
  if ((e.type !== 'shape' && e.type !== 'line' && e.type !== 'emoji') || e.noAutoLink || (e.anchor && !e.anchor.auto) || !canFollow(slide, e)) return null;
  const b = boxOf(e), z = slide.elements.indexOf(e);
  return slide.elements.slice(0, z).reverse().find((t) => (t.type === 'image' || t.type === 'table') && isSlotted(slide, t) && canLead(t)
    && b.x >= t.x - SLACK && b.y >= t.y - SLACK && b.x + b.w <= t.x + t.w + SLACK && b.y + b.h <= t.y + t.h + SLACK) ?? null;
}
