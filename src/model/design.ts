/**
 * Design tokens: the one place that decides how a presentation looks (type scale, spacing, colors, Auto Fit steps).
 * The layout engine and its presets read every size and distance from here and contain no numbers of their own.
 * Units: px on the 1280×720 slide unless noted.
 */
export type TextRoleId = 'deckTitle' | 'section' | 'statement' | 'title' | 'heading' | 'toc' | 'body' | 'note' | 'equation' | 'meta';

export interface RoleStyle { size: number; lineHeight: number; weight?: number; color: string; paraGap?: number }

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
    table: { steps: number[] };
    equation: { steps: number[] };
  };
  image: { minHeight: number; maxUpscale: number };
}

const INK = '#1F2328', BODY = '#24292F', MUTED = '#5B6470', ACCENT = '#1F4E8C';

export const DEFAULT_DESIGN: DesignTokens = {
  text: {
    deckTitle: { size: 64, lineHeight: 1.2, weight: 700, color: INK },
    section: { size: 56, lineHeight: 1.25, weight: 700, color: ACCENT },
    statement: { size: 44, lineHeight: 1.4, weight: 700, color: INK },
    title: { size: 40, lineHeight: 1.25, weight: 700, color: INK },
    heading: { size: 28, lineHeight: 1.35, weight: 700, color: ACCENT },
    toc: { size: 28, lineHeight: 1.4, color: BODY, paraGap: 0.7 },
    body: { size: 24, lineHeight: 1.45, color: BODY, paraGap: 0.45 },
    note: { size: 24, lineHeight: 1.45, color: BODY, paraGap: 0.45 },
    equation: { size: 32, lineHeight: 1.4, color: INK, paraGap: 0.5 },
    meta: { size: 24, lineHeight: 1.5, color: MUTED },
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
    text: { ...t.text, body: step(t.text.body, 20), note: step(t.text.note, 20), toc: step(t.text.toc, 22), heading: step(t.text.heading, 24) },
    space: { ...t.space, title: Math.round(t.space.title * 0.75), row: Math.round(t.space.row * 0.75), block: Math.round(t.space.block * 0.75) },
  };
}
