import { newDeckDesign, slideTokens, tokensOf } from '../../src/model/design';
import { newTitleSlide, newText } from '../../src/model/defaults';
import { applyPreset } from '../../src/model/layout/remap';
import { areaNames, findArea, LAYOUT_PRESETS, layoutRoot } from '../../src/model/layout/presets';
import { newLayoutSlide, newLayoutTitleSlide } from '../../src/model/layout/slides';
import type { Deck, LayoutId, PMNode, Slide } from '../../src/model/types';
import { layoutInfo } from '../../src/store/layout';

export interface AreaInfo { name: string; /** px at the standard size, with one line in every other area. */ size: number; w: number; /** Height when it is full, px: for pictures. */ h?: number; /** Lines that fit; absent where one or two lines are meant. */ lines?: number; /** Latin letters that fit in a line; Korean letters are about twice as wide. Absent for code and equations. */ letters?: number }
export interface LayoutDescription { id: LayoutId; areas: AreaInfo[]; ratios?: string }

const MOST = 20;
/** Mean width of a Latin letter in NanumSquare, in em. A fixed number: computers measure text up to 1% differently, and LAYOUTS.md has to be the same everywhere. */
const LETTER = 0.469;
const lines = (n: number): PMNode => ({ type: 'doc', content: Array.from({ length: n }, () => ({ type: 'paragraph', content: [{ type: 'text', text: 'Text' }] })) });
const code = (n: number): PMNode => ({ type: 'doc', content: [{ type: 'codeBlock', content: [{ type: 'text', text: Array(n).fill('code').join('\n') }] }] });
const EQUATION: PMNode = { type: 'doc', content: [{ type: 'mathBlock', attrs: { latex: 'x' } }] };

/** The layouts with the room of their areas, measured with the layout engine itself: the numbers of LAYOUTS.md. */
export function describeLayouts(): LayoutDescription[] {
  const design = newDeckDesign(), canvas = document.createElement('canvas').getContext('2d')!, sample = 'The quick brown fox jumps over the lazy dog and runs on ';
  canvas.font = '100px NanumSquare';
  const seen = canvas.measureText(sample).width / sample.length / 100;
  if (Math.abs(seen / LETTER - 1) > 0.02) throw new Error(`The font of new decks has changed: a letter is ${seen.toFixed(3)} em wide. Correct LETTER in cli/engine/layouts.ts.`);
  const laid = (preset: LayoutId, fill: Record<string, number>): { deck: Deck; slide: Slide } => {
    const empty = preset === 'title' ? newLayoutTitleSlide().slide : preset === 'title-left' ? applyPreset(newTitleSlide('').slide, preset) : newLayoutSlide(preset);
    const slide: Slide = { ...empty, elements: Object.entries(fill).map(([area, n]) => ({ ...newText(64, 200, { w: 1152, doc: area === 'equation' ? EQUATION : area === 'code' ? code(n) : lines(n) }), slot: { area, order: 0 } })) };
    return { slide, deck: { version: 1, title: '', slides: [slide], design } };
  };
  return Object.values(LAYOUT_PRESETS).map(({ id, root }) => {
    const names = areaNames(root), one = Object.fromEntries(names.map((n) => [n, 1]));
    const areas = names.map((name): AreaInfo => {
      const running = ['body', 'media', 'a', 'b', 'c', 'code'].includes(name);
      let fits = 1;
      for (let n = 2; n <= MOST && running; n++) { const { deck, slide } = laid(id, { ...one, [name]: n }); if (layoutInfo(deck, slide, {}).issues.length) break; fits = n; }
      const most = laid(id, { ...one, [name]: fits }), full = layoutInfo(most.deck, most.slide, {}).areas.find((a) => a.area === name)!.box.h;
      const { deck, slide } = laid(id, one), box = layoutInfo(deck, slide, {}).areas.find((a) => a.area === name)!.box, size = slideTokens(tokensOf(deck), slide).text[findArea(layoutRoot(slide), name)!.text].size;
      return { name, size, w: Math.round(box.w), ...(running ? { h: Math.round(full), lines: fits } : {}), ...(['equation', 'code'].includes(name) ? {} : { letters: Math.floor(box.w / (size * LETTER)) }) };
    });
    const splits = findSplits(root);
    return { id, areas, ...(splits.length ? { ratios: splits.join(', ') } : {}) };
  });
}

const findSplits = (node: (typeof LAYOUT_PRESETS)[LayoutId]['root']): string[] => (!node || node.kind === 'area' ? [] : [...new Set([...(node.name ? [node.name] : []), ...node.children.flatMap(findSplits)])]);
