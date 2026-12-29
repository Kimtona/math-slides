/**
 * All color definitions live in this file.
 *
 * PRESET_COLORS: base named colors for defaults (presetHex).
 * Red/Blue/Green are matplotlib's default "tab:" colors, so slides match typical plots.
 */
export const PRESET_COLORS = [
  { name: 'Black', hex: '#000000' },
  { name: 'Dark Gray', hex: '#404040' },
  { name: 'Light Gray', hex: '#BFBFBF' },
  { name: 'White', hex: '#FFFFFF' },
  { name: 'Red', hex: '#D62728' },
  { name: 'Blue', hex: '#1F77B4' },
  { name: 'Green', hex: '#2CA02C' },
] as const;

export const presetHex = (name: (typeof PRESET_COLORS)[number]['name']) =>
  PRESET_COLORS.find((c) => c.name === name)!.hex;

export const sameColor = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase();

// ---------- text color palette (Text Color button) and highlight palette ----------

/** Static for now: a future deck theme can supply columns with this same shape. */
export interface ThemeColorColumn { name: string; base: string; shades: readonly string[] }
export const THEME_COLORS: readonly ThemeColorColumn[] = [
  { name: 'White', base: '#FFFFFF', shades: ['#F8FAFC', '#F1F5F9', '#E2E8F0', '#CBD5E1', '#94A3B8'] },
  { name: 'Black', base: '#000000', shades: ['#D4D4D8', '#A1A1AA', '#71717A', '#3F3F46', '#18181B'] },
  { name: 'Gray', base: '#64748B', shades: ['#F1F5F9', '#CBD5E1', '#94A3B8', '#475569', '#1E293B'] },
  { name: 'Blue', base: '#3B82F6', shades: ['#DBEAFE', '#93C5FD', '#60A5FA', '#2563EB', '#1E3A8A'] },
  { name: 'Cyan', base: '#06B6D4', shades: ['#CFFAFE', '#67E8F9', '#22D3EE', '#0891B2', '#164E63'] },
  { name: 'Orange', base: '#F97316', shades: ['#FFEDD5', '#FDBA74', '#FB923C', '#EA580C', '#7C2D12'] },
  { name: 'Green', base: '#22C55E', shades: ['#DCFCE7', '#86EFAC', '#4ADE80', '#16A34A', '#14532D'] },
  { name: 'Teal', base: '#14B8A6', shades: ['#CCFBF1', '#5EEAD4', '#2DD4BF', '#0D9488', '#134E4A'] },
  { name: 'Purple', base: '#8B5CF6', shades: ['#EDE9FE', '#C4B5FD', '#A78BFA', '#7C3AED', '#4C1D95'] },
  { name: 'Rose', base: '#F43F5E', shades: ['#FFE4E6', '#FDA4AF', '#FB7185', '#E11D48', '#881337'] },
];

/** Fixed quick-access hues, independent of presentation themes. */
export const STANDARD_COLORS = [
  { name: 'Red', hex: '#DC2626' }, { name: 'Orange', hex: '#F97316' },
  { name: 'Yellow', hex: '#FACC15' }, { name: 'Light Green', hex: '#A3E635' },
  { name: 'Green', hex: '#16A34A' }, { name: 'Cyan', hex: '#06B6D4' },
  { name: 'Blue', hex: '#2563EB' }, { name: 'Purple', hex: '#9333EA' },
  { name: 'Pink', hex: '#EC4899' },
] as const;

export const HIGHLIGHT_COLORS = [
  { name: 'Yellow', hex: '#FEF08A' }, { name: 'Light Green', hex: '#D9F99D' },
  { name: 'Light Cyan', hex: '#BAE6FD' }, { name: 'Light Pink', hex: '#FBCFE8' },
  { name: 'Light Purple', hex: '#DDD6FE' }, { name: 'Light Gray', hex: '#E2E8F0' },
] as const;

/** Accept only opaque RGB HEX; shorthand expands without changing its color. */
export function parseHex(value: string): string | null {
  const hex = value.trim().replace(/^#/, '');
  if (/^[\da-f]{6}$/i.test(hex)) return '#' + hex.toUpperCase();
  if (/^[\da-f]{3}$/i.test(hex)) return '#' + [...hex].map((c) => c + c).join('').toUpperCase();
  return null;
}

// ---------- opacity ----------
// A color stays one string everywhere: `#RRGGBB` is opaque (all colors saved before opacity existed), `#RRGGBBAA` is translucent.

const byte = (n: number) => Math.round(n).toString(16).padStart(2, '0').toUpperCase();

/** HEX with or without alpha, or the rgb()/rgba() a browser writes for it → `#RRGGBB`, or `#RRGGBBAA` when translucent. */
export function parseColor(value: string): string | null {
  const v = value.trim(), hex = parseHex(v);
  if (hex) return hex;
  if (/^#[\da-f]{8}$/i.test(v)) return v.toUpperCase().replace(/^(.{7})FF$/, '$1');
  const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(v);
  if (!m || m.slice(1, 4).some((n) => Number(n) > 255)) return null;
  const alpha = byte(Math.min(1, m[4] === undefined ? 1 : Number(m[4])) * 255);
  return '#' + m.slice(1, 4).map((n) => byte(Number(n))).join('') + (alpha === 'FF' ? '' : alpha);
}

/** Browser HTML/clipboard parsing may serialize the same RGB color instead of HEX. */
export const normalizeTextColor = (value: string): string => parseColor(value) ?? value.toLowerCase();

/** 0 (invisible) to 100 (opaque). Anything that is not a translucent color counts as opaque. */
export function opacityOf(color: string): number {
  const c = parseColor(color);
  return c?.length === 9 ? Math.round((parseInt(c.slice(7), 16) / 255) * 100) : 100;
}

/** The same color without its opacity. */
export const opaque = (color: string): string => (opacityOf(color) < 100 ? parseColor(color)!.slice(0, 7) : color);

export function withOpacity(color: string, percent: number): string {
  const c = parseColor(color);
  if (!c || percent === opacityOf(c)) return color;
  return percent >= 100 ? c.slice(0, 7) : c.slice(0, 7) + byte((Math.max(0, percent) / 100) * 255);
}

/** `#1F77B4`, or `#1F77B4 50%` when translucent. */
export const colorLabel = (color: string): string => (opacityOf(color) < 100 ? `${opaque(color)} ${opacityOf(color)}%` : color);

// ---------- accent color of the design ----------

const rgb = (hex: string) => { const n = parseInt(hex.slice(1, 7), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const toHex = (c: number[]) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
const lum = (hex: string) => { const [r, g, b] = rgb(hex).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

/** Very light background in the hue of a color; equally light for every color. */
export function accentTint(hex: string): string {
  const c = rgb(hex), max = Math.max(...c), min = Math.min(...c), L = 0.957 * 255;
  // Same hue as the accent, lightness of the standard section background, a bit less saturated than the accent itself.
  const sat = max === min ? 0 : Math.min(0.5, (max - min) / (255 - Math.abs(max + min - 255)) * 0.86), spread = sat * (255 - Math.abs(2 * L - 255));
  return toHex(c.map((v) => L + (max === min ? 0 : ((v - (max + min) / 2) / (max - min)) * spread)));
}

/** The color itself, or a darker one of the same hue when text in it would be hard to read on `background` (WCAG 4.5:1). */
export function readableOn(hex: string, background: string): string {
  let out = toHex(rgb(hex));
  for (let k = 0.95; contrast(out, background) < 4.5 && k > 0; k -= 0.05) out = toHex(rgb(hex).map((v) => v * k));
  return out;
}
