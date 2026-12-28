import type { Deck, ID, Slide } from './types';
import { plainText } from '../editor/docUtils';

/** Links to a slide of the same presentation are stored as `#slide-<slide id>`: they follow the slide when slides are moved. */
const PREFIX = '#slide-';
export const slideHref = (id: ID) => PREFIX + id;
export const linkedSlideId = (href: string): ID | null => (href.startsWith(PREFIX) ? href.slice(PREFIX.length) : null);

/** A slide link whose slide was deleted (or that was pasted from another presentation). */
export const isDeadLink = (deck: Pick<Deck, 'slides'>, href: string): boolean => {
  const id = linkedSlideId(href);
  return id !== null && !deck.slides.some((s) => s.id === id);
};

/** What a slide is called in the list of link targets: its title, else its topmost text. */
export function slideLabel(slide: Slide): string {
  const texts = slide.elements.filter((e) => e.type === 'text' && plainText(e.doc).trim());
  const first = texts.find((e) => e.slot?.area === 'title') ?? texts.sort((a, b) => a.y - b.y)[0];
  return first?.type === 'text' ? plainText(first.doc).trim().replace(/\s+/g, ' ').slice(0, 80) : '제목 없음';
}
