import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { colorLabel, opacityOf, opaque, parseHex, sameColor, STANDARD_COLORS, THEME_COLORS, withOpacity } from '../model/colors';
import { getActiveEditor } from '../editor/active';
import { captureTextSelection, resetMathLeafColor, setHighlight, setTextColor, setTextOpacity } from './textFormat';
import { useStore } from '../store/store';
import { Icons, NumberField, Popover } from './controls';
import { getSavedColors, removeSavedColor, saveColor, subscribeUserPrefs } from '../store/userPrefs';

/** Fill of a swatch; a translucent color lies on a checkerboard. */
const swatchStyle = (color: string | null | undefined): CSSProperties => (!color || opacityOf(color) === 100 ? { backgroundColor: color || undefined }
  : { backgroundImage: `linear-gradient(${color}, ${color}), repeating-conic-gradient(#c9ced4 0 25%, #fff 0 50%)`, backgroundSize: 'auto, 8px 8px' });

function Swatch({ color, label, value, apply }: { color: string; label: string; value: string | null; apply: (color: string) => void }) {
  return <button type="button" className={`text-swatch${sameColor(value, color) ? ' selected' : ''}`}
    style={swatchStyle(color)} title={`${label} (${colorLabel(color)})`} aria-label={label} aria-pressed={sameColor(value, color)}
    onClick={() => apply(color)} />;
}

/** The user's saved colors (a user-level preference, one list for every palette) as ordinary swatches. */
function SavedColorSwatches({ value, apply, remove, translucent }: { value: string | null; apply: (color: string) => void; remove?: boolean; translucent: boolean }) {
  const saved = useSyncExternalStore(subscribeUserPrefs, getSavedColors);
  if (remove) return <>{saved.map((c) => <button type="button" key={c} className="text-swatch removing" style={swatchStyle(c)} title={`삭제 (${colorLabel(c)})`} aria-label={`Remove ${colorLabel(c)}`} onClick={() => removeSavedColor(c)} />)}</>;
  // A color saved with an opacity brings it along; where opacity does not apply it is offered as the plain color.
  return <>{(translucent ? saved : [...new Set(saved.map(opaque))]).map((c) =>
    <Swatch key={c} color={c} label="My Color" value={value && opacityOf(c) === 100 ? opaque(value) : value} apply={apply} />)}</>;
}

/**
 * Opacity slider + percent field. One drag (or one typed value) is one undo step; the slide follows while dragging.
 * `value`: null = mixed.
 */
function OpacityRow({ value, onChange }: { value: number | null; onChange: (percent: number, step: object) => void }) {
  const gesture = useRef<{ step: object; end: () => void } | null>(null);
  const begin = () => {
    if (gesture.current) return;
    const own = !useStore.getState().gestureBase; // while a text is edited its session is the undo step already
    if (own) useStore.getState().beginGesture();
    gesture.current = { step: {}, end: () => { gesture.current = null; if (own) useStore.getState().endGesture(); } };
  };
  const once = (percent: number) => { begin(); onChange(percent, gesture.current!.step); gesture.current!.end(); };
  // Without this ⌘Z would go to the slider, or to nothing, instead of the text being edited.
  const refocus = () => requestAnimationFrame(() => { if (document.activeElement === document.body && useStore.getState().editingId) getActiveEditor()?.view.focus(); });
  useEffect(() => () => gesture.current?.end(), []);
  return <div className="palette-opacity">
    <span className="palette-opacity-label">Opacity</span>
    <input type="range" aria-label="Opacity" min={0} max={100} step={1} value={value ?? 100}
      onPointerDown={(e) => {
        const slider = e.currentTarget;
        begin();
        const end = () => {
          window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
          gesture.current?.end(); slider.blur(); refocus();
        };
        window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
      }}
      onChange={(e) => { const v = Number(e.target.value); if (gesture.current) onChange(v, gesture.current.step); else once(v); }} />
    <NumberField value={value} min={0} max={100} title="Opacity (%)" width={38} onChange={(v) => { if (Math.round(v) !== value) once(Math.round(v)); refocus(); }} />
    <span className="palette-unit">%</span>
  </div>;
}

/**
 * With `onOpacity` the palette also sets the opacity: `opacity` is the current one (default: that of `value`), null = mixed,
 * undefined = there is no color yet; the opacity set then is used for the color picked next.
 */
export function ColorPalette({ value, apply, close, noneLabel, onNone, label = 'Text Color', opacity = value ? opacityOf(value) : undefined, onOpacity }: {
  value: string | null; apply: (color: string) => void; close: () => void; noneLabel?: string; onNone?: () => void; label?: string;
  opacity?: number | null; onOpacity?: (percent: number, step: object) => void;
}) {
  const [custom, setCustom] = useState(false);
  const [hex, setHex] = useState(value ? opaque(value) : '#3B82F6');
  const [pending, setPending] = useState(100);
  const percent = opacity === undefined ? pending : opacity ?? 100;
  /** A color as this palette applies it: with the current opacity, unless it was saved with its own. */
  const tinted = (color: string) => (!onOpacity ? opaque(color) : opacityOf(color) < 100 ? color : withOpacity(color, percent));
  const [manage, setManage] = useState(false);
  const valid = parseHex(hex);
  const saved = useSyncExternalStore(subscribeUserPrefs, getSavedColors);
  // Chromium's EyeDropper (native screen sampler); simply absent where unsupported.
  const eyeDropper = (window as unknown as { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper;
  const pick = () => { if (eyeDropper) new eyeDropper().open().then((r) => setHex(parseHex(r.sRGBHex) ?? r.sRGBHex)).catch(() => {}); };
  const choose = (color: string) => { apply(tinted(color)); close(); };
  const shown = value && opaque(value);
  const customColor = valid && tinted(valid);
  return <div className="text-palette" role="dialog" aria-label={label} onKeyDown={(e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  }}>
    <div className="palette-heading">Theme Colors</div>
    <div className="theme-colors">
      {THEME_COLORS.map((column) => <div className="theme-column" key={column.name}>
        <Swatch color={column.base} label={`Theme ${column.name}`} value={shown} apply={choose} />
        <div className="theme-shades">{column.shades.map((color, i) =>
          <Swatch key={color} color={color} label={`${column.name} shade ${i + 1}`} value={shown} apply={choose} />)}</div>
      </div>)}
    </div>
    <div className="palette-heading">Standard Colors</div>
    <div className="standard-colors">{STANDARD_COLORS.map((c) =>
      <Swatch key={c.name} color={c.hex} label={`Standard ${c.name}`} value={shown} apply={choose} />)}</div>
    <div className="palette-heading palette-heading-row">My Colors
      {saved.length > 0 && <button type="button" className={'palette-tool' + (manage ? ' on' : '')} title={manage ? '편집 완료' : '저장한 색 편집'} aria-pressed={manage} onClick={() => setManage(!manage)}>{manage ? '완료' : '✎'}</button>}
    </div>
    <div className="my-colors">
      <SavedColorSwatches value={onOpacity ? value : shown} apply={choose} remove={manage} translucent={!!onOpacity} />
      <button type="button" className="text-swatch add" title="내 색 추가 — HEX 또는 스포이트" aria-label="Add to My Colors" onClick={() => { setCustom(true); setManage(false); }}>+</button>
    </div>
    {onOpacity && <OpacityRow value={opacity === undefined ? pending : opacity} onChange={opacity === undefined ? setPending : onOpacity} />}
    {onNone && <button className="palette-other" onClick={() => { onNone(); close(); }}>{noneLabel ?? 'None'}</button>}
    <button className="palette-other" onClick={() => setCustom(!custom)} aria-expanded={custom}>Other Colors...</button>
    {custom && <form className="custom-color" onSubmit={(e) => { e.preventDefault(); if (valid) choose(valid); }}>
      <div className="custom-color-row">
        <input type="color" aria-label="Visual color picker" value={valid ?? '#3B82F6'} onChange={(e) => setHex(e.target.value.toUpperCase())} />
        <input aria-label="HEX color" value={hex} placeholder="#3B82F6" spellCheck={false} aria-invalid={!valid}
          onChange={(e) => setHex(e.target.value)} />
        <button type="submit" disabled={!valid}>Apply</button>
      </div>
      <div className="custom-color-row custom-color-actions">
        <span className="custom-preview" aria-label="Current color" style={swatchStyle(customColor)} />
        {eyeDropper && <button type="button" className="eyedropper" title="스포이트 — 화면에서 색 선택" aria-label="Eyedropper" onClick={pick}>{Icons.eyedropper}</button>}
        <button type="button" className="save-color" disabled={!customColor || saved.includes(customColor)} title={customColor && saved.includes(customColor) ? '이미 저장됨' : 'My Colors에 저장'}
          onClick={() => customColor && saveColor(customColor)}>{customColor && saved.includes(customColor) ? '★ 저장됨' : '☆ 저장'}</button>
      </div>
      {!valid && <div className="color-error" role="alert">Enter 3 or 6 HEX digits, e.g. #3B82F6.</div>}
    </form>}
  </div>;
}

/** The text a palette was opened for. Changing the opacity (and undoing that) with the palette open is not a change of target. */
function useTextTarget() {
  const target = useRef<{ restore: () => boolean; step: object | null }>({ restore: () => true, step: null });
  const capture = () => { target.current = { restore: captureTextSelection(), step: null }; };
  const run = (fn: () => void) => { if (target.current.step) target.current.restore = captureTextSelection(); if (target.current.restore()) fn(); };
  return {
    capture, run,
    fade: (kind: 'textStyle' | 'highlight') => (percent: number, step: object) => {
      const change = () => setTextOpacity(kind, percent, step);
      if (target.current.step === step) return change(); // the same drag goes on
      run(() => { target.current.step = step; change(); });
    },
  };
}

export function TextColorButton({ value, opacity }: { value: string | null; opacity: number | null | undefined }) {
  const target = useTextTarget();
  // Symbols picked inside a rendered equation: the palette also offers 기본 색상 (drop their partial color).
  const pickedSymbols = useStore((s) => !!s.mathLeafSel);
  return <Popover title={`글자 색 (Text Color): ${value === null ? 'Mixed' : colorLabel(value)}`} onOpen={target.capture} button={
    <span className="color-btn"><span className="a-glyph">A</span>
      <span className={`swatch${value === null ? ' mixed' : ''}`} style={swatchStyle(value)} /></span>
  }>
    {(close) => <ColorPalette value={value} close={close} apply={(c) => target.run(() => setTextColor(c))}
      opacity={opacity} onOpacity={target.fade('textStyle')}
      onNone={pickedSymbols ? () => target.run(resetMathLeafColor) : undefined} noneLabel="기본 색상 (수식 색 따르기)" />}
  </Popover>;
}

/**
 * The full PowerPoint-style palette (Theme / Standard / Other colors) for a plain color property — slide
 * background, shape border. `onNone` adds a "no value" entry for properties that can be off (e.g. no border);
 * `translucent` adds the opacity.
 */
export function PaletteColorButton({ title, label, value, onChange, onNone, noneLabel = '없음', translucent }: {
  title: string; label: ReactNode; value: string | null; onChange: (c: string) => void; onNone?: () => void; noneLabel?: string; translucent?: boolean;
}) {
  return <Popover title={`${title}: ${value ? colorLabel(value) : noneLabel}`} button={
    <span className="color-btn">{label}<span className={`swatch${value ? '' : ' none'}`} style={swatchStyle(value)} /></span>
  }>
    {(close) => <ColorPalette value={value} close={close} apply={onChange} onNone={onNone} noneLabel={noneLabel}
      onOpacity={translucent ? (percent) => value && onChange(withOpacity(value, percent)) : undefined} />}
  </Popover>;
}

/** Presentation Theme Color: the Text Color palette (Theme / Standard / Other colors), stored as Deck.themeColor. */
export function ThemeColorButton({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return <Popover title={`Theme: ${value}`} button={
    <span className="color-btn"><span className="small-label">Theme</span><span className="swatch" style={{ backgroundColor: value }} /></span>
  }>
    {(close) => <ColorPalette value={value} close={close} apply={onChange} />}
  </Popover>;
}

/** Shape Fill: the full palette applied to a shape's fill; null = no fill. */
export function ShapeFillButton({ value, onChange }: { value: string | null; onChange: (c: string | null) => void }) {
  return <Popover title={`채우기 (Fill): ${value ? colorLabel(value) : 'None'}`} button={
    <span className="color-btn"><span className="small-label">채우기</span><span className={`swatch${value ? '' : ' none'}`} style={swatchStyle(value)} /></span>
  }>
    {(close) => <ColorPalette value={value} close={close} label="Fill" apply={onChange} onOpacity={(percent) => value && onChange(withOpacity(value, percent))} onNone={() => onChange(null)} noneLabel="None / Remove Fill" />}
  </Popover>;
}

export function HighlightButton({ value, opacity }: { value: string | null; opacity: number | null | undefined }) {
  const target = useTextTarget();
  return <Popover title={`강조 (Highlight): ${value === null ? 'Mixed' : value ? colorLabel(value) : 'None'}`} onOpen={target.capture} button={
    <span className="color-btn">{Icons.highlight}<span className={`swatch${value === null ? ' mixed' : !value ? ' none' : ''}`} style={swatchStyle(value)} /></span>
  }>
    {(close) => <ColorPalette value={value} close={close} label="Highlight"
      apply={(c) => target.run(() => setHighlight(c))}
      opacity={opacity} onOpacity={target.fade('highlight')}
      onNone={() => target.run(() => setHighlight(null))} noneLabel="None / Remove Highlight" />}
  </Popover>;
}
