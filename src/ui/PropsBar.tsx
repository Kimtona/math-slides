import { obviousTarget, targetsFor } from '../model/anchor';
import { flash } from '../store/persistence';
import { useEffect, useReducer, useSyncExternalStore } from 'react';
import type { ImageElement, LineElement, ShapeElement, Slide, SlideElement, TextElement } from '../model/types';
import { useStore } from '../store/store';
import { getActiveEditor, onActiveEditorChange } from '../editor/active';
import { Btn, Icons, NumberField, Popover, Sep, WidthButton } from './controls';
import { themeColorOf } from '../model/theme';
import { DEFAULT_TEXT_COLOR, emptyDoc, shapeTextStyle } from '../model/defaults';
import { getConfig, subscribeConfig } from '../model/config';
import { cropOf, imageRadius, isCropped, sourceRect } from '../model/imageCrop';
import { SLIDE_H, SLIDE_W } from '../model/types';
import { activeTextColor, activeTextFont, activeTextOpacity, markActive, setSelectionFont, setTextStyle, toggleList, toggleMark } from './textFormat';
import { SLIDE_FONTS, type SlideFont } from '../model/fonts';
import { HighlightButton, PaletteColorButton, ShapeFillButton, TextColorButton, ThemeColorButton } from './TextColorPalette';
import { alignSelection, distributeSelection } from '../canvas/arrange';
import { duplicateSelection } from '../canvas/insert';
import { isSlotted, layoutRoot, LAYOUT_PRESETS } from '../model/layout/presets';
import { CaptionButton } from './CaptionButton';
import { TableProps } from './TableProps';
import { openImageLink, openLinkPopover } from '../editor/linkMark';
import { charSizeAt, inLineSelection, inSizedBlock, selectionLineSize, setSelectionCharSize, setSelectionLineSize } from '../editor/extensions';

/** Re-render on every transaction of the active editor (for B/I/U state). */
function useEditorTick() {
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    let off: (() => void) | null = null;
    const attach = () => {
      off?.();
      const ed = getActiveEditor();
      if (ed) {
        ed.on('transaction', tick);
        off = () => ed.off('transaction', tick);
      } else off = null;
      tick();
    };
    attach();
    const un = onActiveEditorChange(attach);
    return () => { un(); off?.(); };
  }, []);
}

/** Instance border: picking a color turns the border on, 없음 removes it (text boxes and images). */
function BorderButton({ el }: { el: TextElement | ImageElement }) {
  const set = (c: string | null) => useStore.getState().updateElements([el.id], (d) => {
    const t = d as TextElement | ImageElement;
    if (c) t.borderColor = c; else delete t.borderColor;
  });
  return <PaletteColorButton translucent title="상자 테두리" label={<span className="small-label">테두리</span>} value={el.borderColor ?? null}
    onChange={set} onNone={() => set(null)} />;
}

/** Corner radius of an image: slider (one undo step per drag) + numeric field, 0 = square, max = half the shorter side. */
function RadiusControl({ el }: { el: ImageElement }) {
  const max = Math.max(1, Math.floor(Math.min(el.w, el.h) / 2));
  const value = Math.round(imageRadius(el));
  const preset = useSyncExternalStore(subscribeConfig, () => getConfig().imageRadiusPreset); // `image-radius-preset` in config.txt
  const set = (v: number, live = false) => useStore.getState().updateElements([el.id], (d) => {
    const i = d as ImageElement;
    if (v > 0) i.radius = Math.min(v, max); else delete i.radius;
  }, live);
  return (
    <>
      <span className="small-label">모서리</span>
      <input type="range" className="radius-slider" title="모서리 둥글기 (Corner Radius)" aria-label="Corner Radius" min={0} max={max} step={1} value={value}
        onPointerDown={() => useStore.getState().beginGesture()}
        onPointerUp={() => useStore.getState().endGesture()}
        onChange={(e) => set(Number(e.target.value), !!useStore.getState().gestureBase)} />
      <NumberField value={value} min={0} max={max} title="모서리 반경 (px)" onChange={(v) => set(v)} />
      <button type="button" className={'radius-preset' + (value === Math.round(preset) ? ' active' : '')} title={`모서리 ${preset}px`} aria-label={`Corner radius ${preset}px`}
        disabled={preset > max} onMouseDown={(e) => e.preventDefault()} onClick={() => set(preset)}>{preset}</button>
    </>
  );
}

/** Compact font dropdown. `value` null = mixed fonts in the selection. */
function FontButton({ title, value, onChange }: { title: string; value: SlideFont | null; onChange: (f: SlideFont) => void }) {
  return (
    <Popover title={title} button={<span className="small-label font-btn">{value ?? '혼합'} ▾</span>}>
      {(close) => (
        <div className="menu">
          {SLIDE_FONTS.map((f) => (
            <div key={f.id} className={`menu-item${f.id === value ? ' sel' : ''}`} style={{ fontFamily: f.stack }} onClick={() => { onChange(f.id); close(); }}>{f.id}</div>
          ))}
        </div>
      )}
    </Popover>
  );
}

function TextProps({ el, editing, box = true }: { el: TextElement; editing: boolean; box?: boolean }) {
  useEditorTick();
  useStore((s) => s.mathLeafSel); // the shown opacity is that of the picked equation symbols
  const ed = editing ? getActiveEditor() : null;
  // A line sized with #/##/###/#### has its own size; while the caret is on it, the field edits that line.
  const inCode = !!ed?.isActive('codeBlock');
  // Inside a Code Block the field shows/edits that block's own size (older blocks without one render at .85em of the box size).
  const codeSize = inCode ? (ed!.getAttributes('codeBlock').fontSize as number | null) ?? Math.round(el.style.fontSize * 0.85 * 2) / 2 : undefined;
  // Inside a Callout / Quote the field sizes just the selected lines (same per-line `fontSize` as #/##/###).
  const inBlock = !!ed && !inCode && inSizedBlock(ed);
  // In a plain text box: a selection inside one line sizes just those characters; otherwise the selected lines
  // (the caret's line when nothing is selected). Table cells / shapes (no per-line size) keep sizing the whole box.
  const inLine = !!ed && !inCode && !inBlock && ed.schema.nodes.paragraph.spec.attrs?.fontSize !== undefined;
  const inChars = inLine && inLineSelection(ed!.state);
  const lineSize = inCode ? codeSize : inBlock || inLine ? selectionLineSize(ed!) ?? undefined : (ed?.getAttributes('paragraph').fontSize as number | undefined);
  const size = (inChars ? charSizeAt(ed!.state) ?? undefined : undefined) ?? lineSize ?? el.style.fontSize;
  const setSize = (v: number) => {
    if (ed && inChars) setSelectionCharSize(ed, v === (lineSize ?? el.style.fontSize) ? null : v);
    else if (ed && (inBlock || inLine)) setSelectionLineSize(ed, v === el.style.fontSize ? null : v);
    else if (ed && inCode) ed.chain().focus().updateAttributes('codeBlock', { fontSize: v }).run();
    else if (ed && lineSize) ed.chain().focus().updateAttributes('paragraph', { fontSize: v }).run();
    else setTextStyle({ fontSize: v });
  };
  return (
    <>
      <Btn title="글자 작게" onClick={() => setSize(Math.max(6, size - 2))}>−</Btn>
      <NumberField value={size} min={6} max={300} title={inCode ? '코드 블록 글자 크기 (px)' : inChars ? '선택한 글자 크기 (px)' : inBlock || inLine ? '선택한 줄의 글자 크기 (px)' : lineSize ? '이 줄의 글자 크기 (px)' : '글자 크기 (px)'} onChange={setSize} />
      <Btn title="글자 크게" onClick={() => setSize(size + 2)}>+</Btn>
      <Sep />
      <FontButton title="선택한 텍스트 글꼴" value={activeTextFont(el, editing)} onChange={setSelectionFont} />
      <Sep />
      <Btn title="굵게 ⌘B" active={markActive('bold', el, editing)} onClick={() => toggleMark('bold')}><b>B</b></Btn>
      <Btn title="기울임 ⌘I" active={markActive('italic', el, editing)} onClick={() => toggleMark('italic')}><i style={{ fontFamily: 'serif' }}>I</i></Btn>
      <Btn title="밑줄 ⌘U" active={markActive('underline', el, editing)} onClick={() => toggleMark('underline')}><u>U</u></Btn>
      <Btn title="취소선" active={markActive('strike', el, editing)} onClick={() => toggleMark('strike')}><s>S</s></Btn>
      <TextColorButton value={activeTextColor(el, editing)} opacity={activeTextOpacity(el, editing)} />
      <HighlightButton value={activeTextColor(el, editing, 'highlight')} opacity={activeTextOpacity(el, editing, 'highlight')} />
      <Btn title="링크 ⌘K (⌘+클릭으로 열기)" active={!!ed?.isActive('userLink')} disabled={!ed} onClick={() => ed && openLinkPopover(ed)}>🔗</Btn>
      <Btn title="인라인 코드 (Inline Code)" active={markActive('code', el, editing)} onClick={() => toggleMark('code')}>{Icons.code}</Btn>
      <Sep />
      <Btn title="왼쪽 정렬" active={el.style.align === 'left'} onClick={() => setTextStyle({ align: 'left' })}>{Icons.tAlignL}</Btn>
      <Btn title="가운데 정렬" active={el.style.align === 'center'} onClick={() => setTextStyle({ align: 'center' })}>{Icons.tAlignC}</Btn>
      <Btn title="오른쪽 정렬" active={el.style.align === 'right'} onClick={() => setTextStyle({ align: 'right' })}>{Icons.tAlignR}</Btn>
      <Sep />
      <Btn title="글머리 기호 ( - 입력)" active={!!ed?.isActive('bulletList')} onClick={() => toggleList('bullet')}>{Icons.list}</Btn>
      <Btn title="번호 목록 ( 1. 입력)" active={!!ed?.isActive('orderedList')} onClick={() => toggleList('ordered')}>{Icons.olist}</Btn>
      <Popover title="줄 간격" button={<span className="small-label">↕ {el.style.lineHeight}</span>}>
        {(close) => (
          <div className="menu">
            {[1.0, 1.15, 1.25, 1.35, 1.5, 1.75, 2.0].map((v) => (
              <div key={v} className={`menu-item${v === el.style.lineHeight ? ' sel' : ''}`} onClick={() => { setTextStyle({ lineHeight: v }); close(); }}>{v}</div>
            ))}
          </div>
        )}
      </Popover>
      {box && <>
        <PaletteColorButton translucent title="상자 배경" label={<span className="small-label">배경</span>} value={el.style.fill}
          onChange={(c) => setTextStyle({ fill: c })} onNone={() => setTextStyle({ fill: null })} />
        <BorderButton el={el} />
      </>}
    </>
  );
}

/** A shape being text-edited, seen through the text-box toolbar (only its text style/doc are read). */
const shapeAsText = (el: ShapeElement): TextElement => ({ ...el, type: 'text', doc: el.doc ?? emptyDoc(), style: shapeTextStyle(el) } as unknown as TextElement);

function ShapeProps({ el }: { el: ShapeElement }) {
  const upd = (fn: (d: ShapeElement) => void) => useStore.getState().updateElements([el.id], (d) => fn(d as ShapeElement));
  return (
    <>
      <ShapeFillButton value={el.fill} onChange={(c) => upd((d) => { d.fill = c; })} />
      <PaletteColorButton translucent title="테두리 (Border)" label={<span className="small-label">테두리</span>} noneLabel="테두리 없음"
        value={el.stroke} onChange={(c) => upd((d) => { d.stroke = c; })} onNone={() => upd((d) => { d.stroke = null; })} />
      <WidthButton title="테두리 두께" allowNone value={el.stroke ? el.strokeWidth : null}
        onChange={(w) => upd((d) => {
          if (w === null) { d.stroke = null; return; }
          d.strokeWidth = w;
          if (!d.stroke) d.stroke = DEFAULT_TEXT_COLOR; // picking a width on a borderless shape adds a border
        })} />
      <Sep />
      <Btn title="사각형" active={el.shape === 'rect'} onClick={() => upd((d) => { d.shape = 'rect'; })}>▭</Btn>
      <Btn title="둥근 사각형" active={el.shape === 'roundRect'} onClick={() => upd((d) => { d.shape = 'roundRect'; })}>▢</Btn>
      <Btn title="타원" active={el.shape === 'ellipse'} onClick={() => upd((d) => { d.shape = 'ellipse'; })}>◯</Btn>
      {el.shape === 'roundRect' && <>
        <span className="small-label">모서리</span>
        <NumberField value={el.radius} min={0} max={400} title="모서리 반경" onChange={(v) => upd((d) => { d.radius = v; })} />
      </>}
      {el.doc && <Btn wide className={el.autoFit ? 'active' : ''} title={el.autoFit ? '글이 도형에 맞게 조금 작아집니다 (최소 16px). 누르면 끕니다' : '글이 도형보다 길면 조금 작게 맞춥니다 (최소 16px)'}
        onClick={() => upd((d) => { if (d.autoFit) delete d.autoFit; else d.autoFit = shapeTextStyle(d).fontSize; })}>글자 맞춤</Btn>}
    </>
  );
}

function LineProps({ el }: { el: LineElement }) {
  const upd = (fn: (d: LineElement) => void) => useStore.getState().updateElements([el.id], (d) => fn(d as LineElement));
  return (
    <>
      <PaletteColorButton title="선 색" label={<span className="small-label">선</span>} value={el.stroke} onChange={(c) => upd((d) => { d.stroke = c; })} />
      <WidthButton title="선 두께" value={el.strokeWidth} onChange={(w) => w && upd((d) => { d.strokeWidth = w; })} />
      <Btn title="점선" active={el.dashed} onClick={() => upd((d) => { d.dashed = !d.dashed; })}>┄</Btn>
      <Btn title="시작 화살표" active={el.arrowStart} onClick={() => upd((d) => { d.arrowStart = !d.arrowStart; })}>←</Btn>
      <Btn title="끝 화살표" active={el.arrowEnd} onClick={() => upd((d) => { d.arrowEnd = !d.arrowEnd; })}>→</Btn>
    </>
  );
}

function ImageProps({ el }: { el: ImageElement }) {
  const asset = useStore((s) => s.assets[el.assetId]);
  const cropping = useStore((s) => s.cropEditId === el.id);
  const st = useStore.getState();
  const c = cropOf(el);
  const resetCrop = () => {
    // Show the whole image again at its current scale, kept on the slide.
    const R = sourceRect(el, c);
    const k = Math.min(1, SLIDE_W / R.w, SLIDE_H / R.h);
    const w = R.w * k, h = R.h * k;
    const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
    st.updateElements([el.id], (d) => {
      const i = d as ImageElement;
      i.crop = undefined;
      i.w = Math.round(w); i.h = Math.round(h);
      i.x = Math.round(Math.min(Math.max(cx - w / 2, 0), SLIDE_W - w));
      i.y = Math.round(Math.min(Math.max(cy - h / 2, 0), SLIDE_H - h));
    });
  };
  if (cropping) {
    return (
      <>
        <Btn wide className="active" title="크롭 완료 (Esc / Enter / 바깥 클릭)" onClick={() => st.exitCrop()}>✓ 크롭 완료</Btn>
        <Btn wide title="크롭 해제 — 원본 전체 보기" onClick={() => { st.exitCrop(); resetCrop(); }}>크롭 해제</Btn>
        <span className="hint">드래그 = 이미지 이동 · 휠/핀치·파란 점 = 확대/축소 · 흰 핸들 = 크롭 영역</span>
      </>
    );
  }
  return (
    <>
      <Btn wide title="크롭 편집 (더블클릭 / Enter)" onClick={() => st.enterCrop(el.id)}>크롭</Btn>
      {isCropped(el.crop) && <Btn wide title="크롭 해제 — 원본 전체 보기" onClick={resetCrop}>크롭 해제</Btn>}
      <Btn wide title="원본 비율로 되돌리기" onClick={() => {
        if (!asset) return;
        st.updateElements([el.id], (d) => { d.h = Math.round(d.w * (c.h * asset.height) / (c.w * asset.width)); });
      }}>원본 비율</Btn>
      <Btn title="링크 ⌘K (⌘+클릭으로 열기)" active={!!el.link} onClick={() => openImageLink(el)}>🔗</Btn>
      <CaptionButton el={el} />
      <BorderButton el={el} />
      <RadiusControl el={el} />
      <span className="hint">드래그 = 비율 유지 · ⌥ Option = 자유 변형 · ⇧ Shift = 크롭 · 더블클릭 = 크롭 편집</span>
    </>
  );
}

/** Whether the slide's layout places the selection or the user does. */
function SlotProps({ els, slide }: { els: SlideElement[]; slide: Slide }) {
  if (!layoutRoot(slide)) return null;
  const st = useStore.getState();
  const held = els.filter((e) => isSlotted(slide, e));
  const free = els.filter((e) => !isSlotted(slide, e) && (e.type === 'text' || e.type === 'image' || e.type === 'table'));
  const own = held.filter((e) => (e.type === 'text' || e.type === 'table') && e.styleOverrides?.length);
  return (
    <>
      {own.length > 0 && <Btn wide title="직접 바꾼 글자 크기·색·정렬을 지우고 디자인 기본값을 따릅니다" onClick={() => st.resetStyle(own.map((e) => e.id))}>기본 스타일</Btn>}
      {held.length > 0 && <Btn wide title="레이아웃에서 빼서 직접 옮기고 크기를 조절합니다" onClick={() => st.setFree(held.map((e) => e.id), true)}>자유 배치</Btn>}
      {!held.length && free.length > 0 && <Btn wide title="슬라이드 레이아웃의 빈 영역에 맞춰 넣습니다" onClick={() => st.setFree(free.map((e) => e.id), false)}>레이아웃에 넣기</Btn>}
    </>
  );
}

/** Link free elements to the picture, table or text they mark, so they follow it. */
function LinkProps({ els, slide }: { els: SlideElement[]; slide: Slide }) {
  const st = useStore.getState();
  const linked = els.filter((e) => e.anchor);
  if (linked.length) return <Btn wide title="연결을 끊습니다. 지금 자리에 그대로 남고, 다시 자동으로 연결되지 않습니다" onClick={() => st.unlink(linked.map((e) => e.id))}>연결 해제</Btn>;
  const { marks, target } = obviousTarget(slide, els.map((e) => e.id));
  const ids = marks.map((e) => e.id);
  // A picture alone is content, not a mark: offered only when it lies on another one.
  if (!ids.length || !targetsFor(slide, ids).length || (!target && marks.every((e) => e.type === 'image'))) return null;
  return <Btn wide title="그림이나 표에 연결합니다. 옮기거나 크기가 바뀌면 함께 움직입니다" onClick={() => {
    if (target) st.link(ids, target.id);
    else { useStore.setState({ linkPick: ids }); flash('연결할 그림, 표 또는 글을 클릭하세요 (Esc 취소)'); }
  }}>연결</Btn>;
}

function ArrangeProps({ count }: { count: number }) {
  const st = useStore.getState();
  return (
    <>
      <Popover title="정렬" button={<span className="small-label">{Icons.alignC} 정렬</span>}>
        {(close) => (
          <div className="align-grid" onClick={close}>
            <div className="menu-caption">{count > 1 ? '선택한 개체끼리' : '슬라이드 기준'}</div>
            <Btn title="왼쪽" onClick={() => alignSelection('left')}>{Icons.alignL}</Btn>
            <Btn title="가로 가운데" onClick={() => alignSelection('hcenter')}>{Icons.alignC}</Btn>
            <Btn title="오른쪽" onClick={() => alignSelection('right')}>{Icons.alignR}</Btn>
            <Btn title="위" onClick={() => alignSelection('top')}>{Icons.alignT}</Btn>
            <Btn title="세로 가운데" onClick={() => alignSelection('vcenter')}>{Icons.alignM}</Btn>
            <Btn title="아래" onClick={() => alignSelection('bottom')}>{Icons.alignB}</Btn>
            {count >= 3 && <>
              <Btn title="가로 간격 균등" onClick={() => distributeSelection('h')}>{Icons.distH}</Btn>
              <Btn title="세로 간격 균등" onClick={() => distributeSelection('v')}>{Icons.distV}</Btn>
            </>}
          </div>
        )}
      </Popover>
      <Btn title="맨 앞으로 ⌘⇧]" onClick={() => st.reorderSelection('front')}>{Icons.front}</Btn>
      <Btn title="맨 뒤로 ⌘⇧[" onClick={() => st.reorderSelection('back')}>{Icons.back}</Btn>
      <Btn title="복제 ⌘D" onClick={duplicateSelection}>{Icons.copy}</Btn>
      <Btn title="삭제 ⌫" onClick={() => st.deleteSelection()}>{Icons.trash}</Btn>
    </>
  );
}

/** Marks on a part of the picture that is cropped away: they are not drawn, so this is where they can be reached. */
function CroppedMarks({ el, slide }: { el: ImageElement; slide: Slide }) {
  const ids = slide.elements.filter((e) => e.cropped && e.anchor?.to === el.id).map((e) => e.id);
  if (!ids.length) return null;
  const st = useStore.getState();
  return (
    <Popover title="잘린 부분을 가리키는 표시" button={<span className="small-label" data-cropped-marks={ids.length}>숨은 표시 {ids.length} ▾</span>}>
      {(close) => (
        <div className="menu">
          <div className="menu-caption">크롭을 넓히면 다시 나타납니다</div>
          <div className="menu-item" data-cropped="show" onClick={() => { st.unlink(ids); st.select(ids); close(); }}>연결을 끊고 보이기</div>
          <div className="menu-item danger" data-cropped="delete" onClick={() => { st.commit((d) => { const s = d.slides.find((x) => x.id === slide.id)!; s.elements = s.elements.filter((e) => !ids.includes(e.id)); }); close(); }}>삭제</div>
        </div>
      )}
    </Popover>
  );
}

export function PropsBar() {
  const selection = useStore((s) => s.selection);
  const editingId = useStore((s) => s.editingId);
  const slide = useStore((s) => s.deck.slides.find((x) => x.id === s.currentSlideId)!);
  const slideIdx = useStore((s) => s.deck.slides.findIndex((x) => x.id === s.currentSlideId));
  const total = useStore((s) => s.deck.slides.length);
  const deck = useStore((s) => s.deck);
  const cropping = useStore((s) => !!s.cropEditId);
  const els = slide.elements.filter((e) => selection.includes(e.id));
  const one: SlideElement | undefined = els.length === 1 ? els[0] : undefined;

  return (
    <div className="propsbar">
      {!els.length && (
        <>
          <span className="small-label">슬라이드 {slideIdx + 1} / {total}</span>
          <Sep />
          <Btn wide title="이 슬라이드의 레이아웃 ( / )" onClick={() => useStore.setState({ layoutPicker: 'change' })}>레이아웃: {slide.layout ? LAYOUT_PRESETS[slide.layout.preset]?.label ?? '자유 배치' : '자유 배치'}</Btn>
          {slide.layout?.density === 'compact' && <Btn wide className="active" title="촘촘하게 보는 중입니다. 누르면 원래 크기로 돌아갑니다" onClick={() => useStore.getState().setCompact(false)}>촘촘하게</Btn>}
          <Sep />
          <ThemeColorButton value={themeColorOf(deck)} onChange={(c) => useStore.getState().commit((d) => { d.themeColor = c; })} />
          <PaletteColorButton title="슬라이드 배경" label={<span className="small-label">배경색</span>} value={slide.background}
            onChange={(c) => useStore.getState().commit((d) => { d.slides[slideIdx].background = c; })} />
          <span className="hint">빈 곳 클릭 → 텍스트 · 텍스트에서 <kbd>/math</kbd> → 수식 · 이미지는 끌어다 놓기 / ⌘V</span>
        </>
      )}
      {one?.type === 'text' && <TextProps el={one} editing={editingId === one.id} />}
      {one?.type === 'shape' && editingId === one.id && <><TextProps el={shapeAsText(one)} editing box={false} /><Sep /></>}
      {one?.type === 'shape' && <ShapeProps el={one} />}
      {one?.type === 'table' && <TableProps el={one} editing={editingId === one.id} />}
      {one?.type === 'line' && <LineProps el={one} />}
      {one?.type === 'image' && <><ImageProps el={one} />{!cropping && <CroppedMarks el={one} slide={slide} />}</>}
      {one && one.type !== 'image' && one.type !== 'table' && <CaptionButton el={one} />}
      {els.length > 1 && els.every((e) => e.type === 'text') && (
        <>
          <Btn title="굵게" onClick={() => toggleMark('bold')}><b>B</b></Btn>
          <NumberField value={(els[0] as TextElement).style.fontSize} min={6} max={300} title="글자 크기" onChange={(v) => setTextStyle({ fontSize: v })} />
          <TextColorButton value={(() => {
            const colors = els.map((el) => activeTextColor(el as TextElement, false));
            return colors.every((c) => c === colors[0]) ? colors[0] : null;
          })()} opacity={(() => {
            const all = els.map((el) => activeTextOpacity(el as TextElement, false));
            return all.every((o) => o === all[0]) ? all[0] : null;
          })()} />
        </>
      )}
      {els.length > 0 && (
        <>
          <div className="spacer" />
          <LinkProps els={els} slide={slide} />
          <SlotProps els={els} slide={slide} />
          <ArrangeProps count={els.length} />
        </>
      )}
    </div>
  );
}
