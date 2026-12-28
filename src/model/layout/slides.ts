import type { Deck, LayoutId, Slide } from '../types';
import { DEFAULT_TITLE, newSlide, newThanksSlide, newSlideSizes, newTitleSlide, newTocSlide, uid, withDeckSizes } from '../defaults';
import { sizesOfDeck } from '../deckDesign';
import { newDeckDesign } from '../design';
import { layoutRoot } from './presets';
import { applyPreset } from './remap';

// New slides start from a layout. Their empty areas are editor-only hints, so an untouched area never shows up in a talk.

/** Sizes the user changed in Settings after the open presentation was made apply to the slides added from then on. */
const sized = (s: Slide): Slide => { const sizes = newSlideSizes(); return s.layout && sizes && layoutRoot(s) ? { ...s, layout: { ...s.layout, sizes } } : s; };

export const newLayoutSlide = (preset: LayoutId = 'content'): Slide => sized(applyPreset(newSlide(), preset));

/** `title` = text of the main title (absent = empty area). */
export function newLayoutTitleSlide(title?: string): { slide: Slide; titleId: string } {
  const { slide, titleId } = newTitleSlide(title ?? '');
  return { slide: sized(applyPreset(slide, 'title')), titleId };
}
export const newLayoutTocSlide = (): Slide => sized(applyPreset(newTocSlide(), 'toc'));
export const newLayoutThanksSlide = (): Slide => sized(applyPreset(newThanksSlide(), 'finish'));

/** A new presentation: one Title Slide in the standard design. */
export function newPresentation(): Deck {
  const design = newDeckDesign(), { slide, titleId } = withDeckSizes(sizesOfDeck({ design }), () => newLayoutTitleSlide(DEFAULT_TITLE));
  return { version: 1, id: uid(), title: DEFAULT_TITLE, slides: [slide], titleElementId: titleId, design };
}
