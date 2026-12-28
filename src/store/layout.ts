import type { Asset, Deck, ID, Slide, SlideElement, TextElement } from '../model/types';
import { layoutSlide, type LayoutContext, type LayoutIssue, type Measurer, type SplitBox } from '../model/layout/engine';
import { areaHints, type AreaHint } from '../model/layout/hints';
import { holdRoom, isBlank, tidyRoom, typedIn } from '../model/layout/room';
import type { AreaBox } from '../model/layout/drop';
import { isSlotted, layoutRoot } from '../model/layout/presets';
import { anchorAt, followTargets, frameOf, type RowEdges } from '../model/anchor';
import { designSlide, hasDesign } from '../model/deckDesign';
import { fitShapes, hasFit } from '../model/shapeFit';
import { canSplit, splitSlide } from '../model/layout/split';
import { classicDeckDesign, tokensOf } from '../model/design';

/** Runs the layout engine for the store. Without a measurer (headless tests, before startup) geometry stays as it is. */
let measurerFor: ((fontFamily?: string) => Measurer) | null = null;
/**
 * A text box that was just opened in an empty area and has no content yet takes no part in the layout, so opening (or leaving) it
 * moves nothing: it lies where the hint of the area was. The first typed content gives it its room. Null for every other box, and
 * for areas without room of their own ("+ 소제목" above a text), where opening has to make some.
 */
function openedIn(slide: Slide, id: ID | null | undefined, ctx: LayoutContext) {
  const el = id ? slide.elements.find((e) => e.id === id) : undefined;
  if (el?.type !== 'text' || !isSlotted(slide, el) || !isBlank(el.doc)) return null;
  const rest = { ...slide, elements: slide.elements.filter((e) => e !== el) }, hint = areaHints(rest, ctx).find((h) => h.area === el.slot!.area);
  return hint && !hint.compact ? { el, rest, hint } : null;
}

/** The step between an empty area and its text, in either direction (the first letter; leaving an emptied box): the room seen around it stays. */
function keepRoom(old: Slide | undefined, slide: Slide, id: ID | null | undefined, ctx: LayoutContext): Slide {
  const was = id && old ? typedIn(old, id) : null, now = id ? typedIn(slide, id) : null, there = !!id && slide.elements.some((e) => e.id === id);
  if (now?.content && (!was || !was.content)) {
    const seen = areaHints({ ...slide, elements: slide.elements.filter((e) => e.id !== id) }, ctx).filter((h) => !h.compact && h.area !== now.area).map((h) => h.area);
    slide = holdRoom(slide, seen, (s) => layoutSlide(s, ctx).slide.elements);
  } else if (was && !there) slide = holdRoom(slide, [was.area], (s) => layoutSlide(s, ctx).slide.elements);
  return tidyRoom(slide);
}

/** Lays out a slide; `openedId` = the box the user opened just now. */
function placeSlide(slide: Slide, ctx: LayoutContext, openedId?: ID | null): Slide {
  const full = layoutSlide(slide, ctx).slide, opened = openedIn(slide, openedId, ctx);
  if (!opened) return full;
  const { el, rest, hint: { box } } = opened;
  const others = new Map(layoutSlide(rest, ctx).slide.elements.map((e) => [e.id, e]));
  others.set(el.id, { ...full.elements.find((e) => e.id === el.id)!, x: box.x, y: Math.round(box.y), w: box.w } as TextElement);
  return { ...slide, elements: slide.elements.map((e) => others.get(e.id)!) };
}

export interface LayoutInfo { issues: LayoutIssue[]; /** Shapes whose text does not fit, even at its smallest size. */ shapes: ID[]; /** Ways out of an overflow. */ relief: { compact?: 'solves' | 'helps'; split?: boolean }; hints: AreaHint[]; areas: AreaBox[]; splits: SplitBox[] }
let info = new WeakMap<Slide, LayoutInfo & { design: unknown; font: unknown; opened: ID | null }>();

export function setLayoutMeasurer(fn: typeof measurerFor) { measurerFor = fn; forgetLayoutInfo(); }
export function forgetLayoutInfo() { info = new WeakMap(); }

const context = (deck: Deck, assets: Record<ID, Asset>, frozen?: ReadonlySet<ID>): LayoutContext | null =>
  measurerFor && { measure: measurerFor(deck.fontFamily), tokens: tokensOf(deck), assets, frozen };

const TEXT_KEYS = ['fontSize', 'color', 'align', 'lineHeight', 'fontWeight', 'paraGap'] as const;
const TABLE_KEYS = ['fontSize', 'color', 'lineHeight'] as const;

/**
 * Whatever part of a slotted element's style an edit changed was set by the user: remember it, so the design leaves it alone.
 * Done here, on the difference between two states, so every way of changing a style is covered.
 */
function markOverrides(before: Slide | undefined, slide: Slide): Slide {
  if (!before) return slide;
  const old = new Map(before.elements.map((e) => [e.id, e]));
  let changed = false;
  const elements = slide.elements.map((e): SlideElement => {
    const o = old.get(e.id);
    if (!o || o === e || !isSlotted(slide, e) || !isSlotted(before, o)) return e;
    const [a, b, keys] = e.type === 'text' && o.type === 'text' ? [o.style, e.style, TEXT_KEYS]
      : e.type === 'table' && o.type === 'table' ? [o.textStyle, e.textStyle, TABLE_KEYS] : [null, null, []];
    if (!a || !b || a === b) return e;
    const have: readonly string[] = (e as { styleOverrides?: string[] }).styleOverrides ?? [];
    const add = (keys as readonly (typeof TEXT_KEYS)[number][]).filter((k) => a[k] !== b[k] && !have.includes(k));
    if (!add.length) return e;
    changed = true;
    return { ...e, styleOverrides: [...have, ...add] } as SlideElement;
  });
  return changed ? { ...slide, elements } : slide;
}

/**
 * What follows from an edit: content goes to its place in the layout, then linked marks go where their targets went.
 * Same object when nothing changed.
 */
export function layoutDeck(prev: Deck | null, next: Deck, assets: Record<ID, Asset>, opts: { frozen?: ID | null; opened?: ID | null; /** The text box being edited. */ typing?: ID | null; all?: boolean } = {}): Deck {
  const placed = placeDeck(prev, next, assets, opts);
  return fitDeck(prev, followDeck(prev, placed, opts), opts);
}

/** Text of shapes: after everything else, because a linked shape changes its size with its picture. */
function fitDeck(prev: Deck | null, deck: Deck, opts: { all?: boolean }): Deck {
  if (deck === prev && !opts.all) return deck;
  const fits = measurerFor?.(deck.fontFamily).shape;
  if (!fits) return deck;
  const all = opts.all || prev?.fontFamily !== deck.fontFamily, before = new Map((prev?.slides ?? []).map((s) => [s.id, s]));
  let changed = false;
  const slides = deck.slides.map((s) => {
    const old = before.get(s.id);
    if ((old === s && !all) || !s.elements.some((e) => e.type === 'shape' && e.autoFit)) return s;
    const r = fitShapes(s, all ? undefined : old, fits);
    if (r !== s) changed = true;
    return r;
  });
  return changed ? { ...deck, slides } : deck;
}

function followDeck(prev: Deck | null, deck: Deck, opts: { all?: boolean }): Deck {
  if (!deck.slides.some((s) => s.elements.some((e) => e.anchor))) return deck;
  const before = new Map((prev?.slides ?? []).map((s) => [s.id, s])), rows = rowEdgesFor(deck);
  let changed = false;
  const slides = deck.slides.map((s) => {
    const old = before.get(s.id);
    if (old === s && !opts.all) return s;
    const r = followTargets(s, old, !prev, rows);
    if (r !== s) changed = true;
    return r;
  });
  return changed ? { ...deck, slides } : deck;
}

const rowEdgesFor = (deck: Deck): RowEdges => (t) => measurerFor?.(deck.fontFamily).table(t, t.w).rows ?? null;
/** The link that ties a mark to a target where both are now. */
export const anchorTo = (deck: Deck, mark: SlideElement, target: SlideElement, auto?: boolean) => anchorAt(mark, target.id, frameOf(target, rowEdgesFor(deck)), auto);

/** Lays out the slides an edit touched (all of them when the design or font changed, or with `all`). */
function placeDeck(prev: Deck | null, next: Deck, assets: Record<ID, Asset>, opts: { frozen?: ID | null; opened?: ID | null; /** The text box being edited. */ typing?: ID | null; all?: boolean } = {}): Deck {
  if (prev === next && !opts.all) return next;
  if (!hasDesign(next) && !next.slides.some((s) => s.layout)) return next;
  let deck = next.design ? next : { ...next, design: classicDeckDesign() };
  const all = opts.all || !prev || prev.design !== deck.design || prev.fontFamily !== deck.fontFamily;
  if (!all && prev!.slides === deck.slides) return deck;
  const before = new Map((prev?.slides ?? []).map((s) => [s.id, s]));
  const ctx = context(deck, assets, opts.frozen ? new Set([opts.frozen]) : undefined);
  let changed = false;
  const slides = deck.slides.map((s) => {
    const old = before.get(s.id);
    if (!all && old === s) return s;
    const marked = designSlide(prev === next || !layoutRoot(s) ? s : markOverrides(old, s), deck, prev?.design);
    const r = ctx && layoutRoot(marked) ? placeSlide(keepRoom(old, marked, opts.typing, ctx), ctx, opts.opened) : marked;
    if (r !== s) changed = true;
    return r;
  });
  if (changed) deck = { ...deck, slides };
  return deck;
}

const NOTHING: LayoutInfo = { issues: [], shapes: [], relief: {}, hints: [], areas: [], splits: [] };
/** Centered layouts hold a few words: smaller body text would not help them. */
const FEW_WORDS = ['title', 'title-left', 'section', 'takeaway', 'finish'];

function reliefOf(slide: Slide, issues: LayoutIssue[], ctx: LayoutContext): LayoutInfo['relief'] {
  if (!issues.length) return {};
  const canCompact = slide.layout!.density !== 'compact' && !slide.kind?.match(/subtitle|references/) && !FEW_WORDS.includes(slide.layout!.preset);
  const left = canCompact ? layoutSlide({ ...slide, layout: { ...slide.layout!, density: 'compact' } }, ctx).issues.length : 0;
  return {
    ...(canCompact ? { compact: left ? 'helps' as const : 'solves' as const } : {}),
    ...(canSplit(slide) && issues.some((i) => i.kind === 'too-tall') ? { split: true } : {}),
  };
}

/** The slides an overflowing slide is divided into, or null when nothing can move on. */
export function splitOverflow(deck: Deck, slide: Slide, assets: Record<ID, Asset>): Slide[] | null {
  const ctx = context(deck, assets);
  return ctx && splitSlide(slide, ctx, rowEdgesFor(deck));
}

/** Overflow, areas and boundaries of a slide, for the editor. Derived, never stored. */
export function layoutInfo(deck: Deck, slide: Slide, assets: Record<ID, Asset>, openedId: ID | null = null): LayoutInfo {
  const ctx = context(deck, assets);
  if (!ctx) return NOTHING;
  const box = openedIn(slide, openedId, ctx), opened = box?.el.id ?? null;
  const hit = info.get(slide);
  if (hit && hit.opened === opened && hit.design === deck.design && hit.font === deck.fontFamily) return hit;
  const shapes = slide.elements.filter((e) => hasFit(e) && ctx.measure.shape?.(e) === false).map((e) => e.id);
  if (!layoutRoot(slide)) {
    const made = { ...NOTHING, shapes, opened, design: deck.design, font: deck.fontFamily };
    info.set(slide, made);
    return made;
  }
  const seen = box ? box.rest : slide;
  const { issues, areas: boxes, splits } = layoutSlide(seen, ctx);
  const hints = areaHints(seen, ctx).filter((h) => h.area !== box?.hint.area);
  const areas: AreaBox[] = [
    ...hints.map((h) => ({ area: h.area, box: h.box, empty: true, pill: h.compact })),
    ...Object.entries(boxes).filter(([area]) => !hints.some((h) => h.area === area)).map(([area, box]) => ({ area, box, empty: false })),
  ];
  const made = { design: deck.design, font: deck.fontFamily, opened, issues, shapes, relief: reliefOf(seen, issues, ctx), hints, areas, splits };
  info.set(slide, made);
  return made;
}
