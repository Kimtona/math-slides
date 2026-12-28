import type { Deck, Slide, SlideElement } from './types';
import { SLIDE_H, SLIDE_W } from './types';
import { DEFAULT_TEXT_COLOR } from './defaults';
import { presetHex } from './colors';
import { accentInk } from './design';
import { isSlotted, layoutRoot } from './layout/presets';

/**
 * Presentation Theme Color — one presentation-level value (`Deck.themeColor`, absent = White) that drives
 * structural decorations: title band, content-slide header band, section-divider background and a thin
 * footer accent. Decorations are *derived* at render/export time from this file's layout, never stored
 * as slide elements, and never recolor user content. White = no decorations (the plain default look).
 */
export const THEME_WHITE = '#FFFFFF';
export const HEADER_H = 120;
export const FOOTER_ACCENT_H = 8;

export const themeColorOf = (deck: Pick<Deck, 'themeColor'>) => deck.themeColor ?? THEME_WHITE;
export const isThemed = (deck: Pick<Deck, 'themeColor'>) => themeColorOf(deck).toUpperCase() !== THEME_WHITE;

const channel = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
/** WCAG relative luminance of #rrggbb. */
export function luminance(hex: string): number {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
/** Black or white text, whichever has the higher contrast on `background`. */
export function getReadableTextColor(background: string): '#000000' | '#FFFFFF' {
  const l = luminance(background);
  return (1.05) / (l + 0.05) > (l + 0.05) / 0.05 ? '#FFFFFF' : '#000000';
}

export interface ThemeRect { name: string; x: number; y: number; w: number; h: number }
export interface ThemeLayout { color: string; fg: string; rects: ThemeRect[] }

type ThemeDeck = Pick<Deck, 'themeColor' | 'titleElementId'>;

/** The slide's main title element: the deck's linked title, or (inserted Title Slides) the first text box. Older decks have no 'title' kind: their first slide is found through the link. */
function titleElementOf(deck: ThemeDeck, slide: Slide): SlideElement | undefined {
  const linked = deck.titleElementId ? slide.elements.find((e) => e.id === deck.titleElementId) : undefined;
  return linked ?? (slide.kind === 'title' ? slide.elements.find((e) => e.type === 'text') : undefined);
}
const isTitleSlide = (deck: ThemeDeck, slide: Slide) => (layoutRoot(slide) ? TITLE_LAYOUTS.has(slide.layout!.preset) : !!titleElementOf(deck, slide));
const TITLE_LAYOUTS = new Set(['title', 'title-left']), CENTER_LAYOUTS = new Set(['takeaway', 'finish']);
/** Section divider: the generated Part n slides and the section layout (the theme fills the whole slide). */
export const isSectionSlide = (slide: Pick<Slide, 'kind' | 'layout'>) => slide.kind === 'subtitle' || slide.layout?.preset === 'section';
/** The title of a slide with a layout. */
const layoutTitle = (slide: Slide) => (layoutRoot(slide) ? slide.elements.find((e) => e.type === 'text' && e.slot?.area === 'title') : undefined);

/** Where the theme paints on this slide (null = nothing, e.g. White theme). */
export function themeLayout(deck: ThemeDeck, slide: Slide): ThemeLayout | null {
  if (!isThemed(deck)) return null;
  const color = themeColorOf(deck), fg = getReadableTextColor(color);
  if (isSectionSlide(slide)) return { color, fg, rects: [{ name: 'Theme Section Background', x: 0, y: 0, w: SLIDE_W, h: SLIDE_H }] };
  const rects: ThemeRect[] = [];
  const footer: ThemeRect = { name: 'Theme Footer Accent', x: 0, y: SLIDE_H - FOOTER_ACCENT_H, w: SLIDE_W, h: FOOTER_ACCENT_H };
  const placed = layoutTitle(slide);
  if (isTitleSlide(deck, slide)) {
    const t = layoutRoot(slide) ? placed : titleElementOf(deck, slide);
    const pad = slide.layout?.cover ? 6 : 24; // the line above the title and the subtitle stay outside the band
    if (t) rects.push({ name: 'Theme Title Band', x: 48, y: Math.max(0, t.y - pad), w: SLIDE_W - 96, h: t.h + 2 * pad });
  } else if (slide.kind !== 'thanks' && !CENTER_LAYOUTS.has(slide.layout?.preset ?? '')) {
    // The band follows a title that takes two lines (it ends halfway to the content below).
    rects.push({ name: 'Theme Header Band', x: 0, y: 0, w: SLIDE_W, h: placed ? Math.max(HEADER_H - 6, placed.y + placed.h + 12) : HEADER_H });
  }
  rects.push(footer);
  return { color, fg, rects };
}

const TEMPLATE_DARK = new Set([DEFAULT_TEXT_COLOR.toLowerCase(), presetHex('Dark Gray').toLowerCase()]);

/**
 * Text drawn directly on a theme-colored area gets the readable foreground — but only when its box color is
 * still a default (black / template dark gray, or the design's color on a slide with a layout). Colors the user
 * chose (box or run colors) are never touched.
 */
export function themedTextColor(deck: ThemeDeck, slide: Slide, el: SlideElement): string | null {
  if (el.type !== 'text') return null;
  const byDesign = isSlotted(slide, el) && !el.styleOverrides?.includes('color');
  if (!byDesign && !TEMPLATE_DARK.has(el.style.color.toLowerCase())) return null;
  const layout = themeLayout(deck, slide);
  if (!layout) return null;
  if (isSectionSlide(slide)) return layout.fg;
  if (byDesign) return el.slot!.area === 'title' && !CENTER_LAYOUTS.has(slide.layout!.preset) ? layout.fg : null;
  if (isTitleSlide(deck, slide)) return !layoutRoot(slide) && el.id === titleElementOf(deck, slide)?.id ? layout.fg : null;
  const band = layout.rects.find((r) => r.name === 'Theme Header Band');
  return band && el.y >= 0 && el.y + el.h <= band.h + 8 ? layout.fg : null;
}

export const TODO_FALLBACK_ACCENT = '#2F6FEB';
/** Checked Todo checkbox fill: the Theme Color when it shows up on white, else the editor accent (never invisible). */
export function todoAccent(deck: Pick<Deck, 'themeColor' | 'design'>): string {
  const c = themeColorOf(deck);
  return isThemed(deck) && 1.05 / (luminance(c) + 0.05) >= 2.5 ? c : deck.design?.accent ? accentInk(deck.design.accent) : TODO_FALLBACK_ACCENT;
}
