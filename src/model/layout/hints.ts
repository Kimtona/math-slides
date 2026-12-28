import type { Box, LayoutId, Slide, TextElement } from '../types';
import type { TextRoleId } from '../design';
import { newText, textDoc } from '../defaults';
import { layoutSlide, type LayoutContext } from './engine';
import { areaNames, findArea, isSlotted, layoutRoot } from './presets';

/** An empty area shown in the editor only ("제목", "이미지"); never stored, so it cannot end up in a presentation or an export. */
export interface AreaHint { area: string; kind: 'text' | 'media' | 'equation' | 'code'; role: TextRoleId; align: 'left' | 'center'; label: string; box: Box; /** No room of its own: drawn as a small button above the content. */ compact: boolean }

const LABELS: Record<string, string> = { meta: '부제 · 발표자', media: '이미지 또는 표', lead: '설명', equation: '수식', code: '코드' };
/** The last line of these layouts says what the slide shows. */
const CONCLUDING: LayoutId[] = ['compare', 'result'];
const TITLES: Partial<Record<LayoutId, string>> = { title: '발표 제목', 'title-left': '발표 제목', section: '섹션 제목', takeaway: '핵심 메시지' };
const PILL = { h: 20, up: 25 };

export function areaHints(slide: Slide, ctx: LayoutContext): AreaHint[] {
  const root = layoutRoot(slide);
  if (!root || slide.kind === 'subtitle' || slide.kind === 'references') return []; // generated slides have nothing to fill in
  const filled = slide.elements.filter((e) => isSlotted(slide, e));
  const empty = areaNames(root).filter((n) => !filled.some((e) => e.slot!.area === n));
  if (!empty.length) return [];
  // Lay the slide out once more with a stand-in in every empty area: that is where the content would go.
  const standIns = empty.map((area): TextElement => ({
    ...newText(0, 0, { doc: textDoc(...(area === 'media' ? Array(6).fill('x') : ['x'])) }), id: `hint-${area}`, slot: { area, order: 0 },
  }));
  const areas = layoutSlide({ ...slide, elements: [...slide.elements, ...standIns] }, ctx).areas;
  return empty.map((area) => {
    const spec = findArea(root, area)!, b = areas[area];
    const compact = filled.some((e) => e.x < b.x + b.w && b.x < e.x + e.w && e.y < b.y + b.h - 8 && b.y < e.y + e.h - 8);
    return {
      area, role: spec.text, align: spec.align ?? 'left', compact,
      kind: area === 'media' ? 'media' : area === 'equation' || area === 'code' ? area : 'text',
      label: area === 'title' ? TITLES[slide.layout!.preset] ?? '제목' : area.endsWith('-heading') ? '소제목' : area === 'body' && CONCLUDING.includes(slide.layout!.preset) ? '결론' : LABELS[area] ?? '내용',
      box: compact ? { x: b.x, y: b.y - PILL.up, w: 130, h: PILL.h } : b,
    };
  });
}
