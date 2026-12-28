import type { Deck, DeckTheme, HeadingAttrs, LayoutId, PMNode, Slide, SlideElement, TextElement } from './types';
import { headingSize, isDefaultTextColor, LEGACY_SIZES, type DeckSizes } from './defaults';
import { DEFAULT_DESIGN, newDeckDesign, slideTokens, tokensOf, type DesignTokens } from './design';
import { DEFAULT_FONT } from './fonts';
import { isSlotted, LAYOUT_PRESETS } from './layout/presets';
import { applyPreset } from './layout/remap';
import { REFERENCES_LAYOUT } from './referencesLayout';
import { isSectionSlide } from './theme';
import { LEGACY_TYPOGRAPHY } from './typography';

/**
 * The design of a whole presentation: reading and applying it as one value (`DeckTheme`), and the parts outside the layout engine that
 * follow it: # headings, generated slides (Part n, References) and section backgrounds. Pure, no store.
 * Only decks with a design are touched; 'classic' ones (made before layouts existed) keep their look until the user adopts it.
 */
export const hasDesign = (deck: Pick<Deck, 'design'>) => deck.design?.base === 'academic' || deck.design?.base === 'standard';

/** The sizes a deck is made with. Older ones have larger text in their layouts than in free text boxes. */
export function sizesOfDeck(deck: Pick<Deck, 'design'>): DeckSizes {
  const t = tokensOf(deck), layout = { deckTitle: t.text.deckTitle.size, title: t.text.title.size, heading: t.text.heading.size, body: t.text.body.size, caption: t.caption.size };
  return { layout, free: hasDesign(deck) ? layout : { ...layout, body: LEGACY_SIZES.free.body, caption: LEGACY_SIZES.free.caption } };
}

export const themeOf = (deck: Deck): DeckTheme => ({
  design: deck.design ?? newDeckDesign(), ...(deck.fontFamily ? { fontFamily: deck.fontFamily } : {}), ...(deck.themeColor ? { themeColor: deck.themeColor } : {}),
});

/** The one way another design gets onto a deck (nothing in the UI does it now; a saved personal theme can use it later). Fonts, colors and sizes set by hand on some text stay. */
export function withTheme(deck: Deck, theme: DeckTheme): Deck {
  const { fontFamily: _f, themeColor: _t, ...rest } = deck;
  const font = theme.fontFamily && theme.fontFamily !== DEFAULT_FONT ? theme.fontFamily : undefined;
  const design = Object.fromEntries(Object.entries(theme.design).filter(([, v]) => v !== undefined)) as unknown as DeckTheme['design'];
  const next: Deck = { ...rest, design, ...(font ? { fontFamily: font } : {}), ...(theme.themeColor ? { themeColor: theme.themeColor } : {}) };
  return font === deck.fontFamily ? next : { ...next, slides: next.slides.map(withoutBoxFonts) };
}

/** The font a config.txt default stamped on whole boxes; without it they follow the presentation font. */
function withoutBoxFonts(s: Slide): Slide {
  return { ...s, elements: s.elements.map((e): SlideElement => {
    if (e.type === 'text' && e.style.fontFamily) { const { fontFamily: _, ...style } = e.style; return { ...e, style }; }
    if ((e.type === 'shape' || e.type === 'table') && e.textStyle?.fontFamily) { const { fontFamily: _, ...textStyle } = e.textStyle; return { ...e, textStyle } as SlideElement; }
    return e;
  }) };
}

// ---------- # headings ----------

/** What a #, ##, ###, #### line looks like: the same steps as the titles and headings of the layouts. Decks without the design keep their configured sizes. */
export function headingStyle(level: number, t: DesignTokens | null): { fontSize: number; heading: HeadingAttrs } {
  // Without a design the size tells the levels apart; a ### no larger than body text needs its weight.
  if (!t) return { fontSize: headingSize(level), heading: { level, ...(level === 3 && headingSize(3) <= headingSize(4) ? { weight: 700 } : {}) } };
  const r = level === 1 ? t.text.deckTitle : level === 2 ? t.text.title : level === 3 ? t.text.heading : t.text.body;
  return { fontSize: r.size, heading: { level, ...(level < 4 ? { weight: r.weight } : {}), ...(level === 3 ? { color: r.color } : {}) } };
}

let provider: ((level: number) => ReturnType<typeof headingStyle>) | null = null;
/** The editor asks here for the look of a line that is being typed (the store knows the deck and the box). */
export const setHeadingProvider = (fn: typeof provider) => { provider = fn; };
export const typedHeading = (level: number) => provider?.(level) ?? headingStyle(level, null);

/** The design's colors only where nothing else decides: not in shapes, on section slides or in boxes whose color the user chose. */
function ownsColor(slide: Slide, e: SlideElement): boolean {
  if (e.type !== 'text' || isSectionSlide(slide)) return true;
  return isSlotted(slide, e) ? !!e.styleOverrides?.includes('color') : !isDefaultTextColor(e.style.color);
}

export function headingFor(slide: Slide, e: SlideElement, level: number, tokens: DesignTokens | null) {
  const s = headingStyle(level, tokens && slideTokens(tokens, slide));
  if (ownsColor(slide, e)) delete s.heading.color;
  return s;
}

const mapParagraphs = (n: PMNode, fn: (p: PMNode) => PMNode): PMNode => {
  if (n.type === 'paragraph') return fn(n);
  if (!n.content) return n;
  let changed = false;
  const content = n.content.map((c) => { const r = mapParagraphs(c, fn); if (r !== c) changed = true; return r; });
  return changed ? { ...n, content } : n;
};

function restyleHeadings(slide: Slide, t: DesignTokens): Slide {
  let changed = false;
  const elements = slide.elements.map((e): SlideElement => {
    if ((e.type !== 'text' && e.type !== 'shape') || !e.doc) return e;
    const doc = mapParagraphs(e.doc, (p) => {
      const h = p.attrs?.heading as HeadingAttrs | null | undefined;
      if (!h) return p;
      const want = headingFor(slide, e, h.level, t);
      if (h.own) { want.fontSize = p.attrs!.fontSize; want.heading.own = true; }
      const same = p.attrs!.fontSize === want.fontSize && h.color === want.heading.color && h.weight === want.heading.weight;
      return same ? p : { ...p, attrs: { ...p.attrs, ...want } };
    });
    if (doc === e.doc) return e;
    changed = true;
    return { ...e, doc } as SlideElement;
  });
  return changed ? { ...slide, elements } : slide;
}

// ---------- generated slides ----------

const GENERATED: Partial<Record<NonNullable<Slide['kind']>, { preset: LayoutId; areas: Record<string, string> }>> = {
  subtitle: { preset: 'section', areas: { 'subtitle-current': 'title', 'subtitle-next': 'meta' } },
  references: { preset: 'content', areas: { 'references-title': 'title', 'references-list': 'body' } },
};
export const generatedArea = (slide: Pick<Slide, 'kind' | 'layout'>, role: string) => (slide.layout && slide.kind ? GENERATED[slide.kind]?.areas[role] : undefined);

/** Gives a Part n / References slide the layout of its kind, once. What the user set by hand on its texts stays. */
function placeGenerated(slide: Slide, t: DesignTokens): Slide {
  const g = slide.kind && GENERATED[slide.kind];
  if (!g || slide.layout) return slide;
  const usual = new Set<number>([headingSize(1), headingSize(2), headingSize(3), LEGACY_TYPOGRAPHY.h1, LEGACY_TYPOGRAPHY.h2, LEGACY_TYPOGRAPHY.h3, REFERENCES_LAYOUT.fontSize]);
  const elements = slide.elements.map((e): SlideElement => {
    const area = e.type === 'text' && e.role ? g.areas[e.role] : undefined;
    if (!area) return e;
    const el = e as TextElement, own = [...(isDefaultTextColor(el.style.color) ? [] : ['color' as const]), ...(usual.has(el.style.fontSize) ? [] : ['fontSize' as const])];
    return { ...el, slot: { area, order: 0 }, ...(own.length ? { styleOverrides: own } : {}) };
  });
  const bg = LAYOUT_PRESETS[g.preset].background;
  return { ...slide, elements, layout: { preset: g.preset }, background: bg && slide.background.toLowerCase() === '#ffffff' ? t.color[bg] : slide.background };
}

/** A preset's own background follows the accent; a color the user picked does not. */
function presetBackground(slide: Slide, t: DesignTokens, before: DesignTokens | null): Slide {
  const key = slide.layout && LAYOUT_PRESETS[slide.layout.preset]?.background;
  if (!key || slide.background === t.color[key]) return slide;
  const now = slide.background.toLowerCase();
  return [DEFAULT_DESIGN, before].some((d) => d?.color[key].toLowerCase() === now) ? { ...slide, background: t.color[key] } : slide;
}

/** Everything the design decides on a slide before it is laid out. `before` = the design until now. Same object when nothing changed. */
export function designSlide(slide: Slide, deck: Deck, before: Deck['design']): Slide {
  if (!hasDesign(deck)) return slide;
  const t = tokensOf(deck);
  return restyleHeadings(presetBackground(placeGenerated(slide, t), t, before ? tokensOf({ design: before }) : null), t);
}

// ---------- an older presentation takes over the design ----------

/** Lines typed with #, ##, ### before their level was stored: recognised by exactly these sizes, only in content the layout places. */
function markHeadings(slide: Slide, sizes: number[][]): Slide {
  return { ...slide, elements: slide.elements.map((e) => (e.type !== 'text' || !isSlotted(slide, e) ? e : { ...e, doc: mapParagraphs(e.doc, (p) => {
    const level = p.attrs?.heading ? 0 : sizes.findIndex((s) => s.includes(p.attrs?.fontSize)) + 1;
    return level ? { ...p, attrs: { ...p.attrs, heading: { level } } } : p;
  }) })) };
}

/** Slides without a layout stay exactly as they are; the table of contents and the generated slides join the design. */
export function adoptDesign(deck: Deck): Deck {
  const { pageNumber } = deck.design ?? {};
  const old = tokensOf(deck).text;
  const sizes = [[LEGACY_TYPOGRAPHY.h1, old.deckTitle.size], [LEGACY_TYPOGRAPHY.h2, old.title.size], [LEGACY_TYPOGRAPHY.h3, old.heading.size]];
  return {
    ...deck, design: { ...newDeckDesign(), ...(pageNumber ? { pageNumber } : {}) },
    slides: deck.slides.map((s) => markHeadings(s.kind === 'toc' && !s.layout ? applyPreset(s, 'toc') : s, sizes)),
  };
}
