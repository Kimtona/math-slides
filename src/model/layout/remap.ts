import { DEFAULT_DESIGN, type DesignTokens } from '../design';
import { isDefaultTextColor, TEMPLATE_TEXT } from '../defaults';
import type { LayoutId, LayoutSlot, Slide, SlideElement } from '../types';
import { isDocEmpty, plainText } from '../../editor/docUtils';
import { areaNames, isSlotted, LAYOUT_PRESETS, layoutRoot } from './presets';

/**
 * Moves the content of a slide into another layout. Nothing the user made is ever removed: content without a matching area
 * is stacked in the last one. Only untouched template texts ("내용을 입력하세요") are dropped; the editor shows hints instead.
 */
const HINT_TEXTS = new Set([TEMPLATE_TEXT.subtitle, TEMPLATE_TEXT.contentTitle, TEMPLATE_TEXT.contentBody]);

/** Marks linked to something stay with it instead of becoming content of their own. */
const slottable = (e: SlideElement) => !e.anchor && (e.type === 'text' || e.type === 'image' || e.type === 'table');
const isBlankText = (e: SlideElement) => e.type === 'text' && e.role !== 'toc' && (isDocEmpty(e.doc) || HINT_TEXTS.has(plainText(e.doc).trim()));
const isMath = (e: SlideElement) => e.type === 'text' && !!e.doc.content?.length && e.doc.content.every((n) => n.type === 'mathBlock');
const isCode = (e: SlideElement) => e.type === 'text' && !!e.doc.content?.length && e.doc.content.every((n) => n.type === 'codeBlock');
const isMedia = (e: SlideElement) => e.type === 'image' || e.type === 'table';
const isHeading = (area: string) => area.endsWith('-heading');

/** Areas in reading order: each column's heading comes right before its text. */
export function readingOrder(names: string[]): string[] {
  const col = (n: string) => n.replace(/-heading$/, '');
  const cols = [...new Set(names.map(col))];
  return cols.flatMap((c) => names.filter((n) => col(n) === c).sort((a, b) => Number(isHeading(b)) - Number(isHeading(a))));
}

/** The area new content of this kind goes to: the first empty one that suits it, else the last suitable one. */
function chooseArea(names: string[], used: Set<string>, el: SlideElement): string {
  const rest = names.filter((n) => n !== 'title' && !isHeading(n));
  const text = rest.filter((n) => n !== 'media' && n !== 'equation' && n !== 'code' && n !== 'eyebrow'); // the line above a title is only filled on purpose
  const wish = isMedia(el) ? [...rest.filter((n) => n === 'media'), ...text.slice().reverse()]
    : isMath(el) ? [...rest.filter((n) => n === 'equation'), ...text]
    : isCode(el) ? [...rest.filter((n) => n === 'code'), ...text] : text;
  const all = wish.length ? wish : rest.length ? rest : names;
  if (isMedia(el) && names.includes('media')) return 'media';
  return all.find((n) => !used.has(n)) ?? (isMedia(el) ? all[0] : all[all.length - 1]);
}

const nextOrder = (els: SlideElement[], area: string) => els.reduce((m, e) => (e.slot?.area === area ? Math.max(m, e.slot.order + 1) : m), 0);

/** Slot for one element that joins the slide's layout. */
export function slotFor(slide: Slide, el: SlideElement): LayoutSlot | null {
  const names = readingOrder(areaNames(layoutRoot(slide)));
  if (!names.length || !(slottable(el) || el.anchor && el.type !== 'shape' && el.type !== 'line' && el.type !== 'emoji')) return null;
  const placed = slide.elements.filter((e) => e.id !== el.id && isSlotted(slide, e));
  const area = chooseArea(names, new Set(placed.map((e) => e.slot!.area)), el);
  return { area, order: nextOrder(placed, area) };
}

const freed = <T extends SlideElement>(e: T): T => { const { slot: _s, captionFrame: _c, ...rest } = e; return rest as T; };

export function applyPreset(slide: Slide, preset: LayoutId, colors: DesignTokens['color'] = DEFAULT_DESIGN.color): Slide {
  const names = readingOrder(areaNames(LAYOUT_PRESETS[preset].root));
  const hadLayout = !!layoutRoot(slide);
  const oldNames = readingOrder(areaNames(layoutRoot(slide)));
  const kept = slide.elements.filter((e) => !isBlankText(e));

  // On a slide that never had a layout, text sitting on a picture, table or shape is a label of it and stays where it is.
  const label = (e: SlideElement) => e.type === 'text' && kept.some((o) => o !== e && o.type !== 'text' && o.type !== 'line' && o.type !== 'emoji'
    && e.x + e.w / 2 > o.x && e.x + e.w / 2 < o.x + o.w && e.y + e.h / 2 > o.y && e.y + e.h / 2 < o.y + o.h);
  const moving = kept.filter((e) => slottable(e) && (hadLayout ? isSlotted(slide, e) : !label(e)));
  moving.sort((a, b) => (hadLayout
    ? oldNames.indexOf(a.slot!.area) - oldNames.indexOf(b.slot!.area) || a.slot!.order - b.slot!.order
    : a.y - b.y || a.x - b.x));

  const slots = new Map<string, LayoutSlot>();
  const used = new Set<string>();
  const put = (e: SlideElement, area: string) => {
    slots.set(e.id, { area, order: [...slots.values()].filter((s) => s.area === area).length });
    used.add(area);
  };
  if (names.length) {
    // An older slide: its top text is the title, unless the template's title box was left untouched (then there is no title yet).
    const untitled = slide.elements.some((e) => e.type === 'text' && plainText(e.doc).trim() === TEMPLATE_TEXT.contentTitle);
    const title = hadLayout ? moving.filter((e) => e.slot!.area === 'title') : untitled ? [] : moving.filter((e) => e.type === 'text' && e.role !== 'toc').slice(0, 1);
    title.forEach((e) => put(e, 'title'));
    // Content whose area also exists in the new layout stays in it.
    if (hadLayout) for (const e of moving) if (!slots.has(e.id) && names.includes(e.slot!.area)) put(e, e.slot!.area);
    for (const e of moving) if (!slots.has(e.id)) put(e, chooseArea(names, used, e));
  }

  const elements = kept.map((e): SlideElement => {
    const slot = slots.get(e.id);
    if (!slot) return e.slot ? freed(e) : e;
    // A color the user gave the whole box survives the first conversion; sizes and alignment come from the design.
    const ownColor = !e.slot && e.type === 'text' && !isDefaultTextColor(e.style.color) && !e.styleOverrides?.includes('color');
    return { ...e, slot, ...(ownColor ? { styleOverrides: [...(e.styleOverrides ?? []), 'color'] } : {}) } as SlideElement;
  });

  // The preset's own background replaces another preset's, never a color the user picked.
  const bg = (id: LayoutId | undefined) => colors[(id && LAYOUT_PRESETS[id]?.background) || 'background'];
  const plain = slide.background.toLowerCase() === bg(slide.layout?.preset).toLowerCase() || slide.background.toLowerCase() === '#ffffff';
  const next: Slide = { ...slide, elements, layout: { preset, ...(LAYOUT_PRESETS[preset].earlier ? { cover: 'full' as const } : {}), ...(names.length && slide.layout?.density ? { density: slide.layout.density } : {}), ...(names.length && slide.layout?.sizes ? { sizes: slide.layout.sizes } : {}) }, background: plain ? bg(preset) : slide.background };
  if (!next.kind || next.kind === 'title' || next.kind === 'thanks') {
    const kind = preset === 'title' || preset === 'title-left' ? 'title' as const : preset === 'finish' ? 'thanks' as const : undefined;
    if (kind) next.kind = kind; else delete next.kind;
  }
  return next;
}

/** Takes elements out of the layout: they stay where they are and can be moved freely from now on. */
export const freeElement = freed;
