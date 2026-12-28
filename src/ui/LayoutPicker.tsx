import { useEffect, useRef, useState } from 'react';
import type { Box, LayoutId } from '../model/types';
import { DEFAULT_DESIGN } from '../model/design';
import { areaHints } from '../model/layout/hints';
import type { LayoutContext } from '../model/layout/engine';
import { LAYOUT_IDS, LAYOUT_PRESETS, findArea } from '../model/layout/presets';
import { newLayoutSlide } from '../model/layout/slides';
import { useStore } from '../store/store';

/** The preview of a card is the preset itself, laid out with stand-in text heights. */
const sketch: LayoutContext = { tokens: DEFAULT_DESIGN, measure: {
  text: (el) => ({ h: Math.round((el.doc.content?.length ?? 1) * el.style.fontSize * el.style.lineHeight), tooWide: false }), table: () => ({ h: 200, tooWide: false }), caption: () => 0,
} };
const sketches = new Map<LayoutId, { area: string; box: Box }[]>();
function sketchOf(id: LayoutId) {
  let s = sketches.get(id);
  if (!s) sketches.set(id, s = areaHints({ ...newLayoutSlide(id), elements: [] }, sketch));
  return s;
}

const SMALL = new Set(['eyebrow', 'details']);

function Card({ id }: { id: LayoutId }) {
  const root = LAYOUT_PRESETS[id].root;
  return (
    <svg viewBox="0 0 1280 720" aria-hidden="true">
      <rect width="1280" height="720" fill={DEFAULT_DESIGN.color[LAYOUT_PRESETS[id].background ?? 'background']} />
      {sketchOf(id).map(({ area, box: b }) => {
        if (area === 'media') return <rect key={area} x={b.x} y={b.y} width={b.w} height={Math.max(b.h, 220)} rx="12" fill="#c9d8ee" />;
        const spec = findArea(root, area)!, title = area === 'title', w = title ? 0.6 : 0.85;
        // Text as bars: one thick one for titles and headings, several thin ones for body text.
        const bars = title || area.endsWith('-heading') || area === 'meta' || SMALL.has(area) ? 1 : b.h > 200 ? 4 : id === 'equation' ? 1 : 2;
        const bh = title ? 46 : SMALL.has(area) ? 14 : 22, len = b.w * (area === 'meta' ? 0.35 : SMALL.has(area) ? 0.2 : area === 'equation' ? 0.5 : w);
        return Array.from({ length: bars }, (_, i) => (
          <rect key={area + i} x={spec.align === 'center' ? b.x + (b.w - len) / 2 : b.x} y={b.y + 6 + i * 52} width={i === bars - 1 && bars > 1 ? len * 0.7 : len} height={bh} rx="8"
            fill={title ? '#57606a' : area.endsWith('-heading') ? '#5b7fb5' : '#ccd1d7'} />
        ));
      })}
    </svg>
  );
}

const COLS = 5;

/** Chooser for the current slide's layout or for a new slide ("/", slide list menu, properties bar). */
export function LayoutPicker() {
  const mode = useStore((s) => s.layoutPicker);
  return mode ? <Panel mode={mode} /> : null;
}

function Panel({ mode }: { mode: 'change' | 'new' }) {
  const current = useStore((s) => s.deck.slides.find((x) => x.id === s.currentSlideId)?.layout?.preset);
  // A table of contents and the closing slide are special slides: they are added, never made out of an existing one.
  const ids = LAYOUT_IDS.filter((id) => mode === 'new' || (id !== 'toc' && id !== 'finish') || id === current);
  const [index, setIndex] = useState(() => Math.max(0, ids.indexOf(mode === 'change' && current ? current : 'content')));
  const ref = useRef<HTMLDivElement>(null);
  const close = () => useStore.setState({ layoutPicker: null });
  const apply = (id: LayoutId) => {
    const st = useStore.getState();
    close();
    if (mode === 'change') st.setLayout(id);
    else if (id === 'toc') st.addTocSlide();
    else if (id === 'finish') st.addThanksSlide();
    else if (id === 'title') st.addTitleSlide();
    else st.addSlide(undefined, newLayoutSlide(id));
  };
  useEffect(() => { ref.current?.focus(); }, []);
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLS, ArrowUp: -COLS }[e.key];
    if (step) setIndex((i) => (i + step >= 0 && i + step < ids.length ? i + step : i));
    else if (e.key === 'Enter') apply(ids[index]);
    else if (e.key === 'Escape') close();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <>
      <div className="layout-backdrop" onPointerDown={close} />
      <div className="layout-picker" ref={ref} tabIndex={-1} role="dialog" aria-label="슬라이드 레이아웃" onKeyDown={onKeyDown}>
        <h3>{mode === 'change' ? '레이아웃 변경' : '레이아웃 골라 새 슬라이드'}</h3>
        <div className="layout-grid">
          {ids.map((id, i) => (
            <button key={id} type="button" tabIndex={-1} data-layout={id} className={`layout-card${i === index ? ' active' : ''}${mode === 'change' && id === current ? ' current' : ''}`}
              onMouseDown={(e) => e.preventDefault()} onPointerEnter={() => setIndex(i)} onClick={() => apply(id)}>
              <Card id={id} />{LAYOUT_PRESETS[id].label}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
