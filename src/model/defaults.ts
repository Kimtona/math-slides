import { nanoid } from 'nanoid';
import type { TypeSizes, Deck, EmojiElement, LineElement, PMNode, ShapeElement, ShapeKind, Slide, TextElement, TextStyle } from './types';
import { SLIDE_H, SLIDE_W } from './types';
import { presetHex } from './colors';
import { REFERENCES_LAYOUT } from './referencesLayout';
import { LEGACY_TYPOGRAPHY, TYPOGRAPHY } from './typography';
import { getConfig } from './config';
import { configuredSizes } from './design';
import { DEFAULT_FONT } from './fonts';
import { BLOCK_ARROW_DEFAULTS } from './blockArrow';

export const uid = () => nanoid(10);

export const FONT_FAMILY = 'NanumSquare';
export const DEFAULT_TEXT_COLOR = presetHex('Black');
const TEMPLATE_COLORS = new Set([DEFAULT_TEXT_COLOR, presetHex('Dark Gray')].map((c) => c.toLowerCase()));
/** A color new or template text starts with, i.e. not one the user chose. */
export const isDefaultTextColor = (c: string) => TEMPLATE_COLORS.has(c.toLowerCase());
export const ACCENT = '#2f6feb';

export const emptyDoc = (): PMNode => ({ type: 'doc', content: [{ type: 'paragraph' }] });

export const textDoc = (...paragraphs: string[]): PMNode => ({
  type: 'doc',
  content: paragraphs.map((t) => (t ? { type: 'paragraph', content: [{ type: 'text', text: t }] } : { type: 'paragraph' })),
});

/**
 * Configured creation defaults (model/config.ts), read at the moment an element is created and then stored in it.
 * The font is stored only when it differs from the built-in default, so with no configuration new elements are
 * identical to before and keep following the presentation font.
 */
const configFont = (): Pick<TextStyle, 'fontFamily'> => (getConfig().font === DEFAULT_FONT ? {} : { fontFamily: getConfig().font });

/** The sizes a presentation is made with: outside its layouts (free texts, # lines, captions) and inside. */
export interface DeckSizes { free: Required<TypeSizes>; layout: Required<TypeSizes> }
const same = (z: Required<TypeSizes>): DeckSizes => ({ free: z, layout: z });
const BUILT_IN = same({ deckTitle: TYPOGRAPHY.h1, title: TYPOGRAPHY.h2, heading: TYPOGRAPHY.h3, body: TYPOGRAPHY.body, caption: TYPOGRAPHY.caption });
export const LEGACY_SIZES = same({ deckTitle: LEGACY_TYPOGRAPHY.h1, title: LEGACY_TYPOGRAPHY.h2, heading: LEGACY_TYPOGRAPHY.h3, body: LEGACY_TYPOGRAPHY.body, caption: LEGACY_TYPOGRAPHY.caption });
let current: () => DeckSizes = () => BUILT_IN;
/** The store tells which presentation is open: what is added to it matches it, unless the user set a size in Settings. */
export const setDeckSizes = (fn: () => DeckSizes) => { current = fn; };
/** Creates something for another presentation than the open one. */
export function withDeckSizes<T>(sizes: DeckSizes | null, make: () => T): T {
  const before = current;
  current = () => sizes ?? BUILT_IN;
  try { return make(); } finally { current = before; }
}
/** Size of anything new: from Settings / config.txt if set there, else what this presentation uses. */
const sizeOf = (key: keyof TypeSizes): number => configuredSizes()[key] ?? current().free[key];
/** Size of a Markdown/template level: 1-3 = headings, 4 (and anything else) = body. */
export const headingSize = (level: number): number => sizeOf(level === 1 ? 'deckTitle' : level === 2 ? 'title' : level === 3 ? 'heading' : 'body');
/** Gives an element an (empty) caption. */
export function addCaptionTo(el: { caption?: string; captionSize?: number }) {
  el.caption = '';
  const size = sizeOf('caption');
  if (size !== LEGACY_TYPOGRAPHY.caption) el.captionSize = size; else delete el.captionSize;
}
export const captionSizeOf = (el: { captionSize?: number }) => el.captionSize ?? LEGACY_TYPOGRAPHY.caption;
/** Settings that differ from the open presentation, for a slide that is added to it now. */
export function newSlideSizes(): TypeSizes | undefined {
  const own = Object.entries(configuredSizes()).filter(([k, v]) => current().layout[k as keyof TypeSizes] !== v);
  return own.length ? Object.fromEntries(own) : undefined;
}

export function defaultTextStyle(partial: Partial<TextStyle> = {}): TextStyle {
  return { fontSize: headingSize(4), color: DEFAULT_TEXT_COLOR, align: 'left', lineHeight: 1.35, fill: null, ...configFont(), ...partial };
}

export function newText(x: number, y: number, opts: { w?: number; doc?: PMNode; style?: Partial<TextStyle> } = {}): TextElement {
  const style = defaultTextStyle(opts.style);
  return {
    id: uid(),
    type: 'text',
    x,
    y,
    w: opts.w ?? 480,
    h: Math.round(style.fontSize * style.lineHeight),
    doc: opts.doc ?? emptyDoc(),
    style,
  };
}

/** Shape text defaults: centered body text; the shape box never grows with it. */
export const SHAPE_TEXT_PADDING = 12;
export const shapeTextStyle = (el: Pick<ShapeElement, 'textStyle'>): TextStyle =>
  el.textStyle ?? { fontSize: LEGACY_TYPOGRAPHY.body, color: DEFAULT_TEXT_COLOR, align: 'center', lineHeight: 1.35, fill: null };
/** Inset of the text area: padding, plus the inscribed rectangle for ellipses. */
export const shapeTextInset = (el: Pick<ShapeElement, 'shape' | 'w' | 'h'>) =>
  ({ x: SHAPE_TEXT_PADDING + (el.shape === 'ellipse' ? el.w * 0.146 : 0), y: SHAPE_TEXT_PADDING + (el.shape === 'ellipse' ? el.h * 0.146 : 0) });

export function newShape(shape: ShapeKind, x: number, y: number, w = 240, h = 160): ShapeElement {
  const arrow = shape === 'blockArrow' ? { ...BLOCK_ARROW_DEFAULTS } : {};
  const c = getConfig(), size = headingSize(4);
  const el: ShapeElement = { id: uid(), type: 'shape', shape, x, y, w, h, fill: c.shapeFill, stroke: c.shapeStroke, strokeWidth: c.shapeStrokeWidth, radius: 16, ...arrow, autoFit: size };
  // Shape text falls back to built-in body text when a shape has no `textStyle`; store one only if the configuration changes it.
  if (size !== LEGACY_TYPOGRAPHY.body || c.font !== DEFAULT_FONT) el.textStyle = { ...shapeTextStyle({}), fontSize: size, ...configFont() };
  return el;
}

/** Glyph size relative to the (square) element box: Apple Color Emoji ink is ~1.03em wide, so this keeps it inside the frame. */
export const EMOJI_GLYPH_SCALE = 0.94;
export const EMOJI_DEFAULT_SIZE = 96;

export function newEmoji(emoji: string, cx: number, cy: number, size = EMOJI_DEFAULT_SIZE): EmojiElement {
  return { id: uid(), type: 'emoji', emoji, x: Math.round(cx - size / 2), y: Math.round(cy - size / 2), w: size, h: size };
}

export function lineBox(l: Pick<LineElement, 'x1' | 'y1' | 'x2' | 'y2'>) {
  return { x: Math.min(l.x1, l.x2), y: Math.min(l.y1, l.y2), w: Math.abs(l.x2 - l.x1), h: Math.abs(l.y2 - l.y1) };
}

export function newLine(x1: number, y1: number, x2: number, y2: number, arrow = false): LineElement {
  return {
    id: uid(), type: 'line', x1, y1, x2, y2, ...lineBox({ x1, y1, x2, y2 }),
    stroke: DEFAULT_TEXT_COLOR, strokeWidth: 3, arrowEnd: arrow, arrowStart: false, dashed: false,
  };
}

/** Horizontal divider (`---`, `/divider`): an ordinary thin light-gray line element. */
export const DIVIDER_STROKE = '#D1D5DB';
/** Default divider: 90% of the slide width, centered (5% margins). */
export const DIVIDER_WIDTH_RATIO = 0.9;
export function newDivider(y: number): LineElement {
  const margin = Math.round((SLIDE_W * (1 - DIVIDER_WIDTH_RATIO)) / 2);
  return { ...newLine(margin, y, SLIDE_W - margin, y), stroke: DIVIDER_STROKE, strokeWidth: 1, role: 'divider' };
}

export function newSlide(): Slide {
  return { id: uid(), background: '#ffffff', elements: [], notes: '', reference: '' };
}

// ---------- slide templates (initial state only; the boxes are ordinary text elements) ----------

export const DEFAULT_TITLE = 'Untitled presentation';

/** Initial texts of template boxes. Editing a box that still shows one of these selects it all. */
export const TEMPLATE_TEXT = {
  title: DEFAULT_TITLE,
  subtitle: '내용은 빈 곳을 클릭해 텍스트를 쓰고, /math 로 수식을 넣어 보세요',
  contentTitle: '슬라이드 제목',
  contentBody: '내용을 입력하세요',
};
const TEMPLATE_PLACEHOLDERS = new Set(Object.values(TEMPLATE_TEXT));
export const isTemplatePlaceholder = (text: string) => TEMPLATE_PLACEHOLDERS.has(text.trim());

/** Title Slide: large centered title (h1) and a secondary line (h3) below it. */
export function newTitleSlide(title = DEFAULT_TITLE): { slide: Slide; titleId: string } {
  const s = newSlide();
  s.kind = 'title'; // canonical Title Slide: the initial slide and every inserted one
  const main = newText(96, 210, { w: SLIDE_W - 192, doc: textDoc(title), style: { fontSize: headingSize(1), align: 'center' } });
  const sub = newText(96, 350, {
    w: SLIDE_W - 192, doc: textDoc(TEMPLATE_TEXT.subtitle),
    style: { fontSize: headingSize(3), align: 'center', color: presetHex('Dark Gray') },
  });
  s.elements.push(main, sub);
  return { slide: s, titleId: main.id };
}

/** Content Slide: title (h2) at the upper-left and a body box (h3) right below it. */
export function newContentSlide(): Slide {
  const s = newSlide();
  const x = 64, y = 40, w = SLIDE_W - 128;
  const titleH = Math.round(headingSize(2) * 1.35);
  s.elements.push(
    newText(x, y, { w, doc: textDoc(TEMPLATE_TEXT.contentTitle), style: { fontSize: headingSize(2) } }),
    newText(x, y + titleH + 24, { w, doc: textDoc(TEMPLATE_TEXT.contentBody), style: { fontSize: headingSize(3) } }),
  );
  return s;
}

// ---------- structural slides ----------

/** Table of Contents: title + a numbered list; each list item is a section (source of truth). */
export function newTocSlide(): Slide {
  const s = newSlide();
  s.kind = 'toc';
  const x = 64, y = 40, w = SLIDE_W - 128;
  const titleH = Math.round(headingSize(2) * 1.35);
  const list = newText(x, y + titleH + 32, {
    w,
    doc: { type: 'doc', content: [{ type: 'orderedList', attrs: { start: 1 }, content: [{ type: 'listItem', attrs: { sectionId: uid() }, content: [{ type: 'paragraph' }] }] }] },
    style: { fontSize: headingSize(3), lineHeight: 1.6 },
  });
  list.role = 'toc';
  s.elements.push(newText(x, y, { w, doc: textDoc('목차'), style: { fontSize: headingSize(2) } }), list);
  return s;
}

export const subtitleSlideId = (sectionId: string) => `sub-${sectionId}`;

/** Sub-title slide for one section. Ids derive from the section id so undo/redo stays consistent. */
export function newSubtitleSlide(sectionId: string): Slide {
  const id = subtitleSlideId(sectionId);
  const s: Slide = { ...newSlide(), id, kind: 'subtitle', sectionId };
  s.elements.push(subtitleElement(id, 'current'));
  return s;
}

export function subtitleElement(slideId: string, which: 'current' | 'next'): TextElement {
  const current = which === 'current';
  const el = newText(120, current ? 250 : 250 + Math.round(headingSize(1) * 1.35) + 24, {
    w: SLIDE_W - 240,
    style: current ? { fontSize: headingSize(1) } : { fontSize: headingSize(3), color: presetHex('Dark Gray') },
  });
  el.id = `${slideId}-${which}`;
  el.role = current ? 'subtitle-current' : 'subtitle-next';
  return el;
}

export const REFERENCES_SLIDE_ID = 'references';
export const REFERENCES_TITLE = 'References';
export const REFERENCES_CONT_TITLE = 'References (cont.)';

/** Deterministic ids of the generated References slides: `references`, `references-2`, `references-3`, ... (page is 1-based). */
export const referencesSlideId = (page: number) => (page <= 1 ? REFERENCES_SLIDE_ID : `${REFERENCES_SLIDE_ID}-${page}`);
export const referencesTitleText = (page: number) => (page <= 1 ? REFERENCES_TITLE : REFERENCES_CONT_TITLE);

/** A generated References slide (system-managed): title (h2) + list of full citations (body). `page` 1 is "References", later ones "References (cont.)". */
export function newReferencesSlide(page = 1): Slide {
  const id = referencesSlideId(page);
  const s: Slide = { ...newSlide(), id, kind: 'references' };
  const x = 64, y = 40, w = SLIDE_W - 128;
  const title = newText(x, y, { w, doc: textDoc(referencesTitleText(page)), style: { fontSize: headingSize(2) } });
  title.id = `${id}-title`;
  title.role = 'references-title';
  s.elements.push(title, referencesListElement(id));
  return s;
}

export function referencesListElement(slideId = REFERENCES_SLIDE_ID): TextElement {
  const L = REFERENCES_LAYOUT;
  const el = newText(L.x, L.top, { w: L.width, style: { fontSize: L.fontSize, lineHeight: L.lineHeight } });
  el.id = `${slideId}-list`;
  el.role = 'references-list';
  return el;
}

/** Thank You slide: an ordinary, editable closing slide that stays after References. */
export function newThanksSlide(): Slide {
  const s = newSlide();
  s.kind = 'thanks';
  s.elements.push(newText(96, 290, { w: SLIDE_W - 192, doc: textDoc('Thank you'), style: { fontSize: headingSize(1), align: 'center' } }));
  return s;
}

/** What a new presentation was before 1.4 (to recognise an untouched one). */
export function initialDeck(): Deck {
  const { slide, titleId } = withDeckSizes(LEGACY_SIZES, () => newTitleSlide());
  return { version: 1, id: uid(), title: DEFAULT_TITLE, slides: [slide], titleElementId: titleId };
}

export { SLIDE_W, SLIDE_H };
