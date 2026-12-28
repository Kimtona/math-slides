import type { Asset, Deck, ID, Slide, SlideElement } from '../model/types';
import { layoutSlide, type LayoutContext, type LayoutIssue, type Measurer } from '../model/layout/engine';
import { areaHints, type AreaHint } from '../model/layout/hints';
import { isSlotted, layoutRoot } from '../model/layout/presets';
import { classicDeckDesign, tokensOf } from '../model/design';

/** Runs the layout engine for the store. Without a measurer (headless tests, before startup) geometry stays as it is. */
let measurerFor: ((fontFamily?: string) => Measurer) | null = null;
let info = new WeakMap<Slide, { design: unknown; font: unknown; issues: LayoutIssue[]; hints: AreaHint[] }>();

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

/** Lays out the slides an edit touched (all of them when the design or font changed, or with `all`). Same object when nothing changed. */
export function layoutDeck(prev: Deck | null, next: Deck, assets: Record<ID, Asset>, opts: { frozen?: ID | null; all?: boolean } = {}): Deck {
  if (prev === next && !opts.all) return next;
  if (!next.slides.some((s) => s.layout)) return next;
  let deck = next.design ? next : { ...next, design: classicDeckDesign() };
  const all = opts.all || !prev || prev.design !== deck.design || prev.fontFamily !== deck.fontFamily;
  if (!all && prev!.slides === deck.slides) return deck;
  const before = new Map((prev?.slides ?? []).map((s) => [s.id, s]));
  const ctx = context(deck, assets, opts.frozen ? new Set([opts.frozen]) : undefined);
  let changed = false;
  const slides = deck.slides.map((s) => {
    const old = before.get(s.id);
    if (!layoutRoot(s) || (!all && old === s)) return s;
    const marked = prev === next ? s : markOverrides(old, s);
    const r = ctx ? layoutSlide(marked, ctx).slide : marked;
    if (r !== s) changed = true;
    return r;
  });
  if (changed) deck = { ...deck, slides };
  return deck;
}

/** Overflow and empty areas of a slide, for the editor. Derived, never stored. */
export function layoutInfo(deck: Deck, slide: Slide, assets: Record<ID, Asset>): { issues: LayoutIssue[]; hints: AreaHint[] } {
  const ctx = layoutRoot(slide) ? context(deck, assets) : null;
  if (!ctx) return { issues: [], hints: [] };
  const hit = info.get(slide);
  if (hit && hit.design === deck.design && hit.font === deck.fontFamily) return hit;
  const made = { design: deck.design, font: deck.fontFamily, issues: layoutSlide(slide, ctx).issues, hints: areaHints(slide, ctx) };
  info.set(slide, made);
  return made;
}
