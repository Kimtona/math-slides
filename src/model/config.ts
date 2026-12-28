import { parseHex, presetHex } from './colors';
import { DEFAULT_FONT, SLIDE_FONTS, isSlideFont, type SlideFont } from './fonts';
import { DEFAULT_RADIUS_PRESET } from './imageCrop';
import { LEGACY_TYPOGRAPHY, TYPOGRAPHY } from './typography';

/**
 * The user configuration file (`config.txt`): a Ghostty-style `key = value` list of CREATION DEFAULTS.
 * Pure model — no Electron, no storage. The file itself is read/written by the Electron main process
 * (electron/main.cjs) and applied by src/store/configFile.ts.
 *
 * Rule that keeps old presentations safe: a configured value is read only at the moment an element is created and
 * is then stored in the element itself (font size, shape fill, ...). It is never consulted when rendering, so
 * changing the file can never restyle existing content. The built-in constants (TYPOGRAPHY, DEFAULT_FONT, ...)
 * remain the fallback for everything that does not store its own value.
 */
export interface Config {
  /** Font (a SLIDE_FONTS id) for newly created text. */
  font: SlideFont;
  /** px on the 1280×720 slide: `#`, `##`, `###` headings and body text (`####`, new text boxes, tables, shape text). */
  heading1: number;
  heading2: number;
  heading3: number;
  bodySize: number;
  /** Captions, sources and slide numbers. */
  captionSize: number;
  /** `null` = no fill. */
  shapeFill: string | null;
  shapeStroke: string;
  /** px */
  shapeStrokeWidth: number;
  /** px — the Corner Radius preset button. */
  imageRadiusPreset: number;
}

/** Shape defaults of a new shape when nothing is configured (no fill, thin black outline). */
export const BUILTIN_SHAPE = { fill: null, stroke: presetHex('Black'), strokeWidth: 1 } as const;

export const DEFAULT_CONFIG: Readonly<Config> = {
  font: DEFAULT_FONT,
  heading1: TYPOGRAPHY.h1,
  heading2: TYPOGRAPHY.h2,
  heading3: TYPOGRAPHY.h3,
  bodySize: TYPOGRAPHY.body,
  captionSize: TYPOGRAPHY.caption,
  shapeFill: BUILTIN_SHAPE.fill,
  shapeStroke: BUILTIN_SHAPE.stroke,
  shapeStrokeWidth: BUILTIN_SHAPE.strokeWidth,
  imageRadiusPreset: DEFAULT_RADIUS_PRESET,
};

export interface ConfigError { line: number; key?: string; message: string }
export type ParseResult = { ok: true; config: Config } | { ok: false; errors: ConfigError[] };

export const FONT_SIZE_RANGE = [6, 300] as const; // the font-size box of the toolbar
/** Slide numbers and sources stand in the margin below the content: there is no room for more. */
export const CAPTION_SIZE_RANGE = [6, 40] as const;
const STROKE_RANGE = [0.5, 50] as const;
const RADIUS_RANGE = [0, 1000] as const;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** `80` or `80px` (bare = the editor's px, as shown in the toolbar), or `60pt`. 1pt = 4/3 px. Throws a message string for anything else. */
function parseLength(raw: string, [min, max]: readonly [number, number]): number {
  const m = /^(\d+(?:\.\d+)?)\s*([a-z]*)$/i.exec(raw);
  if (!m) throw `"${raw}" is not a number with an optional px/pt unit`;
  const unit = m[2].toLowerCase();
  if (unit !== '' && unit !== 'px' && unit !== 'pt') throw `unsupported unit "${m[2]}" (use px or pt)`;
  const px = round2(unit === 'pt' ? (Number(m[1]) * 4) / 3 : Number(m[1]));
  if (!Number.isFinite(px) || px < min || px > max) throw `${raw} is out of range (${min}–${max}px)`;
  return px;
}

const color = (raw: string): string => {
  const hex = parseHex(raw);
  if (!hex) throw `"${raw}" is not a HEX color like #000000`;
  return hex;
};

type Setter = (c: Config, raw: string) => void;
const KEYS: Record<string, Setter> = {
  font: (c, raw) => {
    const f = SLIDE_FONTS.find((x) => x.id.toLowerCase() === raw.toLowerCase())?.id;
    if (!f || !isSlideFont(f)) throw `unknown font "${raw}" (available: ${SLIDE_FONTS.map((x) => x.id).join(', ')})`;
    c.font = f;
  },
  'heading-1': (c, raw) => { c.heading1 = parseLength(raw, FONT_SIZE_RANGE); },
  'heading-2': (c, raw) => { c.heading2 = parseLength(raw, FONT_SIZE_RANGE); },
  'heading-3': (c, raw) => { c.heading3 = parseLength(raw, FONT_SIZE_RANGE); },
  'body-size': (c, raw) => { c.bodySize = parseLength(raw, FONT_SIZE_RANGE); },
  'caption-size': (c, raw) => { c.captionSize = parseLength(raw, CAPTION_SIZE_RANGE); },
  'shape-fill': (c, raw) => { c.shapeFill = raw.toLowerCase() === 'none' ? null : color(raw); },
  'shape-stroke': (c, raw) => { c.shapeStroke = color(raw); },
  'shape-stroke-width': (c, raw) => { c.shapeStrokeWidth = parseLength(raw, STROKE_RANGE); },
  'image-radius-preset': (c, raw) => { c.imageRadiusPreset = parseLength(raw, RADIUS_RANGE); },
};
export const CONFIG_KEYS = Object.keys(KEYS);

/**
 * Parse the whole file or nothing: any problem (unknown/duplicate key, bad value, line without `=`) is reported with
 * its line number and the result is `ok: false`, so a reload can keep the previous configuration.
 * Syntax: `key = value`; blank lines and lines starting with `#` are ignored (there are no trailing comments, because
 * a value may itself start with `#`, e.g. a color). Keys that are absent keep the built-in default.
 */
export function parseConfig(text: string): ParseResult {
  const config: Config = { ...DEFAULT_CONFIG };
  const errors: ConfigError[] = [];
  const seen = new Map<string, number>();
  text.replace(/^﻿/, '').split(/\r\n|\r|\n/).forEach((rawLine, i) => {
    const line = i + 1;
    const t = rawLine.trim();
    if (!t || t.startsWith('#')) return;
    const eq = t.indexOf('=');
    if (eq < 0) return void errors.push({ line, message: `expected "key = value", got "${t}"` });
    const key = t.slice(0, eq).trim(), value = t.slice(eq + 1).trim();
    if (!key) return void errors.push({ line, message: 'missing key before "="' });
    const set = Object.prototype.hasOwnProperty.call(KEYS, key) ? KEYS[key] : undefined;
    if (!set) return void errors.push({ line, key, message: `unknown key "${key}"` });
    if (seen.has(key)) return void errors.push({ line, key, message: `duplicate ${key} (first set on line ${seen.get(key)})` });
    seen.set(key, line);
    if (!value) return void errors.push({ line, key, message: `${key} has no value` });
    try { set(config, value); } catch (e) { errors.push({ line, key, message: `invalid ${key}: ${String(e)}` }); }
  });
  if (errors.length) return { ok: false, errors };
  // Files from before 1.4 (no caption-size yet) list the built-in sizes of that time. Untouched ones follow the built-in sizes of today.
  if (!seen.has('caption-size')) for (const [key, was, now] of OLD_SIZES) if (config[key] === was) config[key] = now;
  return { ok: true, config };
}

/** A file from before 1.4 that lists sizes of that time which no longer apply as written. */
export function hasOldSizes(text: string): boolean {
  const now = parseConfig(text), marked = parseConfig(`${text}\ncaption-size = ${TYPOGRAPHY.caption}`); // with the key, every line counts as written
  return now.ok && marked.ok && OLD_SIZES.some(([key]) => now.config[key] !== marked.config[key]);
}

const OLD_SIZES = [['heading1', LEGACY_TYPOGRAPHY.h1, TYPOGRAPHY.h1], ['heading2', LEGACY_TYPOGRAPHY.h2, TYPOGRAPHY.h2], ['heading3', LEGACY_TYPOGRAPHY.h3, TYPOGRAPHY.h3]] as const;

// ---------- editing the file (Settings) ----------

/** The text sizes and their keys in the file. */
const SIZE_KEYS = { heading1: 'heading-1', heading2: 'heading-2', heading3: 'heading-3', bodySize: 'body-size', captionSize: 'caption-size' } as const;
export type SizeSettings = Pick<Config, keyof typeof SIZE_KEYS>;

/**
 * The file with these sizes set. Only the lines of the sizes change; comments, other settings and their order stay. All five sizes
 * are written out, so the file says what applies. Null when the file has errors: those are for the user to fix, not to write over.
 */
export function withSizeSettings(text: string | null, sizes: Partial<SizeSettings> = {}): string | null {
  const src = text ?? configTemplate(), now = parseConfig(src);
  if (!now.ok) return null;
  const eol = src.includes('\r\n') ? '\r\n' : '\n', lines = src.split(/\r\n|\r|\n/);
  const at = (key: string) => lines.findIndex((l) => l.replace(/^\uFEFF/, '').trim().split('=')[0].trim() === key);
  let last = -1;
  for (const [name, key] of Object.entries(SIZE_KEYS) as [keyof SizeSettings, string][]) {
    const value = sizes[name] ?? now.config[name], i = at(key), line = `${key} = ${value}`;
    if (i < 0) { last = last < 0 ? lines.length - (lines[lines.length - 1] === '' ? 1 : 0) : last + 1; lines.splice(last, 0, line); }
    else { if (parseLength(lines[i].slice(lines[i].indexOf('=') + 1).trim(), FONT_SIZE_RANGE) !== value) lines[i] = line; last = i; } // `60pt` stays as written
  }
  return lines.join(eol);
}

/** What a typed size means: a number within the limits of config.txt, or null. */
export function readSize(raw: string, key: keyof SizeSettings): number | null {
  try { return /^\s*\d+(\.\d+)?\s*$/.test(raw) ? parseLength(raw.trim(), key === 'captionSize' ? CAPTION_SIZE_RANGE : FONT_SIZE_RANGE) : null; } catch { return null; }
}

/** One-line description of the first error, for the toast: `Config error on line 5: invalid heading-2: ...`. */
export function describeConfigErrors(errors: ConfigError[]): string {
  const [first] = errors;
  return `Config error on line ${first.line}: ${first.message}` + (errors.length > 1 ? ` (+${errors.length - 1} more)` : '');
}

/**
 * The file created by "Open Configuration" when none exists; its values are the built-in defaults. Deliberately
 * minimal: units, defaults, reset and error behavior are documented in the README, not in the file.
 */
export function configTemplate(): string {
  const d = DEFAULT_CONFIG;
  return `# ✦ MathSlides Configuration
# Changes apply to new elements. Save and press Cmd+Shift+, to reload.

# ✎ Typography
font = ${d.font}
heading-1 = ${d.heading1}
heading-2 = ${d.heading2}
heading-3 = ${d.heading3}
body-size = ${d.bodySize}
caption-size = ${d.captionSize}

# ◇ Shapes
shape-fill = ${d.shapeFill ?? 'none'}
shape-stroke = ${d.shapeStroke}
shape-stroke-width = ${d.shapeStrokeWidth}px

# ▧ Images
image-radius-preset = ${d.imageRadiusPreset}px
`;
}

// ---------- active configuration (in-memory; the file is the source of truth) ----------

let active: Config = { ...DEFAULT_CONFIG };
const listeners = new Set<() => void>();

export const getConfig = (): Readonly<Config> => active;
export const subscribeConfig = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** Atomically replace the active configuration (a complete, already validated Config). */
export function setConfig(next: Config) {
  active = { ...next };
  listeners.forEach((l) => l());
}
export const resetConfig = () => setConfig(DEFAULT_CONFIG);
