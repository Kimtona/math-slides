import type { ID, PMNode, Slide, SlideElement, TextElement } from '../types';
import { newText, textDoc } from '../defaults';
import { areaNames, isSlotted, layoutRoot } from './presets';

/**
 * The room of empty areas. The hint of an empty area, the box opened in it and the first typed letter all have the size of one stand-in,
 * and the engine lays out exactly these stand-ins, so going from one to the next cannot move anything.
 */

/** Nothing typed (an equation without LaTeX counts as nothing, unlike isDocEmpty). */
export const isBlank = (n: PMNode): boolean => (n.type.startsWith('math') ? !n.attrs?.latex?.trim() : n.type === 'text' ? !n.text?.trim() : (n.content ?? []).every(isBlank));

/** Takes the place of the content of an empty area; never part of a slide. */
export const standIn = (area: string): TextElement => ({
  ...newText(0, 0, { doc: textDoc(...(area === 'media' ? Array(6).fill('x') : ['x'])) }), id: `hint-${area}`, slot: { area, order: 0 },
});

/** Areas with an element in them. A box that is open but still blank does not count when `typed` is set. */
const filledAreas = (slide: Slide, typed = false) => new Set(slide.elements.filter((e) => isSlotted(slide, e) && !(typed && e.type === 'text' && isBlank(e.doc))).map((e) => e.slot!.area));

/**
 * Empty areas that keep their room. In a centred stack all of them: where the title is must not depend on whether there is a subtitle.
 * Elsewhere those of `layout.held`; the others leave no hole.
 */
export function roomOf(slide: Slide): string[] {
  const root = layoutRoot(slide);
  if (!root) return [];
  const names = root.kind === 'rows' && root.valign === 'center' ? areaNames(root) : slide.layout!.held ?? [];
  if (!names.length) return names;
  const filled = filledAreas(slide);
  return names.filter((n) => !filled.has(n));
}

const withHeld = (slide: Slide, held: string[]): Slide => {
  const { held: old, ...layout } = slide.layout!;
  return (old ?? []).join() === held.join() ? slide : { ...slide, layout: held.length ? { ...layout, held } : layout };
};

/** Forgets held room that got content, and all of it once there is nothing left it was held for. */
export function tidyRoom(slide: Slide): Slide {
  const held = slide.layout?.held;
  if (!held) return slide;
  const filled = filledAreas(slide, true);
  return withHeld(slide, [...filledAreas(slide)].some((n) => n !== 'title') ? held.filter((n) => !filled.has(n)) : []);
}

/**
 * Text was typed into an empty area, or an area was emptied by deleting its text: whatever room was seen around it stays. Only areas
 * whose room some content depends on are remembered (a heading above a text, not an empty text at the end).
 * `seen` = the areas that had room on screen; `place` lays out a slide.
 */
export function holdRoom(slide: Slide, seen: string[], place: (s: Slide) => SlideElement[]): Slide {
  const where = (s: Slide) => JSON.stringify(place(s).filter((e) => isSlotted(slide, e)).map((e) => [e.id, e.x, e.y, e.w, e.h]));
  const filled = filledAreas(slide);
  let held = [...new Set([...(slide.layout!.held ?? []), ...seen])].filter((n) => !filled.has(n));
  const want = where(withHeld(slide, held));
  for (const n of [...held]) { const less = held.filter((x) => x !== n); if (where(withHeld(slide, less)) === want) held = less; }
  return withHeld(slide, held);
}

/** Whether the text box `id` holds something; null when it is no text of the layout. */
export function typedIn(slide: Slide | undefined, id: ID): { area: string; content: boolean } | null {
  const el = slide?.elements.find((e) => e.id === id);
  return slide && el?.type === 'text' && isSlotted(slide, el) ? { area: el.slot!.area, content: !isBlank(el.doc) } : null;
}
