import type { Box, ID, Slide, SlideElement } from '../types';
import { SLIDE_H, SLIDE_W } from '../types';
import { isSlotted, findArea, layoutRoot } from './presets';

/** Where content lands when it is dropped on a slide with a layout. Pure: the canvas only draws the result and hands it to the store. */

/** An area as the editor sees it. `pill` = an empty area without room of its own, shown as a small button. */
export interface AreaBox { area: string; box: Box; empty: boolean; pill?: boolean }
export interface DropTarget {
  area: string;
  /** Place among the area's other blocks. */
  index: number;
  /** Change places with this element instead of joining its area. */
  swap?: ID;
  mark: { kind: 'area' | 'line' | 'swap'; box: Box };
}

const isLine = (area: string) => ['eyebrow', 'title', 'meta', 'details'].includes(area) || area.endsWith('-heading');

/** Titles, headings and equations hold text only; the list of a table of contents stays in its area. */
export function accepts(area: string, el: Pick<SlideElement, 'type' | 'slot'> & { role?: string }): boolean {
  if (el.type === 'text') return el.role !== 'toc' || el.slot?.area === area;
  return (el.type === 'image' || el.type === 'table') && !isLine(area) && area !== 'equation' && area !== 'code';
}

const inside = (b: Box, x: number, y: number, pad = 0) => x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad;
const distance = (b: Box, x: number, y: number) => Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), Math.max(b.y - y, 0, y - b.y - b.h));

export const blocksIn = (slide: Slide, area: string, except: readonly ID[] = []) => slide.elements
  .filter((e) => e.slot?.area === area && isSlotted(slide, e) && !except.includes(e.id))
  .sort((a, b) => a.slot!.order - b.slot!.order);

export function dropTarget(slide: Slide, areas: AreaBox[], dragged: SlideElement[], x: number, y: number): DropTarget | null {
  if (x < 0 || y < 0 || x > SLIDE_W || y > SLIDE_H) return null;
  const open = areas.filter((a) => dragged.every((e) => accepts(a.area, e)));
  const hit = open.find((a) => a.pill && inside(a.box, x, y, 6)) ?? open.find((a) => !a.pill && inside(a.box, x, y))
    ?? open.filter((a) => !a.pill).sort((a, b) => distance(a.box, x, y) - distance(b.box, x, y))[0];
  if (!hit) return null;
  const { area, box } = hit;
  const blocks = blocksIn(slide, area, dragged.map((e) => e.id));
  if (!blocks.length) return { area, index: 0, mark: { kind: 'area', box } };

  // On the middle of another block: change places. Near its edges, or below the last one: join the area there.
  const one = dragged.length === 1 && dragged[0].slot && dragged[0].slot.area !== area ? dragged[0] : null;
  const over = blocks.find((b) => y >= b.y && y <= b.y + b.h);
  const target = isLine(area) ? over ?? blocks[0] : over && y > over.y + over.h * 0.25 && y < over.y + over.h * 0.75 ? over : null;
  if (one && target && accepts(one.slot!.area, target))
    return { area, index: 0, swap: target.id, mark: { kind: 'swap', box: { x: target.x, y: target.y, w: target.w, h: target.h } } };

  const at = blocks.findIndex((b) => y < b.y + b.h / 2), index = at < 0 ? blocks.length : at;
  const prev = blocks[index - 1], next = blocks[index];
  const end = prev ? prev.y + prev.h + (prev.caption ? 30 : 0) : 0;
  const ly = prev && next ? (end + next.y) / 2 : next ? next.y - 8 : end + 8;
  return { area, index, mark: { kind: 'line', box: { x: box.x, y: Math.min(ly, SLIDE_H - 8), w: box.w, h: 0 } } };
}

/** Puts elements at a place of an area; everything else keeps its order. */
export function placeAt(slide: Slide, ids: ID[], area: string, index: number): Slide {
  const moved = ids.map((id) => slide.elements.find((e) => e.id === id)).filter((e): e is SlideElement => !!e && accepts(area, e));
  if (!moved.length || !findArea(layoutRoot(slide), area)) return slide;
  const list = blocksIn(slide, area, ids);
  list.splice(index, 0, ...moved);
  return withOrders(slide, new Map(list.map((e, order) => [e.id, { area, order }])));
}

export function swapPlaces(slide: Slide, a: ID, b: ID): Slide {
  const slot = (id: ID) => slide.elements.find((e) => e.id === id)?.slot;
  const sa = slot(a), sb = slot(b);
  return sa && sb ? withOrders(slide, new Map([[a, sb], [b, sa]])) : slide;
}

function withOrders(slide: Slide, slots: Map<ID, { area: string; order: number }>): Slide {
  let changed = false;
  const elements = slide.elements.map((e) => {
    const s = slots.get(e.id);
    if (!s || (e.slot?.area === s.area && e.slot.order === s.order)) return e;
    changed = true;
    return { ...e, slot: { ...s } };
  });
  return changed ? { ...slide, elements } : slide;
}

/**
 * Areas new pictures (or a table) go to by themselves: empty ones only, picture areas first. `prefer` = the area the user is in.
 * No empty area = none, so the content is placed freely as on a slide without a layout.
 */
export function emptyMediaAreas(slide: Slide, names: string[], prefer?: string): string[] {
  const root = layoutRoot(slide);
  const free = names.filter((n) => accepts(n, { type: 'image' }) && !blocksIn(slide, n).length && (n === 'media' || findArea(root, n)?.size !== 'auto'));
  const rank = (n: string) => (n === prefer ? 0 : n === 'media' ? 1 : 2);
  // Next to an empty picture area, the text areas stay for text.
  const wanted = free.includes('media') ? free.filter((n) => n === 'media' || n === prefer) : free;
  return wanted.sort((a, b) => rank(a) - rank(b));
}

// ---------- proportions ----------

const MIN_SHARE = 15;
/** New shares (percent) after moving the boundary behind part `i` to `share` percent of the whole; only its two neighbours change. */
export function moveBoundary(shares: number[], i: number, share: number, snap: number): number[] {
  const sum = shares.reduce((a, b) => a + b, 0), pct = shares.map((s) => (s / sum) * 100);
  const before = pct.slice(0, i).reduce((a, b) => a + b, 0), pair = pct[i] + pct[i + 1];
  const min = Math.min(MIN_SHARE, pair / 2);
  let v = Math.min(pair - min, Math.max(min, share - before));
  // Magnets: equal halves of the pair and round numbers.
  const near = [pair / 2, Math.round(v / 5) * 5].find((t) => Math.abs(t - v) <= snap && t >= min && t <= pair - min);
  if (near !== undefined) v = near;
  const next = [...pct];
  next[i] = v; next[i + 1] = pair - v;
  return next.map((x) => Math.round(x * 10) / 10);
}
