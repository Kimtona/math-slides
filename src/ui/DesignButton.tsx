import { useState, type ReactNode } from 'react';
import type { DeckDesign } from '../model/types';
import { ACCENTS, classicDeckDesign, DEFAULT_ACCENT, newDeckDesign } from '../model/design';
import { hasDesign, ownFontCount, themeOf } from '../model/deckDesign';
import { layoutRoot } from '../model/layout/presets';
import { sameColor } from '../model/colors';
import { DEFAULT_FONT, SLIDE_FONTS, deckFont } from '../model/fonts';
import { useStore } from '../store/store';
import { Popover } from './controls';
import { ColorPalette } from './TextColorPalette';
import { setDeckFont } from './textFormat';

/** The whole presentation's design: font, sizes, spacing, accent color, page numbers. Every choice applies at once and is one undo step. */
export function DesignButton() {
  return (
    <Popover title="발표 전체 디자인: 글꼴 · 글자 크기 · 여백 · 줄 간격 · 강조색 · 페이지 번호" className="design-btn" right button={<span className="small-label design-label">디자인 ▾</span>}>
      {() => <Panel />}
    </Popover>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="design-row"><span className="design-name">{label}</span>{children}</div>;
}

function Choice<T extends string | undefined>({ name, value, options, onChange }: { name: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="segments" role="radiogroup" aria-label={name}>
      {options.map((o) => (
        <button key={o.label} type="button" role="radio" aria-checked={o.value === value} className={o.value === value ? 'on' : ''} data-design={`${name}:${o.value ?? 'normal'}`} onClick={() => o.value !== value && onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

function Panel() {
  const deck = useStore((s) => s.deck);
  const [custom, setCustom] = useState(false);
  const theme = themeOf(deck), d = theme.design, on = hasDesign(deck);
  const apply = useStore.getState().applyTheme;
  const set = (patch: Partial<DeckDesign>) => apply({ ...theme, design: { ...d, ...patch } });
  const accent = d.accent ?? DEFAULT_ACCENT;
  const pick = (hex: string) => set({ accent: sameColor(hex, DEFAULT_ACCENT) ? undefined : hex });
  const font = deckFont(deck.fontFamily), ownFonts = ownFontCount(deck);
  const free = deck.slides.filter((s) => !layoutRoot(s) && s.elements.length).length;
  const listed = ACCENTS.some((a) => sameColor(a.hex, accent));
  return (
    <div className="design-panel">
      <Row label="글꼴">
        <div className="design-fonts">
          {SLIDE_FONTS.map((f) => (
            <button key={f.id} type="button" className={f.id === font ? 'on' : ''} data-design={`font:${f.id}`} style={{ fontFamily: f.stack }} onClick={() => f.id !== font && apply({ ...theme, fontFamily: f.id === DEFAULT_FONT ? undefined : f.id })}>{f.id}</button>
          ))}
        </div>
      </Row>
      {ownFonts > 0 && <div className="design-note">따로 지정한 글꼴 {ownFonts}곳은 그대로 둡니다. <button type="button" className="link-btn" data-design="font-all" onClick={() => setDeckFont(font)}>모두 {font}로</button></div>}
      {on ? (
        <>
          <Row label="글자 크기"><Choice name="scale" value={d.scale} onChange={(scale) => set({ scale })} options={[{ value: 'small', label: '작게' }, { value: undefined, label: '보통' }, { value: 'large', label: '크게' }]} /></Row>
          <Row label="여백"><Choice name="margins" value={d.margins} onChange={(margins) => set({ margins })} options={[{ value: 'narrow', label: '좁게' }, { value: undefined, label: '보통' }, { value: 'wide', label: '넓게' }]} /></Row>
          <Row label="줄 간격"><Choice name="spacing" value={d.spacing} onChange={(spacing) => set({ spacing })} options={[{ value: 'tight', label: '좁게' }, { value: undefined, label: '보통' }, { value: 'loose', label: '넓게' }]} /></Row>
          <Row label="강조색">
            <div className="accents">
              {ACCENTS.map((a) => <button key={a.hex} type="button" title={a.name} aria-label={`강조색 ${a.name}`} className={sameColor(a.hex, accent) ? 'on' : ''} style={{ background: a.hex }} onClick={() => pick(a.hex)} />)}
              <button type="button" title="다른 색" aria-label="다른 강조색" className={`more${listed ? '' : ' on'}`} style={listed ? undefined : { background: accent }} onClick={() => setCustom(!custom)}>{listed ? '+' : ''}</button>
            </div>
          </Row>
          {custom && <div className="design-palette"><ColorPalette value={accent} label="강조색" apply={pick} close={() => setCustom(false)} /></div>}
        </>
      ) : (
        <div className="design-adopt">
          <p>이전 방식으로 만든 발표입니다. 디자인을 적용하면 레이아웃이 있는 슬라이드와 목차, Part, References가 새 디자인을 따르고, 크기·여백·강조색을 한 번에 바꿀 수 있습니다.</p>
          <button type="button" className="btn primary" data-design="adopt" onClick={() => useStore.getState().adoptDesign()}>디자인 적용</button>
        </div>
      )}
      <Row label="페이지 번호"><Choice name="pageNumber" value={d.pageNumber} onChange={(pageNumber) => (deck.design ? set({ pageNumber }) : apply({ ...theme, design: { ...classicDeckDesign(), pageNumber } }))} options={[{ value: undefined, label: '3/12' }, { value: 'number', label: '3' }, { value: 'none', label: '없음' }]} /></Row>
      {on && (
        <div className="design-foot">
          <span>{free ? `자유 배치 슬라이드 ${free}장은 그대로 둡니다` : '직접 바꾼 색과 크기는 유지됩니다'}</span>
          <button type="button" className="link-btn" data-design="reset" onClick={() => apply({ ...theme, design: newDeckDesign(), fontFamily: undefined })}>기본값으로</button>
        </div>
      )}
    </div>
  );
}
