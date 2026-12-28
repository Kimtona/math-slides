/**
 * Design tokens: the one place that decides how a presentation looks (type scale, spacing, colors, Auto Fit steps).
 * The layout engine and its presets read every size and distance from here and contain no numbers of their own.
 * Units: px on the 1280×720 slide unless noted.
 */
import { accentTint, readableOn } from './colors';
import { getConfig } from './config';
import { LEGACY_TYPOGRAPHY, TYPOGRAPHY } from './typography';
import type { Deck, DeckDesign, Slide, TypeSizes } from './types';

export type TextRoleId = 'deckTitle' | 'section' | 'statement' | 'title' | 'heading' | 'toc' | 'body' | 'note' | 'equation' | 'meta' | 'small';

export interface RoleStyle { size: number; lineHeight: number; weight?: number; color: string; paraGap?: number; /** Even line lengths, no lonely last word. */ balance?: true }

export interface DesignTokens {
  text: Record<TextRoleId, RoleStyle>;
  table: { size: number; lineHeight: number; color: string };
  caption: { size: number; lineHeight: number; gap: number };
  space: {
    marginX: number; marginTop: number; marginBottom: number;
    /** Title → content, between columns / rows, between stacked blocks of one area, heading → its text. */
    title: number; column: number; row: number; block: number; heading: number;
  };
  color: { background: string; sectionBackground: string };
  /** Auto Fit: allowed sizes, largest first. The first is the normal size. Body text has no steps on purpose. */
  fit: {
    title: { steps: number[]; maxLines: number };
    deckTitle: { steps: number[]; maxLines: number };
    /** Absent = section titles are not fitted. */
    section?: { steps: number[]; maxLines: number };
    table: { steps: number[] };
    equation: { steps: number[] };
  };
  image: { minHeight: number; maxUpscale: number };
  /** The four-size scale: every role belongs to one of the sizes in TypeSizes. */
  unified?: true;
}

const INK = '#1F2328', BODY = '#24292F', MUTED = '#5B6470', ACCENT = '#1F4E8C';

/** The base the others derive from; its own sizes are only used by decks saved with 'academic'. */
export const DEFAULT_DESIGN: DesignTokens = {
  text: {
    deckTitle: { size: 64, lineHeight: 1.2, weight: 700, color: INK, balance: true },
    section: { size: 56, lineHeight: 1.25, weight: 700, color: ACCENT, balance: true },
    statement: { size: 44, lineHeight: 1.4, weight: 700, color: INK, balance: true },
    title: { size: 40, lineHeight: 1.25, weight: 700, color: INK, balance: true },
    heading: { size: 28, lineHeight: 1.35, weight: 700, color: ACCENT },
    toc: { size: 28, lineHeight: 1.4, color: BODY, paraGap: 0.7 },
    body: { size: 24, lineHeight: 1.45, color: BODY, paraGap: 0.45 },
    note: { size: 24, lineHeight: 1.45, color: BODY, paraGap: 0.45 },
    equation: { size: 32, lineHeight: 1.4, color: INK, paraGap: 0.5 },
    meta: { size: 24, lineHeight: 1.5, color: MUTED },
    small: { size: 16, lineHeight: 1.5, color: MUTED }, // always the size of captions
  },
  table: { size: 22, lineHeight: 1.35, color: BODY },
  caption: { size: 16, lineHeight: 1.35, gap: 10 },
  space: { marginX: 64, marginTop: 48, marginBottom: 64, title: 32, column: 48, row: 28, block: 24, heading: 12 },
  color: { background: '#FFFFFF', sectionBackground: '#EEF3FA' },
  fit: {
    title: { steps: [40, 36, 32], maxLines: 2 },
    deckTitle: { steps: [64, 56, 48], maxLines: 3 },
    table: { steps: [22, 20, 18] },
    equation: { steps: [32, 29, 26, 24] },
  },
  image: { minHeight: 120, maxUpscale: 2 },
};

/** The user-chosen "compact" density: one step, never below 20px body text. */
export function compactDesign(t: DesignTokens): DesignTokens {
  const step = (r: RoleStyle, min: number): RoleStyle => ({ ...r, size: Math.max(min, Math.round(r.size * 0.86)), ...(r.paraGap ? { paraGap: r.paraGap * 0.7 } : {}) });
  return {
    ...t,
    text: { ...t.text, body: step(t.text.body, 20), note: step(t.text.note, 20), toc: step(t.text.toc, 22), heading: step(t.text.heading, t.unified ? 20 : 24) },
    space: { ...t.space, title: Math.round(t.space.title * 0.75), row: Math.round(t.space.row * 0.75), block: Math.round(t.space.block * 0.75) },
  };
}

// ---------- which tokens a deck uses ----------

/** Decks made before layouts existed: their own sizes, black regular text and tighter lines, so new slides match the old ones. */
const CLASSIC: DesignTokens = {
  ...DEFAULT_DESIGN,
  text: Object.fromEntries((Object.entries(DEFAULT_DESIGN.text) as [TextRoleId, RoleStyle][]).map(([id, r]) => {
    const h3 = LEGACY_TYPOGRAPHY.h3, size = { deckTitle: LEGACY_TYPOGRAPHY.h1, section: LEGACY_TYPOGRAPHY.h1, statement: LEGACY_TYPOGRAPHY.h2, title: LEGACY_TYPOGRAPHY.h2, heading: h3, toc: h3, body: h3, note: h3, equation: h3, meta: h3, small: r.size }[id];
    return [id, { size, lineHeight: id === 'toc' ? 1.6 : 1.35, color: id === 'meta' || id === 'small' ? '#404040' : '#000000', ...(id === 'heading' ? { weight: 700 } : {}), ...(r.balance ? { balance: r.balance } : {}) }];
  })) as DesignTokens['text'],
  table: { size: LEGACY_TYPOGRAPHY.body, lineHeight: 1.35, color: '#000000' },
  space: { ...DEFAULT_DESIGN.space, marginTop: 40, title: 24 },
  fit: {
    title: { steps: [50, 45, 40], maxLines: 2 }, deckTitle: { steps: [80, 70, 60], maxLines: 3 },
    table: { steps: [25, 22, 20] }, equation: { steps: [30, 27, 24] },
  },
};

// ---------- variations stored with a deck (no UI: new presentations always get newDeckDesign) ----------

const SCALE = { small: 0.9, large: 1.125 };
const scaled = (t: DesignTokens, k: number): DesignTokens => {
  const by = (v: number) => Math.round(v * k), steps = <T extends { steps: number[] }>(f: T): T => ({ ...f, steps: f.steps.map(by) });
  return {
    ...t,
    text: Object.fromEntries(Object.entries(t.text).map(([id, r]) => [id, { ...r, size: by(r.size) }])) as DesignTokens['text'],
    table: { ...t.table, size: by(t.table.size) }, caption: { ...t.caption, size: by(t.caption.size) },
    fit: { title: steps(t.fit.title), deckTitle: steps(t.fit.deckTitle), ...(t.fit.section ? { section: steps(t.fit.section) } : {}), table: steps(t.fit.table), equation: steps(t.fit.equation) },
  };
};

const MARGINS: Record<'narrow' | 'wide', Partial<DesignTokens['space']>> = {
  narrow: { marginX: 40, marginTop: 36, marginBottom: 52, title: 26, column: 36, row: 22, block: 20 },
  wide: { marginX: 96, marginTop: 64, marginBottom: 76, title: 38, column: 60, row: 32, block: 28 },
};

/** Running text only: titles keep their lines close together. */
const RUNNING: TextRoleId[] = ['toc', 'body', 'note', 'equation', 'meta', 'small'];
const SPACING = { tight: { line: 0.9, para: 0.7 }, loose: { line: 1.12, para: 1.35 } };
const spaced = (t: DesignTokens, { line, para }: { line: number; para: number }): DesignTokens => {
  const r2 = (v: number) => Math.round(v * 100) / 100, text = { ...t.text };
  for (const id of RUNNING) text[id] = { ...text[id], lineHeight: r2(text[id].lineHeight * line), ...(text[id].paraGap ? { paraGap: r2(text[id].paraGap! * para) } : {}) };
  return { ...t, text, table: { ...t.table, lineHeight: r2(t.table.lineHeight * line) } };
};

export const DEFAULT_ACCENT = ACCENT;

const accented = (t: DesignTokens, accent: string): DesignTokens => {
  const tint = accentTint(accent), ink = readableOn(accent, tint);
  return { ...t, text: { ...t.text, section: { ...t.text.section, color: ink }, heading: { ...t.text.heading, color: ink } }, color: { ...t.color, sectionBackground: tint } };
};
/** The accent as it is written on a slide (darker than chosen when that color would be hard to read as text). */
export const accentInk = (accent: string) => readableOn(accent, accentTint(accent));

// ---------- the sizes of a deck / slide ----------

/** Roles that share a size. The older bases left section titles' fit, tables and equations out, and saved decks must not change. */
const ROLES: Record<Exclude<keyof TypeSizes, 'caption'>, TextRoleId[]> = { deckTitle: ['deckTitle', 'section'], title: ['title', 'statement'], heading: ['heading'], body: ['body', 'note', 'meta', 'toc'] };

function resized(t: DesignTokens, z: TypeSizes): DesignTokens {
  const text = { ...t.text }, fit = { ...t.fit };
  let { table, caption } = t;
  for (const key of ['deckTitle', 'title', 'heading', 'body'] as const) {
    const from = t.text[key].size, to = z[key];
    if (!to || to === from) continue;
    const by = (v: number) => (v === from ? to : Math.round((v * to * 2) / from) / 2), steps = <T extends { steps: number[] }>(f: T): T => ({ ...f, steps: f.steps.map(by) });
    for (const r of t.unified && key === 'body' ? [...ROLES.body, 'equation' as const] : ROLES[key]) text[r] = { ...text[r], size: by(text[r].size) };
    if (key === 'title') fit.title = steps(fit.title);
    if (key === 'deckTitle') { fit.deckTitle = steps(fit.deckTitle); if (fit.section) fit.section = steps(fit.section); }
    if (key === 'body' && t.unified) { table = { ...table, size: by(table.size) }; fit.table = steps(fit.table); fit.equation = steps(fit.equation); }
  }
  if (z.caption) { caption = { ...caption, size: z.caption }; text.small = { ...text.small, size: z.caption }; }
  return { ...t, text, table, caption, fit };
}

/** The tokens one slide is laid out with: its own sizes (added after Settings changed) and the compact view. */
export function slideTokens(t: DesignTokens, slide: Pick<Slide, 'layout'>): DesignTokens {
  const own = slide.layout?.sizes ? resized(t, slide.layout.sizes) : t;
  return slide.layout?.density === 'compact' ? compactDesign(own) : own;
}

/** New presentations: four text sizes and tight lines. The formula an equation slide is about stands out as before (it grows with the body text). */
const STANDARD: DesignTokens = (() => {
  const { h1, h2, h3, body, caption } = TYPOGRAPHY, t = spaced(DEFAULT_DESIGN, SPACING.tight);
  const size: Record<TextRoleId, number> = { deckTitle: h1, section: h1, title: h2, statement: h2, heading: h3, toc: body, body, note: body, equation: t.text.equation.size, meta: body, small: caption };
  return {
    ...t, unified: true,
    text: Object.fromEntries(Object.entries(t.text).map(([id, r]) => [id, { ...r, size: size[id as TextRoleId] }])) as DesignTokens['text'],
    table: { ...t.table, size: body }, caption: { ...t.caption, size: caption },
    fit: { ...t.fit, section: { ...t.fit.deckTitle }, table: { steps: [25, 22, 20] } },
  };
})();

const BASES = { standard: STANDARD, academic: DEFAULT_DESIGN, classic: CLASSIC };
const cache = new WeakMap<DeckDesign, DesignTokens>();

export function tokensOf(deck: Pick<Deck, 'design'>): DesignTokens {
  const d = deck.design;
  if (!d) return CLASSIC;
  const hit = cache.get(d);
  if (hit) return hit;
  const base = BASES[d.base] ?? DEFAULT_DESIGN;
  const t = [
    (x: DesignTokens) => (d.sizes ? resized(x, d.sizes) : x),
    (x: DesignTokens) => (d.scale && SCALE[d.scale] ? scaled(x, SCALE[d.scale]) : x),
    (x: DesignTokens) => (d.margins && MARGINS[d.margins] ? { ...x, space: { ...x.space, ...MARGINS[d.margins] } } : x),
    (x: DesignTokens) => (d.spacing && SPACING[d.spacing] ? spaced(x, SPACING[d.spacing]) : x),
    (x: DesignTokens) => (d.accent && d.accent.toLowerCase() !== ACCENT.toLowerCase() ? accented(x, d.accent) : x),
  ].reduce((acc, f) => f(acc), base);
  cache.set(d, t);
  return t;
}

/** What the user set to something else than the built-in size, in Settings or config.txt. */
export function configuredSizes(): TypeSizes {
  const c = getConfig(), T = TYPOGRAPHY;
  return {
    ...(c.heading1 !== T.h1 ? { deckTitle: c.heading1 } : {}), ...(c.heading2 !== T.h2 ? { title: c.heading2 } : {}),
    ...(c.heading3 !== T.h3 ? { heading: c.heading3 } : {}), ...(c.bodySize !== T.body ? { body: c.bodySize } : {}), ...(c.captionSize !== T.caption ? { caption: c.captionSize } : {}),
  };
}
const withSizes = (base: DeckDesign['base'], sizes: TypeSizes): DeckDesign => ({ base, ...(Object.keys(sizes).length ? { sizes } : {}) });

/**
 * The one design of new presentations: four sizes, normal margins, tight lines, navy accent, "3/12". Written into the deck, so files
 * that were saved with another design (or none) keep theirs, and changing Settings later changes no saved deck.
 */
export const newDeckDesign = (): DeckDesign => withSizes('standard', configuredSizes());

/** Design an older presentation gets with its first layout slide: the sizes its slides are made with. */
export function classicDeckDesign(): DeckDesign {
  const { deckTitle, title, heading } = configuredSizes();
  return withSizes('classic', { ...(deckTitle ? { deckTitle } : {}), ...(title ? { title } : {}), ...(heading ? { heading, body: heading } : {}) });
}
