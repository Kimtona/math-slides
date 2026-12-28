import type { ShapeElement, Slide, SlideElement } from './types';
import { shapeTextStyle } from './defaults';
import { isDocEmpty } from '../editor/docUtils';

/**
 * Limited Auto Fit of the text inside a shape: the largest of a few sizes that fits, always tried from the wanted one, so the text
 * grows back when the shape does. Never below MIN; what still does not fit is reported in the editor. Shapes without `autoFit`
 * (older files, a size set by hand) are left alone.
 */
const MIN = 16;
const STEPS = [1, 0.92, 0.84, 0.76, 0.68];

export const fitSizes = (wanted: number): number[] => {
  const min = Math.min(MIN, wanted);
  return [...new Set([...STEPS.map((k) => Math.max(min, Math.round(wanted * k))), min])];
};

type Fits = (el: ShapeElement) => boolean;
const withSize = (e: ShapeElement, fontSize: number): ShapeElement =>
  (shapeTextStyle(e).fontSize === fontSize ? e : { ...e, textStyle: { ...shapeTextStyle(e), fontSize } });
export const hasFit = (e: SlideElement): e is ShapeElement & { autoFit: number } => e.type === 'shape' && !!e.autoFit && !!e.doc && !isDocEmpty(e.doc);

export function fitShape(e: ShapeElement & { autoFit: number }, fits: Fits): ShapeElement {
  let last = e as ShapeElement;
  for (const size of fitSizes(e.autoFit)) { last = withSize(e, size); if (fits(last)) break; }
  return last;
}

/** Fits the shapes an edit touched. A size the user set in this edit ends Auto Fit for that shape. Same object when nothing changed. */
export function fitShapes(slide: Slide, before: Slide | undefined, fits: Fits): Slide {
  let changed = false;
  const elements = slide.elements.map((e): SlideElement => {
    if (e.type !== 'shape' || !e.autoFit) return e;
    const old = before?.elements.find((x) => x.id === e.id);
    if (old === e) return e;
    let next: ShapeElement = e;
    if (old?.type === 'shape' && old.autoFit === e.autoFit && shapeTextStyle(old).fontSize !== shapeTextStyle(e).fontSize) { const { autoFit: _, ...rest } = e; next = rest; }
    else if (hasFit(e)) next = fitShape(e, fits);
    if (next !== e) changed = true;
    return next;
  });
  return changed ? { ...slide, elements } : slide;
}
