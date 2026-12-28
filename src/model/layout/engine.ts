import type { Asset, Box, Deck, ID, ImageElement, PMNode, ShapeElement, Slide, SlideElement, TableElement, TextElement } from '../types';
import { SLIDE_H, SLIDE_W } from '../types';
import { DEFAULT_DESIGN, slideTokens, type DesignTokens, type RoleStyle, type TextRoleId } from '../design';
import { scaleCols } from '../table';
import { roomOf, standIn } from './room';
import { isSlotted, layoutRoot, type AreaSpec, type LayoutNode, type SplitSpec } from './presets';

/**
 * Slot-based Auto Layout. Pure: no DOM, no store. It writes ordinary geometry and text sizes (x/y/w/h, style, cols) into the
 * slotted elements, so the editor, thumbnails, presenter, PDF and PPTX keep reading the same fields as always.
 *
 * Dependencies run one way only, so a layout can never oscillate:
 *   area width → text height (measured) → y positions and space left → image size.
 * A slide without `layout`, and elements without `slot`, are returned untouched (same object).
 */
export interface Measured { h: number; /** Something (equation, long word, table cell) is wider than the box. */ tooWide: boolean; /** Tables: row boundaries from the top. */ rows?: number[] }
export interface Measurer {
  text: (el: TextElement, width: number) => Measured;
  table: (el: TableElement, width: number) => Measured;
  caption: (text: string, width: number, tokens: DesignTokens) => number;
  /** Whether the text of a shape fits inside it at the size it has. */
  shape?: (el: ShapeElement) => boolean;
}
export interface LayoutContext {
  measure: Measurer;
  tokens?: DesignTokens;
  assets?: Record<ID, Asset>;
  /** Elements being dragged / cropped right now: they keep their place until the gesture ends. */
  frozen?: ReadonlySet<ID>;
}
export interface LayoutIssue { area: string; kind: 'too-tall' | 'too-wide' }
/** A split whose proportions the user can change. `edges[i]` = center of the gap behind part i. */
export interface SplitBox { name: string; kind: 'rows' | 'columns'; box: Box; shares: number[]; edges: number[]; /** Length the shares divide (without the gaps). */ free: number }
export interface LayoutResult { slide: Slide; areas: Record<string, Box>; splits: SplitBox[]; issues: LayoutIssue[] }

/**
 * What the engine places. Today a block is one element; a future group of shapes/arrows becomes one block with several
 * members that scales like an image, without changing the algorithm below.
 */
interface Block { id: ID; members: SlideElement[]; order: number; sizing: 'content' | 'aspect' }

const isEquation = (doc: PMNode) => !!doc.content?.length && doc.content.every((n) => n.type === 'mathBlock');

export function layoutSlide(slide: Slide, ctx: LayoutContext): LayoutResult {
  const root = layoutRoot(slide), room = roomOf(slide);
  if (room.length) { // empty areas with room: laid out with a stand-in, like their hints, and without a trace in the result
    const r = layoutSlide({ ...slide, elements: [...slide.elements, ...room.map(standIn)] }, ctx), elements = r.slide.elements.slice(0, slide.elements.length);
    return { ...r, slide: elements.every((e, i) => e === slide.elements[i]) ? slide : { ...slide, elements } };
  }
  if (!slide.layout || !root) return { slide, areas: {}, splits: [], issues: [] };
  const base = ctx.tokens ?? DEFAULT_DESIGN;
  const t = slideTokens(base, slide);
  // Auto Fit of tables looks at the whole slide (text below a table must still fit): the largest size that solves the most.
  const steps = slide.elements.some((e) => e.slot && e.type === 'table') ? t.fit.table.steps : t.fit.table.steps.slice(0, 1);
  let best: LayoutResult | null = null;
  for (const size of steps) {
    const r = layoutPass(slide, root, t, size, ctx);
    if (!best || r.issues.length < best.issues.length) best = r;
    if (!best.issues.length) break;
  }
  return best!;
}

function layoutPass(slide: Slide, root: LayoutNode, t: DesignTokens, tableSize: number, ctx: LayoutContext): LayoutResult {
  const issues: LayoutIssue[] = [];
  const areas: Record<string, Box> = {};
  const placed = new Map<ID, SlideElement>();
  const splits: SplitBox[] = [];
  /** Two rows of the same columns (headings, texts) have one boundary, so they count as one split. */
  const addSplit = (s: SplitBox) => {
    const same = splits.find((x) => x.name === s.name);
    if (!same) { splits.push(s); return; }
    const y = Math.min(same.box.y, s.box.y), bottom = Math.max(same.box.y + same.box.h, s.box.y + s.box.h);
    same.box = { ...same.box, y, h: bottom - y };
  };

  const blocksOf = (name: string): Block[] => slide.elements
    .filter((e) => e.slot?.area === name && isSlotted(slide, e))
    .map((e): Block => ({ id: e.id, members: [e], order: e.slot!.order, sizing: e.type === 'image' ? 'aspect' : 'content' }))
    .sort((a, b) => a.order - b.order);

  // ---------- one block at a given width ----------

  const styled = (el: TextElement, spec: AreaSpec, size?: number): TextElement => {
    const role: TextRoleId = spec.text === 'body' && isEquation(el.doc) ? 'equation' : spec.text;
    const r: RoleStyle = t.text[role];
    const want = { fontSize: size ?? r.size, lineHeight: r.lineHeight, color: r.color, align: role === 'equation' ? 'center' : spec.align ?? 'left', fontWeight: r.weight, paraGap: r.paraGap, balance: r.balance } as const;
    const style = { ...el.style } as Record<string, unknown>;
    for (const [k, v] of Object.entries(want)) {
      if ((el.styleOverrides as string[] | undefined)?.includes(k)) continue;
      if (v === undefined) delete style[k]; else style[k] = v;
    }
    return { ...el, style: style as unknown as TextElement['style'] };
  };

  /** Auto Fit: the largest allowed step that fits, always tried from the normal size, so text grows back when it gets shorter. */
  const fitText = (el: TextElement, spec: AreaSpec, w: number): { el: TextElement; m: Measured } => {
    const fit = isEquation(el.doc) ? t.fit.equation : spec.text === 'title' ? t.fit.title : spec.text === 'deckTitle' ? t.fit.deckTitle : spec.text === 'section' ? t.fit.section ?? null : null;
    const steps: (number | undefined)[] = fit && !el.styleOverrides?.includes('fontSize') ? fit.steps : [undefined];
    const maxLines = fit && 'maxLines' in fit ? (fit as { maxLines: number }).maxLines : Infinity;
    let last!: { el: TextElement; m: Measured };
    for (const s of steps) {
      const c = styled(el, spec, s);
      const m = ctx.measure.text(c, w);
      last = { el: c, m: { ...m, h: Math.max(m.h, Math.round(c.style.fontSize * c.style.lineHeight)) } };
      const lines = Math.round(last.m.h / (c.style.fontSize * c.style.lineHeight));
      if (!last.m.tooWide && lines <= maxLines) break;
    }
    return last;
  };

  const tableAt = (el: TableElement, w: number, size: number): TableElement =>
    ({ ...el, w, cols: el.w === w ? el.cols : scaleCols(el.cols, w), textStyle: { ...el.textStyle, ...without({ fontSize: size, lineHeight: t.table.lineHeight, color: t.table.color }, el.styleOverrides) } });

  const captionH = (el: SlideElement, w: number) => (el.caption !== undefined ? t.caption.gap + ctx.measure.caption(el.caption || ' ', w, t) : 0);

  /** Heights of an area's content-sized blocks at width `w`. */
  const contentAt = (spec: AreaSpec, blocks: Block[], w: number) => blocks.map((b) => {
    const el = b.members[0];
    if (b.sizing === 'aspect') return { el, h: 0, cap: captionH(el, w), tooWide: false };
    if (el.type === 'table') {
      const c = tableAt(el, w, tableSize), m = ctx.measure.table(c, w);
      return { el: c as SlideElement, h: m.h, cap: captionH(el, w), tooWide: m.tooWide };
    }
    const f = fitText(el as TextElement, spec, w);
    return { el: f.el as SlideElement, h: f.m.h, cap: captionH(el, w), tooWide: f.m.tooWide };
  });

  const gaps = (n: number) => Math.max(0, n - 1) * t.space.block;

  // ---------- natural height (for 'auto' parts) ----------

  const isEmpty = (n: LayoutNode): boolean => (n.kind === 'area' ? !n.reserve && !blocksOf(n.name).length : n.children.every(isEmpty));

  const hasImage = (n: LayoutNode): boolean => (n.kind === 'area' ? blocksOf(n.name).some((b) => b.sizing === 'aspect') : n.children.some(hasImage));

  const natural = (n: LayoutNode, w: number): number => {
    if (isEmpty(n)) return 0;
    if (n.kind === 'area') {
      const bs = blocksOf(n.name);
      if (!bs.length) return Math.round(t.text[n.text].size * t.text[n.text].lineHeight);
      return contentAt(n, bs, w).reduce((s, c, i) => s + c.cap + (bs[i].sizing === 'aspect' ? imageAt(c.el as ImageElement, w, Infinity).h : c.h), 0) + gaps(bs.length);
    }
    if (n.kind === 'columns') return Math.max(...widths(n, w).map((cw, i) => natural(n.children[i], cw)));
    const kids = n.children.filter((c) => !isEmpty(c));
    return kids.reduce((s, c) => s + natural(c, w), 0) + Math.max(0, kids.length - 1) * t.space[n.gap];
  };

  const imageAt = (el: ImageElement, w: number, h: number) => {
    const a = ctx.assets?.[el.assetId];
    // The exact ratio of the picture, not the rounded box (that would drift a little with every new layout); a picture the user stretched keeps its shape.
    const natural = a ? (a.width * (el.crop?.w ?? 1)) / (a.height * (el.crop?.h ?? 1)) : 0;
    const own = el.w / el.h || 1, ratio = natural && Math.abs(own / natural - 1) < 0.02 ? natural : own;
    const maxW = a ? a.width * (el.crop?.w ?? 1) * t.image.maxUpscale : Infinity; // small pictures are not blown up until they blur
    const iw = Math.min(w, h * ratio, maxW);
    return { w: Math.round(iw), h: Math.round(iw / ratio) };
  };

  const sharesOf = (n: SplitSpec): number[] => {
    const own = n.name ? slide.layout!.ratios?.[n.name] : undefined;
    return own?.length === n.children.length && own.every((x) => x > 0) ? own : n.children.map((c) => (typeof c.size === 'number' ? c.size : 1));
  };
  const widths = (n: SplitSpec, w: number): number[] => {
    const r = sharesOf(n);
    const free = w - (n.children.length - 1) * t.space[n.gap], sum = r.reduce((a, b) => a + b, 0);
    return r.map((x) => Math.round((free * x) / sum));
  };

  // ---------- placing ----------

  const place = (n: LayoutNode, box: Box) => {
    if (n.kind === 'area') return placeArea(n, box);
    if (n.kind === 'columns') {
      let x = box.x;
      const ws = widths(n, box.w), edges: number[] = [];
      n.children.forEach((c, i) => {
        const last = i === n.children.length - 1;
        place(c, { x, y: box.y, w: last ? box.x + box.w - x : ws[i], h: box.h });
        x += ws[i] + t.space[n.gap];
        if (!last) edges.push(x - t.space[n.gap] / 2);
      });
      if (n.name) addSplit({ name: n.name, kind: 'columns', box, shares: sharesOf(n), edges, free: box.w - (n.children.length - 1) * t.space[n.gap] });
      return;
    }
    // Rows: empty parts that only exist for their content take no space (a missing title or heading leaves no hole).
    const kids = n.children.filter((c) => c.size !== 'auto' || !isEmpty(c));
    const gap = t.space[n.gap], free = box.h - Math.max(0, kids.length - 1) * gap;
    const own = n.name ? sharesOf(n) : null, edges: number[] = [];
    const shares = kids.map((c, i) => (typeof c.size === 'number' ? (own?.length === kids.length ? own[i] : c.size) : 0));
    // A part with a picture can shrink: it gets what the texts leave, so they always keep their room.
    const flexible = (c: LayoutNode) => c.kind === 'area' && c.size === 'auto' && blocksOf(c.name).some((b) => b.sizing === 'aspect');
    const auto = kids.map((c) => (c.size === 'auto' ? natural(c, box.w) : 0));
    const fixed = auto.reduce((s, h, i) => s + (flexible(kids[i]) ? 0 : h), 0);
    const sharing = kids.filter((c) => flexible(c) || c.size !== 'auto').length;
    kids.forEach((c, i) => { if (flexible(c)) auto[i] = Math.min(auto[i], Math.max(0, (free - fixed) / sharing)); });
    const used = auto.reduce((a, b) => a + b, 0), sum = shares.reduce((a, b) => a + b, 0);
    let y = box.y + (n.valign === 'center' && !sum ? Math.max(0, Math.round((free - used) / 2)) : 0);
    kids.forEach((c, i) => {
      const room = Math.max(0, box.y + box.h - y);
      // An 'auto' part never gets more than what is left, so an over-long text shows up as an overflow of its own area.
      let h = c.size === 'auto' ? Math.min(auto[i], room) : Math.max(0, Math.round(((free - used) * shares[i]) / sum));
      if (c.kind !== 'area' && c.hug && i < kids.length - 1 && !hasImage(c)) h = Math.min(h, Math.max(c.hug, natural(c, box.w)));
      place(c, { x: box.x, y, w: box.w, h });
      y += h + gap;
      if (i < kids.length - 1) edges.push(y - gap / 2);
    });
    if (n.name) addSplit({ name: n.name, kind: 'rows', box, shares, edges, free: free - used });
  };

  const placeArea = (spec: AreaSpec, box: Box) => {
    areas[spec.name] = box;
    const blocks = blocksOf(spec.name);
    if (!blocks.length) return;
    const images = blocks.filter((b) => b.sizing === 'aspect').length;
    const parts = contentAt(spec, blocks, box.w);
    const used = parts.reduce((s, p) => s + p.h + p.cap, 0) + gaps(blocks.length);
    if (parts.some((p) => p.tooWide)) issues.push({ area: spec.name, kind: 'too-wide' });
    const each = images ? (box.h - used) / images : 0;
    if (used > box.h + 1 || (images && each < t.image.minHeight)) issues.push({ area: spec.name, kind: 'too-tall' });

    const sizes = parts.map((p, i) => (blocks[i].sizing === 'aspect' ? imageAt(p.el as ImageElement, box.w, Math.max(t.image.minHeight, each)) : { w: box.w, h: Math.round(p.h) }));
    const total = sizes.reduce((s, z, i) => s + z.h + parts[i].cap, 0) + gaps(blocks.length);
    let y = box.y + (spec.valign === 'center' ? Math.max(0, Math.round((box.h - total) / 2)) : 0);
    parts.forEach((p, i) => {
      const { w, h } = sizes[i], x = Math.round(box.x + (box.w - w) / 2);
      const el = { ...p.el, x, y: Math.round(y), w, h } as SlideElement;
      if (el.caption !== undefined) el.captionFrame = { dx: box.x - x, w: box.w, ...(t.caption.size !== DEFAULT_DESIGN.caption.size ? { size: t.caption.size } : {}) }; else delete el.captionFrame;
      if (!ctx.frozen?.has(el.id)) placed.set(el.id, el);
      y += h + p.cap + t.space.block;
    });
  };

  const { marginX, marginTop, marginBottom } = t.space;
  place(root, { x: marginX, y: marginTop, w: SLIDE_W - 2 * marginX, h: SLIDE_H - marginTop - marginBottom });

  // Keep object identity for whatever did not change: no extra history, saves or re-renders.
  let changed = false;
  const elements = slide.elements.map((e) => {
    const next = placed.get(e.id);
    if (!next || JSON.stringify(sorted(next)) === JSON.stringify(sorted(e))) return e;
    changed = true;
    return next;
  });
  return { slide: changed ? { ...slide, elements } : slide, areas, splits, issues };
}

const without = <T extends object>(o: T, keys: readonly string[] = []) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k))) as Partial<T>;

/** The parts the engine may write, in a fixed key order. */
const sorted = (e: SlideElement) => [e.x, e.y, e.w, e.h, e.captionFrame?.dx, e.captionFrame?.w, e.captionFrame?.size,
  e.type === 'text' ? Object.entries(e.style).sort(([a], [b]) => (a < b ? -1 : 1)) : e.type === 'table' ? [e.cols, Object.entries(e.textStyle).sort(([a], [b]) => (a < b ? -1 : 1))] : null];

/** Lays out every slide that has a layout. Returns the same deck when nothing changed. */
export function applyLayout(deck: Deck, ctx: LayoutContext): Deck {
  let changed = false;
  const slides = deck.slides.map((s) => {
    const r = layoutSlide(s, ctx).slide;
    if (r !== s) changed = true;
    return r;
  });
  return changed ? { ...deck, slides } : deck;
}
