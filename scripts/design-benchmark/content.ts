import type { Asset, Deck, ImageElement, LayoutId, PMNode, Slide, SlideElement, TableElement, TextElement } from '../../src/model/types';
import { newContentSlide, newSlide, newText, newThanksSlide, newTitleSlide, newTocSlide } from '../../src/model/defaults';
import { cellText, newTable } from '../../src/model/table';
import { LAYOUT_PRESETS } from '../../src/model/layout/presets';
import { DEFAULT_DESIGN } from '../../src/model/design';

/** Design Benchmark: typical academic slides described as content only (no sizes, no positions). All text and figures are original. */

// ---------- content shorthand: **bold**, $math$ ----------
const inline = (s: string): PMNode[] => s.split(/(\*\*.+?\*\*|\$.+?\$)/).filter(Boolean).map((x) =>
  x.startsWith('**') ? { type: 'text', text: x.slice(2, -2), marks: [{ type: 'bold' }] }
    : x.startsWith('$') ? { type: 'mathInline', attrs: { latex: x.slice(1, -1) } } : { type: 'text', text: x });
const p = (s: string): PMNode => ({ type: 'paragraph', content: inline(s) });
type Item = string | [string, string[]];
const ul = (...items: Item[]): PMNode => ({ type: 'bulletList', content: items.map((i) => ({ type: 'listItem', content: typeof i === 'string' ? [p(i)] : [p(i[0]), ul(...i[1])] })) });
const ol = (...items: string[]): PMNode => ({ type: 'orderedList', attrs: { start: 1 }, content: items.map((i) => ({ type: 'listItem', content: [p(i)] })) });
const eq = (latex: string): PMNode => ({ type: 'mathBlock', attrs: { latex } });
const doc = (...content: PMNode[]): PMNode => ({ type: 'doc', content });

type Part = { area: string } & ({ doc: PMNode } | { image: string; caption?: string } | { table: string[][]; cols: number[] });
export interface Sample { id: string; name: string; preset: LayoutId; title: string; parts: Part[]; stress?: boolean; expectOverflow?: boolean }

const REFERENCE_TABLE = [
  ['Method', 'Success ↑', 'Collision ↓', 'Latency (ms)'],
  ['Behavior Cloning', '61.2 %', '14.8 %', '3.1'],
  ['PPO (no randomization)', '72.5 %', '11.3 %', '3.2'],
  ['PPO + randomization', '84.1 %', '6.9 %', '3.2'],
  ['Ours', '**91.7 %**', '**2.4 %**', '3.4'],
];

export const SAMPLES: Sample[] = [
  { id: '01-title', name: '표지', preset: 'title', title: '시뮬레이션에서 실제 로봇으로: 강화학습 기반 자율주행 정책의 전이', parts: [{ area: 'meta', doc: doc(p('김연구 · 로봇학습 연구실'), p('2026년 겨울 세미나')) }] },
  { id: '01b-title-left', name: '표지 (왼쪽 정렬 안)', preset: 'title-left', title: '시뮬레이션에서 실제 로봇으로: 강화학습 기반 자율주행 정책의 전이', parts: [{ area: 'meta', doc: doc(p('김연구 · 로봇학습 연구실'), p('2026년 겨울 세미나')) }] },
  { id: '02-toc', name: '목차', preset: 'toc', title: '목차', parts: [{ area: 'body', doc: doc(ol('연구 배경과 문제 정의', '관련 연구', '제안 방법: 잔차 보정 정책', '실험 결과', '한계와 향후 과제')) }] },
  { id: '03-section', name: '섹션', preset: 'section', title: 'Part 2. 제안 방법', parts: [{ area: 'meta', doc: doc(p('잔차 보정과 도메인 무작위화를 하나의 목적함수로')) }] },
  { id: '04-list', name: '리스트', preset: 'content', title: '왜 시뮬레이션 정책은 실제 로봇에서 실패하는가', parts: [{ area: 'body', doc: doc(
    p('시뮬레이터가 놓치는 요소가 조금씩 누적되어 정책의 입력 분포를 벗어나게 한다.'),
    ul(['**동역학 오차**: 타이어 마찰과 조향 지연이 단순화되어 있다', ['고속 코너에서 언더스티어가 과소평가됨', '배터리 전압에 따라 가속 응답이 달라짐']],
      '**센서 잡음**: LiDAR의 누락과 반사가 모델에 없다', '**지연**: 추론과 통신에 평균 28 ms가 더해진다', '**환경 차이**: 바닥 재질과 벽의 높이가 매번 다르다')) }] },
  { id: '05-two-column', name: '2단', preset: 'two-column', title: '두 가지 학습 단계', parts: [
    { area: 'a-heading', doc: doc(p('1단계: 시뮬레이션 사전학습')) }, { area: 'b-heading', doc: doc(p('2단계: 실제 데이터 보정')) },
    { area: 'a', doc: doc(ul('PPO로 기본 주행 정책을 학습한다', '마찰, 질량, 지연을 매 에피소드마다 무작위로 바꾼다', '4,096개 환경을 병렬로 실행한다')) },
    { area: 'b', doc: doc(ul('실제 주행 20분으로 잔차 모델을 맞춘다', '기본 정책은 고정하고 보정 항만 갱신한다', '안전 필터가 조향 한계를 보장한다')) }] },
  { id: '06-three-column', name: '3단', preset: 'three-column', title: '기여 요약', parts: [
    { area: 'a-heading', doc: doc(p('방법')) }, { area: 'b-heading', doc: doc(p('이론')) }, { area: 'c-heading', doc: doc(p('실험')) },
    { area: 'a', doc: doc(p('기본 정책을 바꾸지 않고 잔차만 학습하는 전이 구조를 제안한다.')) },
    { area: 'b', doc: doc(p('잔차의 크기가 $\\epsilon$ 이하일 때 성능 저하의 상한을 증명한다.')) },
    { area: 'c', doc: doc(p('1/10 크기 차량으로 세 종류의 트랙에서 성공률 91.7%를 얻었다.')) }] },
  { id: '07-image-right', name: '글 + 오른쪽 그림', preset: 'image-right', title: '잔차 보정이 학습을 안정시킨다', parts: [
    { area: 'body', doc: doc(ul('제안 방법은 **절반의 데이터**로 같은 성능에 도달한다', '시드 간 편차가 약 40% 줄었다', '초기 10만 스텝에서는 차이가 거의 없다')) },
    { area: 'media', image: 'curves', caption: '그림 1. 실제 트랙에서의 성공률 (시드 5개 평균)' }] },
  { id: '08-image-left', name: '왼쪽 그림 + 글', preset: 'image-left', title: '속도가 높을수록 격차가 커진다', parts: [
    { area: 'media', image: 'bars', caption: '그림 2. 목표 속도별 충돌률' },
    { area: 'body', doc: doc(p('저속에서는 모든 방법이 비슷하지만, 4 m/s를 넘으면 동역학 오차가 지배적이다.'), ul('기준 방법의 충돌률은 3배로 증가', '제안 방법은 5% 이하를 유지')) }] },
  { id: '09-figure', name: '글 아래 큰 그림', preset: 'figure', title: '전체 시스템 구조', parts: [
    { area: 'body', doc: doc(p('기본 정책의 출력에 **잔차 모델**이 보정 항을 더하고, 안전 필터가 최종 명령을 제한한다.')) },
    { area: 'media', image: 'pipeline', caption: '그림 3. 추론 과정. 점선 안의 모듈만 실제 데이터로 학습한다.' }] },
  { id: '10-equation', name: '수식 중심', preset: 'equation', title: '목적함수', parts: [
    { area: 'lead', doc: doc(p('잔차 정책 $\\pi_\\phi$는 보상을 최대화하면서 기본 정책에서 멀어지지 않도록 학습한다.')) },
    { area: 'equation', doc: doc(eq('\\mathcal{L}(\\phi) = -\\mathbb{E}_{\\tau \\sim \\pi_\\phi}\\left[\\sum_{t=0}^{T} \\gamma^t r(s_t, a_t)\\right] + \\beta\\, D_{\\mathrm{KL}}\\!\\left(\\pi_\\phi \\,\\|\\, \\pi_0\\right)')) },
    { area: 'body', doc: doc(ul('$\\gamma$: 할인율, $\\beta$: 기본 정책과의 거리를 조절하는 계수', '$\\pi_0$: 시뮬레이션에서 학습한 고정 정책')) }] },
  { id: '11-compare', name: '비교', preset: 'compare', title: '기존 접근과의 차이', parts: [
    { area: 'a-heading', doc: doc(p('도메인 무작위화')) }, { area: 'b-heading', doc: doc(p('잔차 보정 (제안)')) },
    { area: 'a', doc: doc(ul('실제 데이터가 필요 없다', '넓은 분포를 모두 견뎌야 하므로 **보수적인** 정책이 된다', '무작위화 범위를 사람이 정한다')) },
    { area: 'b', doc: doc(ul('실제 주행 20분이 필요하다', '실제 환경에 맞춰 **공격적인** 주행이 가능하다', '보정 범위를 데이터에서 추정한다')) }] },
  { id: '12-result', name: '실험 결과', preset: 'result', title: '실제 트랙에서의 성능', parts: [
    { area: 'media', table: REFERENCE_TABLE, cols: [4, 2, 2, 2] },
    { area: 'body', doc: doc(p('무작위화만 사용한 경우보다 성공률이 **7.6%p** 높고, 추론 시간은 거의 늘지 않는다.')) }] },
  { id: '13-takeaway', name: '핵심 메시지', preset: 'takeaway', title: '정책 전체를 다시 배우는 대신, 틀린 만큼만 고치면 된다.', parts: [{ area: 'body', doc: doc(p('실제 데이터 20분으로 충분하다')) }] },
  { id: '14-finish', name: '마무리', preset: 'finish', title: '감사합니다', parts: [{ area: 'meta', doc: doc(p('질문을 환영합니다'), p('researcher@example.edu')) }] },
  // ---------- stress ----------
  { id: 's1-long-title', name: '극단: 두 줄 제목', preset: 'content', stress: true, title: 'Residual Policy Learning with Real-World Dynamics Correction for High-Speed Autonomous Racing on Small-Scale Vehicles', parts: [{ area: 'body', doc: doc(ul('긴 영어 제목은 두 줄까지 허용하고, 넘으면 한 단계씩 줄인다', '본문은 제목 높이에 맞춰 자동으로 내려간다', '본문 글자 크기는 그대로 유지된다')) }] },
  { id: 's2-dense', name: '극단: 빽빽한 본문', preset: 'content', stress: true, title: '실험 설정', parts: [{ area: 'body', doc: doc(ul(
    ['**하드웨어**', ['1/10 크기 차량, Jetson Orin NX', '2D LiDAR 40 Hz, IMU 200 Hz', '최대 속도 7 m/s']],
    ['**학습**', ['PPO, 환경 4,096개, 2억 스텝', '학습률 3e-4, 할인율 0.99', '시드 5개']],
    ['**평가**', ['트랙 3종, 각 30회 주행', '성공 기준: 충돌 없이 3바퀴', '사람 조종자 기록과 비교']],
    ['**기준 방법**', ['행동 복제, PPO, PPO + 무작위화']])) }] },
  { id: 's2b-overflow', name: '극단: 넘치는 본문', preset: 'content', stress: true, expectOverflow: true, title: '구현 세부 사항', parts: [{ area: 'body', doc: doc(ul(...Array.from({ length: 16 }, (_, i) => `항목 ${i + 1}: 한 장에 담기에는 많은 내용`))) }] },
  { id: 's3-tall', name: '극단: 세로로 긴 그림', preset: 'image-right', stress: true, title: '네트워크 구조', parts: [
    { area: 'body', doc: doc(ul('LiDAR 스캔은 1차원 합성곱으로 요약한다', '속도와 조향 이력은 마지막 층에서 결합한다', '전체 매개변수는 약 21만 개다')) },
    { area: 'media', image: 'tall', caption: '그림 4. 잔차 정책 네트워크' }] },
  { id: 's4-table', name: '극단: 큰 표', preset: 'result', stress: true, title: '트랙별 상세 결과', parts: [
    { area: 'media', cols: [4, 2, 2, 2, 2, 2], table: [['Method', 'Track A', 'Track B', 'Track C', 'Mean', 'Std.'],
      ...['Behavior Cloning', 'DAgger', 'PPO', 'PPO + DR', 'SAC + DR', 'RMA', 'Residual (sim)', 'Ours w/o filter', 'Ours'].map((m, i) => [m, ...[64, 58, 51, 57.7, 6.5].map((v, j) => (j === 4 ? 6.5 - i * 0.5 : v + i * 4.1).toFixed(1))])] },
    { area: 'body', doc: doc(p('모든 트랙에서 제안 방법의 성공률이 가장 높았다.')) }] },
];

// ---------- synthetic figures (SVG) ----------
const F = `font-family="Helvetica, Arial, sans-serif"`;
const svg = (w: number, h: number, body: string) => ({ w, h, src: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#fff"/>${body}</svg>` });
const curve = (k: number, top: number) => Array.from({ length: 41 }, (_, i) => `${90 + i * 20.5},${(470 - top * (1 - Math.exp(-i / k)) + Math.sin(i * 1.7 + k) * 5).toFixed(1)}`).join(' ');
const box = (x: number, y: number, w: number, h: number, t: string, fill = '#EEF3FA', stroke = '#1F4E8C') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="2.5"/><text x="${x + w / 2}" y="${y + h / 2 + 8}" ${F} font-size="24" text-anchor="middle" fill="#1F2328">${t}</text>`;
const arrow = (x1: number, y1: number, x2: number, y2: number) => { const v = x1 === x2; return `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="#5B6470" stroke-width="3"/><path d="${v ? `M${x2 - 8} ${y2 - 12}L${x2} ${y2}L${x2 + 8} ${y2 - 12}` : `M${x2 - 12} ${y2 - 8}L${x2} ${y2}L${x2 - 12} ${y2 + 8}`}" fill="none" stroke="#5B6470" stroke-width="3"/>`; };
const FIGURES: Record<string, { w: number; h: number; src: string }> = {
  curves: svg(960, 600, [0, 1, 2, 3, 4].map((i) => `<path d="M90 ${470 - i * 95}H920" stroke="#E5E7EB" stroke-width="2"/><text x="76" y="${478 - i * 95}" ${F} font-size="22" text-anchor="end" fill="#5B6470">${i * 25}</text>`).join('')
    + `<polyline points="${curve(14, 270)}" fill="none" stroke="#9AA4B2" stroke-width="5"/><polyline points="${curve(6, 350)}" fill="none" stroke="#1F4E8C" stroke-width="6"/>`
    + `<text x="505" y="560" ${F} font-size="24" text-anchor="middle" fill="#5B6470">Environment steps (×10⁵)</text><text x="650" y="105" ${F} font-size="24" fill="#1F4E8C">Ours</text><text x="650" y="275" ${F} font-size="24" fill="#6B7280">PPO + DR</text>`),
  bars: svg(960, 600, [0, 1, 2, 3].map((i) => `<path d="M80 ${480 - i * 130}H920" stroke="#E5E7EB" stroke-width="2"/>`).join('')
    + [[60, 45, 30], [130, 80, 34], [260, 160, 42], [390, 250, 60]].map((g, i) => g.map((h, j) => `<rect x="${120 + i * 205 + j * 50}" y="${480 - h}" width="44" height="${h}" fill="${['#C9D1DB', '#8FA9CB', '#1F4E8C'][j]}"/>`).join('') + `<text x="${192 + i * 205}" y="520" ${F} font-size="24" text-anchor="middle" fill="#5B6470">${i + 2} m/s</text>`).join('')
    + ['BC', 'PPO + DR', 'Ours'].map((n, j) => `<rect x="${120 + j * 160}" y="30" width="22" height="22" fill="${['#C9D1DB', '#8FA9CB', '#1F4E8C'][j]}"/><text x="${150 + j * 160}" y="49" ${F} font-size="22" fill="#1F2328">${n}</text>`).join('')),
  pipeline: svg(1400, 440, box(30, 165, 200, 110, 'Sensors') + arrow(232, 220, 318, 220) + box(320, 60, 260, 110, 'Base policy π₀') + `<rect x="300" y="235" width="300" height="160" rx="14" fill="none" stroke="#B4541A" stroke-width="3" stroke-dasharray="10 8"/>` + box(320, 260, 260, 110, 'Residual π_φ', '#FDF1E7', '#B4541A')
    + arrow(582, 115, 728, 190) + arrow(582, 315, 728, 250) + `<circle cx="770" cy="220" r="40" fill="#fff" stroke="#1F4E8C" stroke-width="3"/><text x="770" y="233" ${F} font-size="38" text-anchor="middle" fill="#1F2328">+</text>` + arrow(812, 220, 898, 220) + box(900, 165, 210, 110, 'Safety filter') + arrow(1112, 220, 1178, 220) + box(1180, 165, 190, 110, 'Vehicle')),
  tall: svg(460, 1000, ['LiDAR scan (1080)', 'Conv1D × 3', 'Global pooling', 'FC 128 + state', 'FC 64', 'Δ steer, Δ speed'].map((t, i) => box(50, 20 + i * 165, 360, 105, t) + (i < 5 ? arrow(230, 127 + i * 165, 230, 183 + i * 165) : '')).join('')),
};
export const ASSETS: Record<string, Asset> = Object.fromEntries(Object.entries(FIGURES).map(([id, f]) => [id, { id, mime: 'image/svg+xml', dataUrl: 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(f.src))), width: f.w, height: f.h }]));

// ---------- the same content, twice ----------
const cells = (rows: string[][], t: TableElement): TableElement => ({ ...t, rows: rows.map((r) => r.map((c) => (c.includes('**') ? { doc: doc(p(c)) } : cellText(c)))) });
const image = (id: string, caption?: string): ImageElement => {
  const a = ASSETS[id], s = Math.min(1, 896 / a.width, 504 / a.height), w = Math.round(a.width * s), h = Math.round(a.height * s); // = insertImageFiles
  return { id: `img-${id}`, type: 'image', assetId: id, x: Math.round(640 - w / 2), y: Math.round(360 - h / 2), w, h, ...(caption ? { caption } : {}) };
};

/** New: content + a layout name; the engine does the rest. */
export function autoSlide(s: Sample): Slide {
  const slide: Slide = { ...newSlide(), id: s.id, layout: { preset: s.preset }, background: DEFAULT_DESIGN.color[LAYOUT_PRESETS[s.preset].background ?? 'background'] };
  const els: SlideElement[] = [{ ...newText(0, 0, { doc: doc(p(s.title)) }), slot: { area: 'title', order: 0 } }];
  s.parts.forEach((x, i) => {
    const slot = { area: x.area, order: i };
    if ('doc' in x) els.push({ ...newText(0, 0, { doc: x.doc }), slot });
    else if ('image' in x) els.push({ ...image(x.image, x.caption), slot });
    else { const t = cells(x.table, newTable(640, 360, { rows: x.table.length, cols: x.cols.length })), sum = x.cols.reduce((a, b) => a + b, 0); els.push({ ...t, cols: x.cols.map((c) => (t.w * c) / sum), slot }); }
  });
  slide.elements = els.map((e, i) => ({ ...e, id: `${s.id}-${i}` }));
  return slide;
}

/** v1.3.1: the built-in slide templates with the text typed in, pictures and tables inserted; nothing adjusted by hand. */
export function legacySlide(s: Sample): Slide {
  const docs = s.parts.flatMap((x) => ('doc' in x ? [x.doc] : []));
  const text = docs.flatMap((d) => d.content!);
  const set = (el: SlideElement, d: PMNode) => { (el as TextElement).doc = d; delete (el as TextElement).role; };
  let slide: Slide;
  if (s.preset === 'title' || s.preset === 'title-left' || s.preset === 'takeaway' || s.preset === 'section') { slide = newTitleSlide(s.title).slide; set(slide.elements[1], doc(...text)); }
  else if (s.preset === 'finish') { slide = newThanksSlide(); set(slide.elements[0], doc(p(s.title), ...text)); }
  else { slide = s.preset === 'toc' ? newTocSlide() : newContentSlide(); set(slide.elements[0], doc(p(s.title))); if (text.length) set(slide.elements[1], doc(...text)); else slide.elements.pop(); }
  delete slide.kind;
  for (const x of s.parts) {
    if ('image' in x) slide.elements.push(image(x.image, x.caption));
    else if ('table' in x) slide.elements.push(cells(x.table, newTable(640, 360, { rows: x.table.length, cols: x.cols.length })));
  }
  return { ...slide, id: `legacy-${s.id}`, elements: slide.elements.map((e, i) => ({ ...e, id: `legacy-${s.id}-${i}` })) };
}

export const deckOf = (slides: Slide[]): Deck => ({ version: 1, id: 'benchmark', title: 'Design Benchmark', slides });
