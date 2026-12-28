import type { Deck, LayoutId, Slide } from '../types';
import { DEFAULT_TITLE, newSlide, newThanksSlide, newTitleSlide, newTocSlide, uid } from '../defaults';
import { newDeckDesign } from '../design';
import { applyPreset } from './remap';

// New slides start from a layout. Their empty areas are editor-only hints, so an untouched area never shows up in a talk.

export const newLayoutSlide = (preset: LayoutId = 'content'): Slide => applyPreset(newSlide(), preset);

/** `title` = text of the main title (absent = empty area). */
export function newLayoutTitleSlide(title?: string): { slide: Slide; titleId: string } {
  const { slide, titleId } = newTitleSlide(title ?? '');
  return { slide: applyPreset(slide, 'title'), titleId };
}
export const newLayoutTocSlide = (): Slide => applyPreset(newTocSlide(), 'toc');
export const newLayoutThanksSlide = (): Slide => applyPreset(newThanksSlide(), 'finish');

/** A new presentation: one Title Slide in the standard design. */
export function newPresentation(): Deck {
  const { slide, titleId } = newLayoutTitleSlide(DEFAULT_TITLE);
  return { version: 1, id: uid(), title: DEFAULT_TITLE, slides: [slide], titleElementId: titleId, design: newDeckDesign() };
}
