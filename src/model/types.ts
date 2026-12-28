// Slide coordinates are CSS pixels on a 1280×720 canvas.
// 1280px = 13.333in = PowerPoint "Widescreen" (16:9), so 1px = 1/96in = 0.75pt.
export const SLIDE_W = 1280;
export const SLIDE_H = 720;

export type ID = string;

/** ProseMirror/TipTap document JSON. */
export interface PMNode {
  type: string;
  attrs?: Record<string, any>;
  content?: PMNode[];
  marks?: { type: string; attrs?: Record<string, any> }[];
  text?: string;
}

export interface TextStyle {
  fontSize: number; // px
  color: string; // #rrggbb
  align: 'left' | 'center' | 'right';
  lineHeight: number; // multiplier
  fill: string | null; // background color of the box
  /** Weight of the whole box (bold marks still apply on top). Absent = normal, as in older files. */
  fontWeight?: number;
  /** Space between paragraphs / list items, as a multiple of the font size. Absent = none, as in older files. */
  paraGap?: number;
  /** Lines of about equal length instead of a single word on the last one (titles placed by a layout). Absent = ordinary wrapping. */
  balance?: true;
  /** A SLIDE_FONTS id for this box. Absent = the presentation font (older files, and every box created with the default font). */
  fontFamily?: string;
}

interface ElementBase {
  id: ID;
  x: number;
  y: number;
  w: number;
  h: number; // for text: measured from content (auto height)
  /**
   * Optional plain-text caption drawn left-aligned below the element (below a line's bounding box) at the element's width.
   * Absent / empty = no caption (older files have none); '' only exists while it is being edited. Never auto-numbered.
   */
  caption?: string;
  /** px size of a caption outside the layout. Absent = 14 (made before 1.4). */
  captionSize?: number;
  /** Place of this element in the slide's layout (see model/layout). Absent = free placement: the layout engine never touches it. */
  slot?: LayoutSlot;
  /** Caption box of a slotted element relative to the element (written by the layout engine). Absent = the default below the element. */
  captionFrame?: { dx: number; w: number; /** px, when the design's caption size is not the standard one. */ size?: number };
  /** Link to another element of the slide that this one follows (see model/anchor). Absent = independent. */
  anchor?: Anchor;
  /** What this linked mark points at was cropped away: not drawn anywhere until the crop shows it again (written by model/anchor). */
  cropped?: true;
  /** The user removed a link by hand: never link this element automatically again. */
  noAutoLink?: true;
}

/** Place of a linked element in the coordinates of its target: two opposite corners, or the ends of a line. */
export interface Anchor { to: ID; u1: number; v1: number; u2: number; v2: number; /** Made by dropping it there (dragging it off again removes the link). */ auto?: true }

/** An area of the slide's layout preset; elements sharing an area are stacked by `order`. */
export interface LayoutSlot { area: string; order: number }

export type LayoutId =
  | 'title' | 'title-left' | 'toc' | 'section' | 'content' | 'two-column' | 'three-column' | 'two-row'
  | 'image-left' | 'image-right' | 'figure' | 'equation' | 'code' | 'compare' | 'result' | 'takeaway' | 'finish' | 'blank';

/** The sizes a user can set (Settings, config.txt), px. `caption` also covers sources and slide numbers. */
export interface TypeSizes { deckTitle?: number; title?: number; heading?: number; body?: number; caption?: number }

/** Which design tokens a deck uses (see model/design.ts). Stored once, so changing config.txt never restyles a deck. */
export interface DeckDesign {
  /** 'standard' = the design of new decks (64/40/25/16); 'academic' = its predecessor with finer steps, for decks saved with it; 'classic' = keeps the look of decks made before layouts existed. */
  base: 'standard' | 'academic' | 'classic';
  /** px sizes that replace the base's own. */
  sizes?: TypeSizes;
  // Variations of the whole presentation (no UI). Absent = the standard value.
  /** All text sizes together. */
  scale?: 'small' | 'large';
  /** Slide margins and the gaps between areas. */
  margins?: 'narrow' | 'wide';
  /** Line and paragraph spacing of running text. */
  spacing?: 'tight' | 'loose';
  /** Accent color (#rrggbb): headings, section slides and their background. */
  accent?: string;
  /** Slide number: absent = "3/12", 'number' = "3". */
  pageNumber?: 'number' | 'none';
}

/** Everything that decides how a presentation looks, independent of its content: can be read from one deck and applied to another. */
export interface DeckTheme { design: DeckDesign; fontFamily?: string; themeColor?: string }

/** A line made with #, ##, ###, #### (paragraph attribute `heading`, next to its px `fontSize`). */
export interface HeadingAttrs { level: number; /** Set by the design. */ color?: string; weight?: number; /** The user changed the size of this line: the design leaves it alone. */ own?: true }

export interface SlideLayout {
  preset: LayoutId;
  /** Title slides with four texts: line above the title, title, subtitle, details. Absent = title and subtitle only (made up to 1.4.0): never changed by itself. */
  cover?: 'full';
  /** Changed proportions of named splits (e.g. { columns: [60, 40] }). Absent = the preset's own. */
  ratios?: Record<string, number[]>;
  /** 'compact' = one step smaller body text and spacing; only ever set by the user. */
  density?: 'normal' | 'compact';
  /** Empty areas that keep the room their hint had, because something was typed around them (see model/layout/room.ts). */
  held?: string[];
  /** Sizes from Settings where they differ from the deck's: for slides added after they were changed. */
  sizes?: TypeSizes;
}

/**
 * Text boxes owned by a structural system. 'toc' is the user-edited Table of Contents (source of truth);
 * the others are generated (Sub-title / References slides) and rewritten automatically.
 */
export type TextRole = 'toc' | 'subtitle-current' | 'subtitle-next' | 'references-title' | 'references-list';

export interface TextElement extends ElementBase {
  type: 'text';
  doc: PMNode;
  style: TextStyle;
  role?: TextRole;
  /** Style properties the user set by hand: the design tokens no longer write them. */
  styleOverrides?: ('fontSize' | 'color' | 'align' | 'lineHeight' | 'fontWeight' | 'paraGap')[];
  /** Instance border color (#rrggbb), drawn on the box bounds. Absent = no border. */
  borderColor?: string;
}

/**
 * Non-destructive crop: the part of the original image shown inside the element frame,
 * as fractions (0..1) of the source image's natural width/height. The asset is never modified,
 * so shrinking and later re-growing the crop reveals the original pixels again.
 * Maps directly to PowerPoint's <a:srcRect> and to CSS percentages.
 * (A future mask shape, e.g. ellipse, would be a sibling field on ImageElement.)
 */
export interface ImageCrop {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ImageElement extends ElementBase {
  type: 'image';
  assetId: ID;
  /** Absent (older files, uncropped images) = the whole image. */
  crop?: ImageCrop;
  /** Instance border color (#rrggbb), drawn on the image bounds. Absent = no border. */
  borderColor?: string;
  /** Corner radius in slide px (absent / 0 = square, as in older files). Rendered clamped to half the shorter side. */
  radius?: number;
  /** http(s) address or `#slide-<id>` (see model/slideLink) opened by clicking the picture while presenting and in exports. */
  link?: string;
}

export type ShapeKind = 'rect' | 'roundRect' | 'ellipse' | 'blockArrow';

export interface ShapeElement extends ElementBase {
  type: 'shape';
  shape: ShapeKind;
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
  radius: number; // roundRect corner radius, px
  /** blockArrow only: shaft thickness (fraction of height) and arrowhead length (fraction of width). Absent = defaults. */
  shaft?: number;
  head?: number;
  /** Optional text inside the shape (same rich-text document as text boxes). Absent / empty = no text. */
  doc?: PMNode;
  /** Text defaults (size, color, align, line height); absent = centered body text. */
  textStyle?: TextStyle;
  /** Wanted text size, px: text that does not fit is set a few steps smaller. Absent = never (older files, sizes set by hand). */
  autoFit?: number;
}

/** Lines are stored by their endpoints; x/y/w/h is the derived bounding box. */
export interface LineElement extends ElementBase {
  type: 'line';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stroke: string;
  strokeWidth: number;
  arrowEnd: boolean;
  arrowStart: boolean;
  dashed: boolean;
  /** Set only on Markdown/slash dividers: endpoint drags stay horizontal unless ⌥ is held. Absent = ordinary line. */
  role?: 'divider';
}

/**
 * Standalone emoji: the Unicode string itself (rendered as text at the element's size, so it stays sharp at any
 * size; never a bitmap). Always square (w === h); resizing is uniform.
 */
export interface EmojiElement extends ElementBase {
  type: 'emoji';
  emoji: string;
}

/** One table cell: rich text (the same ProseMirror JSON as a text box; no math/blocks/lists in v1). */
export interface TableCell {
  doc: PMNode;
  /** Custom background (#rrggbb). Absent = the style's default (none, or the Header style's gray). Always wins over the style fill. */
  fill?: string;
  /** Merged cell (top-left anchor of the block): how many rows / columns it spans (absent = 1). The cells it covers stay in the grid as `covered`. */
  rowSpan?: number;
  colSpan?: number;
  /** Hidden by the merged cell that covers it. Its (empty) doc is kept so the grid stays rectangular and unmerging restores plain cells. */
  covered?: true;
}

export type TableStyle = 'minimal' | 'grid' | 'header';

/**
 * A table as ONE slide element. `rows[r][c]` is a rectangular grid; `cols` holds the column widths in px and
 * always sums to `w`. Row heights are content-driven (never stored); `h` is the measured height, like text boxes.
 */
export interface TableElement extends ElementBase {
  type: 'table';
  cols: number[];
  rows: TableCell[][];
  /** Appearance preset. Phase 1 renders 'minimal'; the others are reserved. */
  style: TableStyle;
  /** First row is emphasized (header). */
  headerRow: boolean;
  /** Table-wide text defaults (same shape as a text box's style; `fill` is unused). */
  textStyle: TextStyle;
  /** Multiplier of the cell padding (absent = 1). Whole-table resizing scales it together with the text, so the table keeps its proportions. */
  padScale?: number;
  /** Custom line color (#rrggbb) for every table line (width stays fixed). Absent = the style's default grays. */
  borderColor?: string;
  /** Text style properties the user set by hand: the design tokens no longer write them. */
  styleOverrides?: ('fontSize' | 'color' | 'lineHeight')[];
}

export type SlideElement = TextElement | ImageElement | ShapeElement | LineElement | EmojiElement | TableElement;

export interface Slide {
  id: ID;
  background: string;
  elements: SlideElement[];
  notes: string;
  /** Citation shown bottom-right in the footer. Optional: older files have none. */
  reference?: string;
  /** Academic citations shown in the footer (ids into Deck.citations, e.g. "arxiv:1706.03762"). */
  citations?: ID[];
  /** Automatic layout. Absent = every element is placed freely (all older slides). */
  layout?: SlideLayout;
  /** Structural slide type. Absent = ordinary slide. */
  kind?: SlideKind;
  /** For kind 'subtitle': the TOC section it belongs to. */
  sectionId?: ID;
}

export type SlideKind = 'title' | 'toc' | 'subtitle' | 'references' | 'thanks';

/** One Table of Contents entry. Order = position in Deck.sections. */
export interface Section {
  id: ID;
  title: string;
  subtitleSlideId: ID;
}

/** Academic citation metadata, keyed by a stable identifier ("arxiv:<id>", version stripped). */
export interface Citation {
  id: ID;
  type: 'arxiv';
  sourceId: string;
  url: string; // canonical paper URL used by every hyperlink
  status: 'loading' | 'ok' | 'error';
  title?: string;
  authors?: string[];
  year?: number;
  shortCitation?: string;
  fullCitation?: string;
  error?: string;
}

export interface Deck {
  version: 1;
  /** Stable identity of the presentation (recovery entries are updated, not duplicated). Optional for older files. */
  id?: ID;
  /** Presentation/project title (export default file name). */
  title: string;
  slides: Slide[];
  /**
   * The Title Slide's main title box. Editing its text updates `title`.
   * Explicit link (not inferred from size/position); absent in older files = no syncing.
   */
  titleElementId?: ID;
  /** Table of Contents sections (derived from the TOC box; maps section → Sub-title slide). */
  sections?: Section[];
  /** Presentation font (a SLIDE_FONTS id). Absent = NanumSquare. */
  fontFamily?: string;
  /** Presentation theme color (#rrggbb). Absent = White (no theme decorations). */
  themeColor?: string;
  /** Citation metadata registry. */
  citations?: Record<ID, Citation>;
  /** Design of slides that use a layout. Absent = no slide has ever used one (older decks). */
  design?: DeckDesign;
}

export interface Asset {
  id: ID;
  mime: string;
  dataUrl: string;
  width: number;
  height: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
