import type { LayoutId, Slide, SlideElement } from '../types';
import type { DesignTokens, TextRoleId } from '../design';

type Gap = 'title' | 'column' | 'row' | 'block' | 'heading';
/** 'auto' = as tall as its content; a number = share of the space that is left. */
type Size = 'auto' | number;

/** A named place for content. Its blocks are stacked top to bottom; images take the height the other blocks leave. */
export interface AreaSpec { kind: 'area'; name: string; text: TextRoleId; size: Size; align?: 'left' | 'center'; valign?: 'top' | 'center'; /** Keeps one line of room while empty, so the content below starts at the same height on every slide. */ reserve?: boolean }
/** 'rows' stacks its children vertically, 'columns' puts them side by side (a named split's proportions can be changed per slide). */
export interface SplitSpec { kind: 'rows' | 'columns'; name?: string; size: Size; gap: Gap; valign?: 'top' | 'center'; /** Ends where its texts end (but at least this tall) when something follows it, so that is not far away. */ hug?: number; children: LayoutNode[] }
export type LayoutNode = AreaSpec | SplitSpec;

export interface LayoutPreset { id: LayoutId; label: string; root: LayoutNode | null; /** The areas of slides saved before the preset got more of them (no `layout.cover`). */ earlier?: LayoutNode; background?: keyof DesignTokens['color'] }

const area = (name: string, text: TextRoleId, size: Size = 1, o: Partial<AreaSpec> = {}): AreaSpec => ({ kind: 'area', name, text, size, ...o });
const rows = (gap: Gap, children: LayoutNode[], o: Partial<SplitSpec> = {}): SplitSpec => ({ kind: 'rows', gap, size: 1, children, ...o });
const columns = (children: LayoutNode[], o: Partial<SplitSpec> = {}): SplitSpec => ({ kind: 'columns', name: 'columns', gap: 'column', size: 1, children, ...o });
const title = area('title', 'title', 'auto', { reserve: true });
const titled = (...body: LayoutNode[]) => rows('title', [title, ...body]);

/** Columns with optional headings: headings share one row, so the texts below start at the same height even if one heading wraps. */
const headed = (names: string[], o: Partial<SplitSpec> = {}) => rows('heading', [
  columns(names.map((n) => area(`${n}-heading`, 'heading')), { size: 'auto' }),
  columns(names.map((n) => area(n, 'body'))),
], o);

/** Title slide: a small line, the title, its subtitle and who/where/when, centred as one group. The subtitle is 'meta' as on all other slides. */
const cover = (align?: 'center') => rows('block', [
  rows('heading', [area('eyebrow', 'small', 'auto', { align }), area('title', 'deckTitle', 'auto', { align })], { size: 'auto' }),
  area('meta', 'meta', 'auto', { align }), area('details', 'small', 'auto', { align }),
], { valign: 'center' });

const LIST: LayoutPreset[] = [
  { id: 'title', label: '표지', root: cover('center'), earlier: rows('title', [area('title', 'deckTitle', 'auto', { align: 'center' }), area('meta', 'meta', 'auto', { align: 'center' })], { valign: 'center' }) },
  { id: 'title-left', label: '표지 (왼쪽 정렬)', root: cover(), earlier: rows('title', [area('title', 'deckTitle', 'auto'), area('meta', 'meta', 'auto')], { valign: 'center' }) },
  { id: 'toc', label: '목차', root: titled(area('body', 'toc')) },
  { id: 'section', label: '섹션', background: 'sectionBackground', root: rows('block', [area('title', 'section', 'auto', { align: 'center' }), area('meta', 'meta', 'auto', { align: 'center' })], { valign: 'center' }) },
  { id: 'content', label: '본문', root: titled(area('body', 'body')) },
  { id: 'two-column', label: '2단', root: titled(headed(['a', 'b'])) },
  { id: 'three-column', label: '3단', root: titled(headed(['a', 'b', 'c'])) },
  { id: 'two-row', label: '2행', root: titled(rows('row', [area('a', 'body'), area('b', 'body')], { name: 'rows' })) },
  { id: 'image-left', label: '왼쪽 이미지', root: titled(columns([area('media', 'body', 55), area('body', 'body', 45)])) },
  { id: 'image-right', label: '오른쪽 이미지', root: titled(columns([area('body', 'body', 45), area('media', 'body', 55)])) },
  { id: 'figure', label: '큰 그림', root: titled(rows('block', [area('body', 'body', 'auto'), area('media', 'body')])) },
  { id: 'equation', label: '수식', root: titled(rows('row', [area('lead', 'body', 'auto'), area('equation', 'equation', 'auto', { align: 'center' }), area('body', 'body', 'auto')])) },
  { id: 'code', label: '코드', root: titled(rows('row', [area('lead', 'body', 'auto'), area('code', 'body', 'auto'), area('body', 'body', 'auto')])) },
  { id: 'compare', label: '비교', root: titled(rows('row', [headed(['a', 'b'], { hug: 200 }), area('body', 'note', 'auto')])) },
  { id: 'result', label: '실험 결과', root: titled(rows('row', [area('media', 'body', 'auto'), area('body', 'note', 'auto')])) },
  { id: 'takeaway', label: '핵심 메시지', root: rows('title', [area('title', 'statement', 'auto', { align: 'center' }), area('body', 'meta', 'auto', { align: 'center' })], { valign: 'center' }) },
  { id: 'finish', label: '마무리', root: rows('title', [area('title', 'deckTitle', 'auto', { align: 'center' }), area('meta', 'meta', 'auto', { align: 'center' })], { valign: 'center' }) },
  { id: 'blank', label: '빈 슬라이드', root: null },
];

export const LAYOUT_PRESETS = Object.fromEntries(LIST.map((p) => [p.id, p])) as Record<LayoutId, LayoutPreset>;
export const LAYOUT_IDS = LIST.map((p) => p.id);

export function areaNames(node: LayoutNode | null): string[] {
  if (!node) return [];
  return node.kind === 'area' ? [node.name] : node.children.flatMap(areaNames);
}

export const findArea = (node: LayoutNode | null, name: string): AreaSpec | null =>
  !node ? null : node.kind === 'area' ? (node.name === name ? node : null) : node.children.reduce<AreaSpec | null>((hit, c) => hit ?? findArea(c, name), null);

/** Root of the slide's layout, or null when it has none (free slide, blank, or a preset of a newer version). */
export const layoutRoot = (slide: Pick<Slide, 'layout'>): LayoutNode | null => {
  const p = slide.layout && LAYOUT_PRESETS[slide.layout.preset];
  return (p && (!slide.layout!.cover && p.earlier || p.root)) || null;
};

/** True when the layout engine places this element (so it cannot be dragged or resized by hand). */
export const isSlotted = (slide: Pick<Slide, 'layout'>, el: SlideElement): boolean =>
  !!el.slot && (el.type === 'text' || el.type === 'image' || el.type === 'table') && !!findArea(layoutRoot(slide), el.slot.area);
