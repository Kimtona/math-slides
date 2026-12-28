import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Box, ImageElement, LineElement, ShapeElement, Slide, SlideElement, TableElement, TextElement } from '../model/types';
import { resizeColumn, resizeLastColumn, scaleTable } from '../model/table';
import { addCol, addRow } from '../editor/tableActions';
import { clampFrameToSource, coverFrame, cropFrom, cropOf, sourceRect } from '../model/imageCrop';
import { SLIDE_H, SLIDE_W } from '../model/types';
import { lineBox } from '../model/defaults';
import { themedTextColor, todoAccent } from '../model/theme';
import { boxOf, intersects, lineAxisHint, snap1, snapMove, snapTargets, translate, unionBox, type Guide } from '../model/geometry';
import { currentSlide, openedBox, useStore } from '../store/store';
import { TableView } from '../render/TableView';
import { captionStyle, CitationLabel, ElementBody, elementBoxStyle, elementClass, footerParts, LineSvg, ShapeView, slideNumberText, staticCaption, ThemeDecor, useFooterStyles } from '../render/ElementView';
import { CAPTION_GAP } from '../model/typography';
import { extractCitations, resolveCitation } from '../citations/resolve';
import { findCitations } from '../citations/providers';
import { TextEditor } from '../editor/TextEditor';
import { armMathPick } from '../editor/mathNodes';
import { insertImageFiles, insertTable, insertTextAt, pickImages } from './insert';
import { isSlotted } from '../model/layout/presets';
import { autoTarget, marksOf, targetsFor } from '../model/anchor';
import { freeElement } from '../model/layout/remap';
import { accepts, dropTarget, moveBoundary, type AreaBox } from '../model/layout/drop';
import type { SplitBox } from '../model/layout/engine';
import { flash } from '../store/persistence';
import { slideTokens, tokensOf } from '../model/design';
import { layoutInfo } from '../store/layout';
import { scaleParagraphSizes } from '../editor/extensions';
import { slideFontVars } from '../model/fonts';
import { isQuickDrawBigEnough, newQuickDrawRect, quickDrawBox, QUICK_DRAW_COLOR, QUICK_DRAW_WIDTH } from '../model/quickDraw';
import { blockArrowFromHeadDrag, blockArrowFromShaftDrag, blockArrowHandles } from '../model/blockArrow';

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'p1' | 'p2';
const SNAP_PX = 6;
const DRAG_START_PX = 3;

// The canvas scale is needed by pointer handlers that live outside React state.
const view = { scale: 1, slideEl: null as HTMLDivElement | null };

function toSlide(clientX: number, clientY: number) {
  const r = view.slideEl!.getBoundingClientRect();
  return { x: (clientX - r.left) / view.scale, y: (clientY - r.top) / view.scale };
}

/** Tracks a pointer drag on window until release. */
function track(e: React.PointerEvent | PointerEvent, onMove: (ev: PointerEvent, dx: number, dy: number) => void, onUp: (ev: PointerEvent, moved: boolean) => void) {
  const sx = e.clientX, sy = e.clientY;
  let moved = false;
  const move = (ev: PointerEvent) => {
    const dx = (ev.clientX - sx) / view.scale, dy = (ev.clientY - sy) / view.scale;
    if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < DRAG_START_PX) return;
    moved = true;
    onMove(ev, dx, dy);
  };
  const up = (ev: PointerEvent) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    onUp(ev, moved);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

function otherBoxes(exclude: Set<string>): Box[] {
  // Marks linked to a moving element move along: they are no reference to snap to.
  return currentSlide().elements.filter((e) => !e.cropped && !exclude.has(e.id) && !(e.anchor && exclude.has(e.anchor.to))).map(boxOf);
}

// ---------- Quick Draw (⌥⇧ + drag) ----------

/** Quick Draw starts only when ⌥ and ⇧ are both down at pointer-down, and never while editing text, a cell or a crop. */
function quickDrawStarts(e: React.PointerEvent): boolean {
  if (e.button !== 0 || !e.altKey || !e.shiftKey || e.metaKey || e.ctrlKey) return false;
  const st = useStore.getState();
  if (st.editingId || st.editCell || st.cropEditId || st.presenting || st.exportMode) return false;
  const t = e.target as Element;
  if (t.closest('input, textarea, select, button, [contenteditable="true"], .footer-ref, .footer-citations')) return false;
  const p = toSlide(e.clientX, e.clientY);
  return p.x >= 0 && p.y >= 0 && p.x <= SLIDE_W && p.y <= SLIDE_H;
}

/** Drags out a preview box (local state only, nothing stored); release creates one ordinary Rectangle, Esc cancels. */
function startQuickDraw(e: React.PointerEvent, setPreview: (b: Box | null) => void) {
  e.preventDefault();
  e.stopPropagation();
  const start = toSlide(e.clientX, e.clientY);
  let cur = start, done = false;
  const finish = (create: boolean) => {
    if (done) return;
    done = true;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', cancel, true);
    window.removeEventListener('keydown', key, true);
    window.removeEventListener('blur', cancel);
    setPreview(null);
    if (!create) return;
    const box = quickDrawBox(start, cur);
    if (!isQuickDrawBigEnough(box)) return;
    const el = newQuickDrawRect(box), s = useStore.getState();
    s.beginGesture();
    s.addElements([el]);
    s.autoLink([el.id]); // drawn right on a picture: it belongs to it
    s.endGesture();
  };
  const move = (ev: PointerEvent) => { cur = toSlide(ev.clientX, ev.clientY); setPreview(quickDrawBox(start, cur)); };
  const up = (ev: PointerEvent) => { cur = toSlide(ev.clientX, ev.clientY); finish(true); };
  const cancel = () => finish(false);
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape') return;
    ev.preventDefault(); ev.stopPropagation(); // not also "deselect"
    finish(false);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', cancel, true);
  window.addEventListener('keydown', key, true);
  window.addEventListener('blur', cancel);
}

// ---------- element drag ----------

// ---------- links inside text (TOC entries → Sub-title slide, References → paper) ----------

let pendingLink: number | undefined;

/** A click (no drag) on a link in a box that isn't being edited follows it — unless a
 *  double-click (= edit) follows within 250ms. */
function followLinkLater(target: Element | null): boolean {
  const a = target?.closest?.('.slide-content .el a[href]') as HTMLAnchorElement | null;
  if (!a) return false;
  const href = a.getAttribute('href')!;
  clearTimeout(pendingLink);
  pendingLink = window.setTimeout(() => {
    if (href.startsWith('#slide-')) {
      const id = href.slice('#slide-'.length);
      if (useStore.getState().deck.slides.some((x) => x.id === id)) useStore.getState().goToSlide(id);
    } else window.open(href, '_blank', 'noopener');
  }, 250);
  return true;
}
const cancelPendingLink = () => clearTimeout(pendingLink);

/** The table cell (data-r / data-c on its <td>) under a viewport point, if any. */
function cellAt(x: number, y: number): { row: number; col: number } | null {
  const td = document.elementFromPoint(x, y)?.closest?.('td[data-r]') as HTMLElement | null;
  return td ? { row: Number(td.dataset.r), col: Number(td.dataset.c) } : null;
}

/** During a free drag: shows what the elements would be linked to if they were dropped now (⌘ = nothing). */
function previewLink(ids: string[], ev: { metaKey: boolean; ctrlKey: boolean }) {
  const slide = currentSlide();
  const hit = ev.metaKey || ev.ctrlKey ? null : slide.elements.filter((x) => ids.includes(x.id)).map((x) => ({ x, t: autoTarget(slide, x) })).find(({ x, t }) => t && x.anchor?.to !== t.id);
  const next = hit?.t?.id ?? null;
  if (useStore.getState().linkPreview !== next) useStore.setState({ linkPreview: next });
}
/** End of a drag: the link belongs to the same undo step. */
function finishDrag(ids: string[], ev: { metaKey: boolean; ctrlKey: boolean }) {
  const s = useStore.getState();
  useStore.setState({ linkPreview: null });
  if (!ev.metaKey && !ev.ctrlKey) s.autoLink(ids);
  s.endGesture();
}

function startMove(e: React.PointerEvent, el: SlideElement) {
  const st = useStore.getState();
  let ids = st.selection;
  const wasSelected = ids.includes(el.id);
  if (e.shiftKey) {
    ids = wasSelected ? ids.filter((i) => i !== el.id) : [...ids, el.id];
    st.select(ids);
    if (wasSelected) return;
  } else if (!wasSelected) {
    ids = [el.id];
    st.select(ids);
  }
  // Already selected text box, press on a rendered equation symbol: edit mode + symbol picking instead of a move (box moves from anywhere else).
  if (wasSelected && !e.shiftKey && el.type === 'text' && ids.length === 1 && armMathPick(e, el.id)) { st.startEditing(el.id, { x: e.clientX, y: e.clientY }); return; }
  const slide = currentSlide();
  const held = slide.elements.filter((x) => ids.includes(x.id) && isSlotted(slide, x));
  const along = marksOf(slide, held.map((x) => x.id)); // selected together with the picture they are linked to: they follow it anyway
  const idSet = new Set(ids.filter((i) => !held.some((x) => x.id === i) && !along.some((x) => x.id === i))); // elements placed by the layout stay put
  if (held.length && !idSet.size) return startHeldMove(e, el, held, wasSelected);
  const origs = new Map(currentSlide().elements.filter((x) => idSet.has(x.id)).map((x) => [x.id, x]));
  const startBox = unionBox([...origs.values()].map(boxOf)) ?? boxOf(el);
  const targets = snapTargets(otherBoxes(idSet));

  track(e, (ev, dx, dy) => {
    const s = useStore.getState();
    s.beginGesture();
    let guides: Guide[] = [];
    if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    if (!ev.altKey) {
      const sn = snapMove({ ...startBox, x: startBox.x + dx, y: startBox.y + dy }, targets, SNAP_PX / view.scale);
      dx += sn.dx; dy += sn.dy; guides = sn.guides;
    }
    s.updateElements([...idSet], (d) => translate(d as SlideElement, origs.get(d.id)!, Math.round(dx), Math.round(dy)), true);
    useStore.setState({ guides });
    previewLink([...idSet], ev);
  }, (ev, moved) => {
    useStore.setState({ guides: [] });
    if (moved) finishDrag([...idSet], ev); else clickElement(e, ev, el, wasSelected);
  });
}

/** While content or a boundary is dragged, the pointer passes over other texts: they must not get selected. */
function arranging(on: boolean) {
  view.slideEl?.closest('.canvas-viewport')?.classList.toggle('arranging', on);
  if (on) window.getSelection()?.removeAllRanges();
}

/** Press and release without a drag. */
function clickElement(e: React.PointerEvent, ev: PointerEvent, el: SlideElement, wasSelected: boolean) {
  const s = useStore.getState();
  if (!e.shiftKey && followLinkLater(e.target as Element)) return;
  if (wasSelected && !e.shiftKey && el.type === 'text' && s.selection.length === 1) {
    // Click on an already-selected text box: start typing where clicked.
    s.startEditing(el.id, { x: ev.clientX, y: ev.clientY });
  } else if (wasSelected && !e.shiftKey && el.type === 'table' && s.selection.length === 1) {
    // Click on an already-selected table: edit the cell that was clicked.
    const c = cellAt(ev.clientX, ev.clientY);
    s.startCellEditing(el.id, c?.row ?? 0, c?.col ?? 0, { x: ev.clientX, y: ev.clientY });
  } else if (wasSelected && !e.shiftKey && s.selection.length > 1) s.select([el.id]);
}

let toldFree = false;

/**
 * Drag of content placed by the slide's layout: it goes to another area, another place in its area, or changes places with what is
 * there; a mark shows where. Nothing is stored before the drop. With ⌘ (also pressed or released during the drag) it leaves the
 * layout and moves freely. Esc cancels. One undo step.
 */
function startHeldMove(e: React.PointerEvent, el: SlideElement, held: SlideElement[], wasSelected: boolean) {
  const { deck, assets } = useStore.getState();
  const { areas } = layoutInfo(deck, currentSlide(), assets);
  const ids = held.map((x) => x.id), shown = [...ids, ...marksOf(currentSlide(), ids).map((x) => x.id)], idSet = new Set(ids);
  const origs = new Map(held.map((x) => [x.id, x]));
  const startBox = unionBox(held.map(boxOf))!, targets = snapTargets(otherBoxes(idSet));
  let last: { ev: PointerEvent; dx: number; dy: number } | null = null, free = false, off = false;

  /** Back to the state before the drag. */
  const restore = () => {
    const base = useStore.getState().gestureBase;
    useStore.setState({ ...(free && base ? { deck: base, gestureBase: null } : {}), slotDrag: null, guides: [] });
    free = false;
  };
  const apply = (mods: { metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }) => {
    if (!last || off) return;
    let { dx, dy } = last;
    if (mods.metaKey || mods.ctrlKey) {
      const s = useStore.getState();
      if (!free) { useStore.setState({ slotDrag: null }); s.beginGesture(); free = true; }
      let guides: Guide[] = [];
      if (mods.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      if (!mods.altKey) {
        const sn = snapMove({ ...startBox, x: startBox.x + dx, y: startBox.y + dy }, targets, SNAP_PX / view.scale);
        dx += sn.dx; dy += sn.dy; guides = sn.guides;
      }
      s.updateElements(ids, (d) => { delete d.slot; delete d.captionFrame; translate(d as SlideElement, freeElement(origs.get(d.id)!), Math.round(dx), Math.round(dy)); }, true);
      useStore.setState({ guides });
      return;
    }
    if (free) restore();
    const p = toSlide(last.ev.clientX, last.ev.clientY);
    useStore.setState({ slotDrag: { ids: shown, dx, dy, target: dropTarget(currentSlide(), areas, held, p.x, p.y) } });
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape' && last && !off) { ev.preventDefault(); ev.stopPropagation(); restore(); off = true; }
    else if (ev.key === 'Meta' || ev.key === 'Control') apply(ev);
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  track(e, (ev, dx, dy) => { if (!last) arranging(true); last = { ev, dx, dy }; apply(ev); }, (ev, moved) => {
    arranging(false);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
    if (!moved) { clickElement(e, ev, el, wasSelected); return; }
    if (off) return;
    if (ev.type === 'pointercancel') { restore(); return; }
    const s = useStore.getState(), target = s.slotDrag?.target;
    useStore.setState({ slotDrag: null, guides: [] });
    if (free) { s.endGesture(); return; }
    if (target) s.dropInto(ids, target);
    if (!toldFree) { toldFree = true; flash('⌘를 누르고 끌면 자유 배치로 옮길 수 있습니다'); }
  });
}

/** Drag the boundary between two parts of a layout: only these two change. One undo step per drag. */
function startRatioDrag(e: React.PointerEvent, split: SplitBox, i: number, setActive: (on: boolean) => void) {
  if (e.button !== 0) return;
  e.stopPropagation();
  e.preventDefault();
  const st = useStore.getState();
  if (st.editingId) st.stopEditing();
  if (st.cropEditId) st.exitCrop();
  const sum = split.shares.reduce((a, b) => a + b, 0), upTo = (split.shares.slice(0, i + 1).reduce((a, b) => a + b, 0) / sum) * 100;
  setActive(true);
  arranging(true);
  track(e, (ev, dx, dy) => {
    const s = useStore.getState();
    s.beginGesture();
    const d = split.kind === 'columns' ? dx : dy;
    s.setRatios(split.name, moveBoundary(split.shares, i, upTo + (d / split.free) * 100, ev.altKey ? 0 : (SNAP_PX / view.scale / split.free) * 100), true);
  }, (_ev, moved) => { setActive(false); arranging(false); if (moved) useStore.getState().endGesture(); });
}

// ---------- Block Arrow geometry adjustment ----------

/** Drag an adjustment handle of a Block Arrow: changes shaft/head proportions only, never x/y/w/h. One undo step per drag. */
function startAdjust(e: React.PointerEvent, el: ShapeElement, which: 'shaft' | 'head') {
  e.stopPropagation();
  e.preventDefault();
  const st = useStore.getState();
  if (st.editingId) st.stopEditing();
  track(e, (ev) => {
    const s = useStore.getState();
    s.beginGesture();
    const p = toSlide(ev.clientX, ev.clientY);
    s.updateElements([el.id], (d) => {
      const a = d as ShapeElement;
      if (which === 'shaft') a.shaft = round3(blockArrowFromShaftDrag(a, p.y - a.y));
      else a.head = round3(blockArrowFromHeadDrag(a, p.x - a.x));
    }, true);
  }, (_ev, moved) => { if (moved) useStore.getState().endGesture(); });
}
const round3 = (v: number) => Math.round(v * 1000) / 1000;

// ---------- resize ----------

function startResize(e: React.PointerEvent, el: SlideElement, handle: Handle, opts: { crop?: boolean } = {}) {
  e.stopPropagation();
  e.preventDefault();
  const st = useStore.getState();
  if (st.editingId) st.stopEditing();
  const o = el;
  const targets = snapTargets(otherBoxes(new Set([el.id])));
  const thr = () => SNAP_PX / view.scale;
  if (o.type === 'line') return startLineEndpointDrag(e, o, handle as 'p1' | 'p2', targets, thr);

  track(e, (ev) => {
    const s = useStore.getState();
    s.beginGesture();
    const p = toSlide(ev.clientX, ev.clientY);
    const guides: Guide[] = [];

    if (o.type === 'table') {
      resizeTableWidth(o, handle, p, ev, targets, thr(), guides);
      useStore.setState({ guides });
      return;
    }

    if (o.type === 'image') {
      resizeImage(o, handle, p, ev, targets, thr(), guides, opts.crop || ev.shiftKey);
      useStore.setState({ guides });
      return;
    }

    const hasW = handle.includes('w'), hasE = handle.includes('e'), hasN = handle.includes('n'), hasS = handle.includes('s');
    let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
    if (hasW) x1 = p.x; if (hasE) x2 = p.x; if (hasN) y1 = p.y; if (hasS) y2 = p.y;
    if (!ev.altKey) {
      if (hasW || hasE) {
        const sn = snap1([hasW ? x1 : x2], targets.xs, thr());
        if (sn) { if (hasW) x1 += sn.delta; else x2 += sn.delta; guides.push({ axis: 'x', pos: sn.pos }); }
      }
      if ((hasN || hasS) && o.type !== 'text') {
        const sn = snap1([hasN ? y1 : y2], targets.ys, thr());
        if (sn) { if (hasN) y1 += sn.delta; else y2 += sn.delta; guides.push({ axis: 'y', pos: sn.pos }); }
      }
    }
    const MIN = 12;
    let w = Math.max(MIN, x2 - x1), h = Math.max(MIN, y2 - y1);
    const corner = (hasW || hasE) && (hasN || hasS);
    const keepAspect = corner && (o.type === 'shape' ? ev.shiftKey : o.type === 'text' || o.type === 'emoji');
    if (keepAspect) {
      const sc = o.type === 'text' ? w / o.w : Math.max(w / o.w, h / o.h);
      w = Math.max(MIN, o.w * sc); h = Math.max(MIN, o.h * sc);
    }
    const nx = hasW ? o.x + o.w - w : o.x;
    const ny = hasN ? o.y + o.h - h : o.y;
    s.updateElements([o.id], (d) => {
      d.x = Math.round(nx); d.w = Math.round(w);
      if (d.type === 'text') {
        if (corner) {
          // Corner handles on a text box scale the text (Canva behaviour).
          const k = w / o.w;
          d.style.fontSize = Math.max(6, Math.round((o as TextElement).style.fontSize * k * 2) / 2);
          d.doc = scaleParagraphSizes((o as TextElement).doc, k) as any;
          if (hasN) d.y = Math.round(o.y + o.h - o.h * k);
        }
      } else {
        d.y = Math.round(ny); d.h = Math.round(h);
      }
    }, true);
    useStore.setState({ guides });
    previewLink([o.id], ev);
  }, (ev, moved) => {
    useStore.setState({ guides: [], linkPreview: null });
    // In crop edit mode the whole session is one undo step (closed by exitCrop).
    if (moved && !useStore.getState().cropEditId) finishDrag([o.id], ev);
  });
}

/**
 * Line endpoint drag (the other endpoint stays fixed). Modifiers are read live, including key presses mid-drag:
 *   ordinary line → free, with a blue dashed hint when nearly horizontal/vertical (never moves the point); ⇧ snaps the angle to 45° steps.
 *   Divider       → stays horizontal (Y = fixed endpoint's Y); ⌥ Option frees the angle (⇧ still snaps while free).
 */
function startLineEndpointDrag(e: React.PointerEvent, o: LineElement, handle: 'p1' | 'p2', targets: ReturnType<typeof snapTargets>, thr: () => number) {
  const fx = handle === 'p1' ? o.x2 : o.x1, fy = handle === 'p1' ? o.y2 : o.y1;
  const divider = o.role === 'divider';
  let last: { x: number; y: number } | null = null; // latest pointer position (slide coords)
  const apply = (mods: { shiftKey: boolean; altKey: boolean }) => {
    if (!last) return;
    const s = useStore.getState();
    s.beginGesture();
    let { x, y } = last;
    const guides: Guide[] = [];
    if (divider && !mods.altKey) {
      y = fy;
      const sx = snap1([x], targets.xs, thr());
      if (sx) { x += sx.delta; guides.push({ axis: 'x', pos: sx.pos }); }
    } else if (mods.shiftKey) {
      const ang = Math.round(Math.atan2(y - fy, x - fx) / (Math.PI / 4)) * (Math.PI / 4);
      const len = Math.hypot(x - fx, y - fy);
      x = fx + Math.cos(ang) * len; y = fy + Math.sin(ang) * len;
    } else if (!mods.altKey) {
      const sx = snap1([x], targets.xs, thr()), sy = snap1([y], targets.ys, thr());
      if (sx) { x += sx.delta; guides.push({ axis: 'x', pos: sx.pos }); }
      if (sy) { y += sy.delta; guides.push({ axis: 'y', pos: sy.pos }); }
    }
    x = Math.round(x); y = Math.round(y);
    // Blue dashed hint through the fixed endpoint when the line is nearly horizontal/vertical; display only, coordinates stay as computed above.
    if (!divider && !mods.altKey) {
      const hint = lineAxisHint(x, y, fx, fy, thr());
      if (hint) guides.push(hint === 'h' ? { axis: 'y', pos: fy, kind: 'axis' } : { axis: 'x', pos: fx, kind: 'axis' });
    }
    s.updateElements([o.id], (d) => {
      const l = d as LineElement;
      if (handle === 'p1') { l.x1 = x; l.y1 = y; } else { l.x2 = x; l.y2 = y; }
      Object.assign(l, lineBox(l));
    }, true);
    useStore.setState({ guides });
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Shift' || ev.key === 'Alt') apply({ shiftKey: ev.shiftKey, altKey: ev.altKey });
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKey);
  track(e, (ev) => {
    last = toSlide(ev.clientX, ev.clientY);
    apply(ev);
    previewLink([o.id], ev);
  }, (ev, moved) => {
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('keyup', onKey);
    useStore.setState({ guides: [] });
    if (moved) finishDrag([o.id], ev);
  });
}

/**
 * Whole-table resize: the edge and corner handles scale the table like a picture: column widths keep their ratios (from the table at the start of
 * the drag, so no drift) and the text size, paragraph sizes and cell padding scale by the same factor. Corners follow the horizontal drag;
 * height is content-driven and follows by itself. Column widths alone are changed with the column grips instead.
 */
function resizeTableWidth(o: TableElement, handle: Handle, p: { x: number }, ev: PointerEvent,
  targets: ReturnType<typeof snapTargets>, thr: number, guides: Guide[]) {
  const hasW = handle.includes('w'), hasE = handle.includes('e');
  let x1 = o.x, x2 = o.x + o.w;
  if (hasW) x1 = p.x; if (hasE) x2 = p.x;
  if (!ev.altKey) {
    const sn = snap1([hasW ? x1 : x2], targets.xs, thr);
    if (sn) { if (hasW) x1 += sn.delta; else x2 += sn.delta; guides.push({ axis: 'x', pos: sn.pos }); }
  }
  const r = scaleTable(o, x2 - x1);
  const x = Math.round(hasW ? o.x + o.w - r.w : o.x);
  // The top handles keep the bottom edge where it was (the new height is the old one times the same factor).
  const y = handle.includes('n') ? Math.round(o.y + o.h - o.h * r.ratio) : o.y;
  useStore.getState().updateElements([o.id], (d) => {
    const t = d as TableElement;
    t.x = x; t.y = y; t.w = r.w; t.cols = r.cols; t.rows = r.rows;
    t.textStyle = { ...t.textStyle, fontSize: r.fontSize };
    if (r.padScale === 1) delete t.padScale; else t.padScale = r.padScale;
  }, true);
}

/**
 * Drag the boundary after column `i`; one undo step per drag.
 *  - inner boundary: only the two adjacent columns change, the table width stays;
 *  - outer right boundary (the last one): only the last column changes and the table width follows.
 * `setActive` lets the overlay show the boundary being dragged.
 */
function startColumnResize(e: React.PointerEvent, el: TableElement, i: number, setActive?: (on: boolean) => void) {
  e.stopPropagation();
  e.preventDefault();
  const st = useStore.getState();
  if (st.editingId) st.stopEditing();
  const outer = i === el.cols.length - 1;
  setActive?.(true);
  track(e, (_ev, dx) => {
    const s = useStore.getState();
    s.beginGesture();
    if (outer) {
      const r = resizeLastColumn(el.cols, el.x, dx);
      s.updateElements([el.id], (d) => { const t = d as TableElement; t.cols = r.cols; t.w = r.w; }, true);
    } else s.updateElements([el.id], (d) => { (d as TableElement).cols = resizeColumn(el.cols, i, dx); }, true);
  }, (_ev, moved) => { setActive?.(false); if (moved) useStore.getState().endGesture(); });
}

/**
 * Table-only overlay (editor only: the static renderers never draw it): blue column guides, the column-boundary grips
 * (inner boundaries and the outer right edge) and the "+" controls. Guides are pointer-less lines; the grips are the hit targets.
 * The outer-edge grip is split around the blue whole-table handles (middle and the two right corners) so they never overlap.
 */
function TableOverlay({ el, scale, fixed }: { el: TableElement; scale: number; /** Width given by the slide's layout: only inner column boundaries move. */ fixed: boolean }) {
  const [hot, setHot] = useState<number | null>(null);
  const [active, setActive] = useState<number | null>(null);
  // The caption hangs below the table: keep the row "+" under it, never on top of it.
  const [capH, setCapH] = useState(0);
  useLayoutEffect(() => {
    const c = el.caption === undefined ? null : document.querySelector(`[data-el-id="${el.id}"] .img-caption, [data-el-id="${el.id}"] .img-caption-input`) as HTMLElement | null;
    setCapH(c ? c.offsetHeight + CAPTION_GAP : 0);
  }, [el.id, el.caption, el.w, el.h]);
  const grip = 10 / scale, btn = 22 / scale, gap = 8 / scale;
  const handleGap = 5 / scale + 4 / scale; // half the blue handle + a margin: this band belongs to the handle
  const n = el.cols.length;
  const xs: number[] = [];
  el.cols.reduce((acc, w) => { acc += w; xs.push(acc); return acc; }, el.x);
  const mid = el.y + el.h / 2;
  const hit = (i: number, key: string, top: number, height: number) => (
    <div key={key} className={`col-resizer${i === n - 1 ? ' edge-right' : ''}`} data-col={i}
      style={{ left: xs[i] - grip / 2, top, width: grip, height }}
      onPointerEnter={() => setHot(i)} onPointerLeave={() => setHot((h) => (h === i ? null : h))}
      onPointerDown={(e) => startColumnResize(e, el, i, (on) => setActive(on ? i : null))} />
  );
  return (
    <>
      {xs.map((x, i) => {
        const on = active === i ? 'active' : hot === i && active === null ? 'hot' : '';
        const w = (on === 'active' ? 2.5 : on === 'hot' ? 2 : 1.25) / scale;
        return <div key={`g${i}`} className={`col-guide${i === n - 1 ? ' edge' : ''}${on ? ' ' + on : ''}`} data-col={i}
          style={{ left: x - w / 2, top: el.y, height: el.h, borderLeftWidth: w }} />;
      })}
      {el.cols.slice(0, -1).map((_, i) => hit(i, `h${i}`, el.y, el.h))}
      {!fixed && mid - handleGap - (el.y + handleGap) > 2 && hit(n - 1, 'e-top', el.y + handleGap, mid - handleGap - (el.y + handleGap))}
      {!fixed && el.y + el.h - handleGap - (mid + handleGap) > 2 && hit(n - 1, 'e-bottom', mid + handleGap, el.y + el.h - handleGap - (mid + handleGap))}
      <button type="button" className="table-add" title="열 추가" aria-label="Add column"
        style={{ left: el.x + el.w + gap + grip / 2, top: el.y + el.h / 2 - btn / 2, width: btn, height: btn, fontSize: 16 / scale }}
        onMouseDown={(e) => e.preventDefault()} onPointerDown={(e) => e.stopPropagation()} onClick={() => addCol(el.id, { end: true })}>+</button>
      <button type="button" className="table-add" title="행 추가" aria-label="Add row"
        style={{ left: el.x + el.w / 2 - btn / 2, top: el.y + el.h + capH + gap, width: btn, height: btn, fontSize: 16 / scale }}
        onMouseDown={(e) => e.preventDefault()} onPointerDown={(e) => e.stopPropagation()} onClick={() => addRow(el.id, { end: true })}>+</button>
    </>
  );
}

/**
 * Image handles:
 *   drag          → resize keeping the current aspect ratio
 *   ⌥ Option+drag → free resize (stretch)
 *   ⇧ Shift+drag  → crop: the frame edge moves, the image stays put (non-destructive)
 */
function resizeImage(o: ImageElement, handle: Handle, p: { x: number; y: number }, ev: PointerEvent,
  targets: ReturnType<typeof snapTargets>, thr: number, guides: Guide[], crop: boolean) {
  const hasW = handle.includes('w'), hasE = handle.includes('e'), hasN = handle.includes('n'), hasS = handle.includes('s');
  let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
  if (hasW) x1 = p.x; if (hasE) x2 = p.x; if (hasN) y1 = p.y; if (hasS) y2 = p.y;
  if (hasW || hasE) {
    const sn = snap1([hasW ? x1 : x2], targets.xs, thr);
    if (sn) { if (hasW) x1 += sn.delta; else x2 += sn.delta; guides.push({ axis: 'x', pos: sn.pos }); }
  }
  if (hasN || hasS) {
    const sn = snap1([hasN ? y1 : y2], targets.ys, thr);
    if (sn) { if (hasN) y1 += sn.delta; else y2 += sn.delta; guides.push({ axis: 'y', pos: sn.pos }); }
  }
  const upd = (fn: (d: ImageElement) => void) => useStore.getState().updateElements([o.id], (d) => fn(d as ImageElement), true);

  if (crop) {
    const R = sourceRect(o, cropOf(o));
    const f = clampFrameToSource({ x1, y1, x2, y2 }, R, { w: hasW, e: hasE, n: hasN, s: hasS });
    const F = { x: Math.round(f.x), y: Math.round(f.y), w: Math.round(f.w), h: Math.round(f.h) };
    upd((d) => { Object.assign(d, F); d.crop = cropFrom(F, R); });
    return;
  }

  const MIN = 12;
  let w = Math.max(MIN, x2 - x1), h = Math.max(MIN, y2 - y1);
  let x = hasW ? o.x + o.w - w : o.x, y = hasN ? o.y + o.h - h : o.y;
  if (!ev.altKey) {
    const ratio = o.w / o.h;
    const corner = (hasW || hasE) && (hasN || hasS);
    if (corner) {
      const sc = Math.max(w / o.w, h / o.h);
      w = o.w * sc; h = o.h * sc;
      x = hasW ? o.x + o.w - w : o.x; y = hasN ? o.y + o.h - h : o.y;
    } else if (hasW || hasE) {
      h = w / ratio; y = o.y + o.h / 2 - h / 2; // edge: grow around the perpendicular center
    } else {
      w = h * ratio; x = o.x + o.w / 2 - w / 2;
    }
    if (w < MIN || h < MIN) return;
  }
  upd((d) => { d.x = Math.round(x); d.y = Math.round(y); d.w = Math.round(w); d.h = Math.round(h); });
}

// ---------- crop edit mode (double-click an image) ----------

/** Update the crop of the image in crop mode from a new full-image rectangle R (frame stays fixed). */
function setSourceRect(el: ImageElement, R: Box) {
  const r = coverFrame(el, R);
  useStore.getState().updateElements([el.id], (d) => { (d as ImageElement).crop = cropFrom(d, r); }, true);
}

function startPan(e: React.PointerEvent, el: ImageElement) {
  if (e.button !== 0) return;
  e.stopPropagation();
  e.preventDefault();
  const R0 = sourceRect(el, cropOf(el));
  track(e, (_ev, dx, dy) => setSourceRect(el, { ...R0, x: R0.x + dx, y: R0.y + dy }), () => {});
}

/** Dragging a corner of the full image scales it (aspect locked) around the opposite corner. */
function startZoomHandle(e: React.PointerEvent, el: ImageElement, corner: 'nw' | 'ne' | 'se' | 'sw') {
  e.stopPropagation();
  e.preventDefault();
  const R0 = sourceRect(el, cropOf(el));
  const ax = corner.includes('w') ? R0.x + R0.w : R0.x;
  const ay = corner.includes('n') ? R0.y + R0.h : R0.y;
  track(e, (ev) => {
    const p = toSlide(ev.clientX, ev.clientY);
    // Signed distances: dragging past the anchor shrinks to the minimum (coverFrame) instead of flipping.
    const sx = corner.includes('w') ? -1 : 1, sy = corner.includes('n') ? -1 : 1;
    const k = Math.max((sx * (p.x - ax)) / R0.w, (sy * (p.y - ay)) / R0.h, 0.01);
    const w = R0.w * k, h = R0.h * k;
    setSourceRect(el, { x: corner.includes('w') ? ax - w : ax, y: corner.includes('n') ? ay - h : ay, w, h });
  }, () => {});
}

function CropOverlay({ el, scale }: { el: ImageElement; scale: number }) {
  const asset = useStore((s) => s.assets[el.assetId]);
  const ref = useRef<HTMLDivElement>(null);
  const R = sourceRect(el, cropOf(el));

  // Wheel / trackpad pinch zooms the image around the pointer (non-passive to stop browser zoom).
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const cur = currentSlide().elements.find((x) => x.id === el.id) as ImageElement | undefined;
      if (!cur) return;
      const r = sourceRect(cur, cropOf(cur));
      const p = toSlide(ev.clientX, ev.clientY);
      const k = Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.002));
      setSourceRect(cur, { x: p.x - (p.x - r.x) * k, y: p.y - (p.y - r.y) * k, w: r.w * k, h: r.h * k });
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, [el.id]);

  if (!asset) return null;
  const hs = 10 / scale, bw = 1.5 / scale;
  const corners = ['nw', 'ne', 'se', 'sw'] as const;
  const frameHandles: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  const fpos = (h: Handle) => ({
    left: h.includes('w') ? el.x : h.includes('e') ? el.x + el.w : el.x + el.w / 2,
    top: h.includes('n') ? el.y : h.includes('s') ? el.y + el.h : el.y + el.h / 2,
  });
  const done = (e: React.MouseEvent) => { e.stopPropagation(); useStore.getState().exitCrop(); };
  return (
    <div ref={ref} className="crop-layer" onDoubleClick={done}>
      {/* the whole original image, dimmed: what is outside the frame */}
      <div className="crop-ghost" style={{ left: R.x, top: R.y, width: R.w, height: R.h }} onPointerDown={(e) => startPan(e, el)}>
        <img src={asset.dataUrl} draggable={false} alt="" />
      </div>
      {/* the visible part, at full opacity */}
      <div className="crop-window" style={{ left: el.x, top: el.y, width: el.w, height: el.h }} onPointerDown={(e) => startPan(e, el)}>
        <img src={asset.dataUrl} draggable={false} alt="" style={{ left: R.x - el.x, top: R.y - el.y, width: R.w, height: R.h }} />
      </div>
      <div className="sel-frame crop-frame" style={{ left: el.x, top: el.y, width: el.w, height: el.h, borderWidth: bw }} />
      {corners.map((c) => (
        <div key={'z' + c} className={`handle zoom-handle h-${c}`} title="이미지 확대/축소"
          style={{ left: c.includes('w') ? R.x : R.x + R.w, top: c.includes('n') ? R.y : R.y + R.h, width: hs, height: hs, borderWidth: bw }}
          onPointerDown={(e) => startZoomHandle(e, el, c)} />
      ))}
      {frameHandles.map((h) => (
        <div key={'f' + h} className={`handle crop-handle h-${h}`} title="크롭 영역"
          style={{ ...fpos(h), width: hs * 1.6, height: hs * 1.6, borderWidth: bw }}
          onPointerDown={(e) => startResize(e, el, h, { crop: true })} />
      ))}
    </div>
  );
}

// ---------- components ----------

const CanvasElement = memo(function CanvasElement({ el, editing }: { el: SlideElement; editing: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const assets = useStore((s) => s.assets);
  const fg = useStore((s) => themedTextColor(s.deck, s.deck.slides.find((x) => x.id === s.currentSlideId)!, el));
  const selected = useStore((s) => s.selection.length === 1 && s.selection[0] === el.id && s.cropEditId !== el.id);

  // Placed by the slide's layout: the engine measures and sizes it.
  const held = useStore((s) => { const sl = s.deck.slides.find((x) => x.id === s.currentSlideId); return !!sl && isSlotted(sl, el); });
  const shift = useStore((s) => (s.slotDrag?.ids.includes(el.id) ? `translate(${s.slotDrag.dx}px, ${s.slotDrag.dy}px)` : null));
  const editCell = useStore((s) => (s.editingId === el.id ? s.editCell : null));
  const activeCell = useStore((s) => (s.activeCell?.id === el.id && s.selection.length === 1 && s.selection[0] === el.id ? s.activeCell : null));

  // Tables are content-height too: store the measured height (selection frame, snapping, export), never resizing other elements.
  useLayoutEffect(() => {
    if (el.type !== 'table' || held || !ref.current) return;
    const node = ref.current;
    const measure = () => {
      const h = Math.round(node.offsetHeight);
      const cur = currentSlide().elements.find((x) => x.id === el.id);
      if (cur && h > 0 && cur.h !== h) useStore.getState().updateElements([el.id], (d) => { d.h = h; }, true);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, [el.id, el.type, held]);

  // Text boxes are auto-height: measure and store the height (used for selection, snapping, export).
  useLayoutEffect(() => {
    if (el.type !== 'text' || held || !ref.current) return;
    const node = ref.current;
    const measure = () => {
      const h = node.offsetHeight;
      const cur = currentSlide().elements.find((x) => x.id === el.id);
      if (!cur) return;
      // Equations wider than the box widen it (up to the slide edge) instead of overflowing.
      const content = node.querySelector('.tb-content') as HTMLElement | null;
      const need = content ? Math.ceil(content.scrollWidth) : 0;
      const w = need > cur.w + 1 ? Math.min(need, SLIDE_W - cur.x) : cur.w;
      if (Math.abs(cur.h - h) > 0.5 || w !== cur.w) useStore.getState().updateElements([el.id], (d) => { d.h = h; d.w = w; }, true);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    const content = node.querySelector('.tb-content');
    if (content) ro.observe(content);
    const mo = new MutationObserver(measure);
    mo.observe(node, { subtree: true, childList: true, attributes: true });
    return () => { ro.disconnect(); mo.disconnect(); };
  }, [el.id, el.type, editing, held]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if (editing) { e.stopPropagation(); return; } // let ProseMirror handle it
    e.stopPropagation();
    const st = useStore.getState();
    if (st.editingId) st.stopEditing();
    startMove(e, el);
  };
  const onDoubleClick = (e: React.MouseEvent) => {
    cancelPendingLink();
    if (el.type === 'image') { e.stopPropagation(); useStore.getState().enterCrop(el.id); return; }
    if (el.type === 'table' && !editing) {
      e.stopPropagation();
      const c = cellAt(e.clientX, e.clientY);
      useStore.getState().startCellEditing(el.id, c?.row ?? 0, c?.col ?? 0, { x: e.clientX, y: e.clientY });
      return;
    }
    if ((el.type !== 'text' && el.type !== 'shape') || editing) return;
    e.stopPropagation();
    useStore.getState().startEditing(el.id, { x: e.clientX, y: e.clientY });
  };

  return (
    <div ref={ref} className={`${elementClass(el)}${editing ? ' editing' : ''}${shift ? ' slot-dragging' : ''}${el.cropped ? ' cropped-off' : ''}`} style={shift ? { ...elementBoxStyle(el, fg), transform: shift } : elementBoxStyle(el, fg)} data-el-id={el.id}
      onPointerDown={onPointerDown} onDoubleClick={onDoubleClick}>
      {editing && el.type === 'text' ? <TextEditor el={el} />
        : el.type === 'table' ? <TableView el={el} edit={editing ? editCell : null} active={activeCell} />
        : editing && el.type === 'shape' ? <ShapeView el={el} editor={<TextEditor el={el} />} />
        : el.type === 'line' ? <LineSvg el={el} hit />
        : <ElementBody el={el} assets={assets} />}
      {selected && el.caption !== undefined ? <CaptionInput el={el} /> : staticCaption(el)}
    </div>
  );
});

/**
 * Editor-only marks of a slide with a layout: what belongs into its empty areas (click to fill; see onBgPointerDown) and
 * where content no longer fits. Not elements: never stored, exported or shown in thumbnails and the presenter.
 */
function LayoutMarks({ slide }: { slide: Slide }) {
  const deck = useStore((s) => s.deck);
  const assets = useStore((s) => s.assets);
  const opened = useStore(openedBox);
  const { hints } = layoutInfo(deck, slide, assets, opened);
  const t = slideTokens(tokensOf(deck), slide);
  return (
    <>
      {hints.map((h) => {
        const st = t.text[h.role];
        const box = { left: h.box.x, top: h.box.y, width: h.box.w, height: h.box.h };
        if (h.compact) return <div key={h.area} className="area-hint pill" data-area={h.area} data-kind={h.kind} style={box}>+ {h.label}</div>;
        if (h.kind === 'media') return (
          <div key={h.area} className="area-hint media" data-area={h.area} data-kind="media" style={box}>
            <span className="area-add" data-add="image">🖼 이미지</span><span className="area-add" data-add="table">▦ 표</span>
          </div>
        );
        return <div key={h.area} className="area-hint" data-area={h.area} data-kind={h.kind} style={{ ...box, fontSize: st.size, lineHeight: st.lineHeight, fontWeight: st.weight, textAlign: h.align }}>{h.label}</div>;
      })}
    </>
  );
}

/** Click on an empty area: type there, or choose the picture / table for it. */
function fillHint(target: Element, hint: HTMLElement) {
  const area = hint.dataset.area!, st = useStore.getState();
  if (hint.dataset.kind !== 'media') return st.fillArea(area, hint.dataset.kind as 'text' | 'equation' | 'code');
  if (target.closest('[data-add="table"]')) insertTable(area);
  else pickImages(area);
}

const pct = (shares: number[]) => { const sum = shares.reduce((a, b) => a + b, 0); return shares.map((s) => Math.round((s / sum) * 100)).join(' : '); };

/** Boundaries of columns / rows: drag to change the proportions, double-click for equal parts. Drawn below the elements, so an arrow across the gap stays clickable. */
function RatioHandles({ slide, scale }: { slide: Slide; scale: number }) {
  const deck = useStore((s) => s.deck);
  const assets = useStore((s) => s.assets);
  const [active, setActive] = useState<string | null>(null);
  const opened = useStore(openedBox);
  const { splits } = layoutInfo(deck, slide, assets, opened);
  const hit = 18 / scale;
  return (
    <>
      {splits.flatMap((s) => s.edges.map((at, i) => {
        const key = s.name + i, cols = s.kind === 'columns';
        const box = cols ? { left: at - hit / 2, top: s.box.y, width: hit, height: s.box.h } : { left: s.box.x, top: at - hit / 2, width: s.box.w, height: hit };
        return (
          <div key={key} className={`ratio-handle ${s.kind}${active === key ? ' active' : ''}`} data-split={s.name} data-edge={i} style={{ ...box, ['--px' as string]: `${1 / scale}px` }}
            title="끌어서 비율 조절 · 두 번 클릭하면 같은 크기"
            onPointerDown={(e) => startRatioDrag(e, s, i, (on) => setActive(on ? key : null))}
            onDoubleClick={(e) => { e.stopPropagation(); useStore.getState().setRatios(s.name, s.shares.map(() => 1)); }}>
            {active === key && <span className="ratio-label">{pct(s.shares)}</span>}
          </div>
        );
      }))}
    </>
  );
}

const ChainIcon = () => (
  <svg viewBox="0 0 16 16" width="70%" height="70%" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <path d="M6.6 9.4a2.6 2.6 0 0 0 3.7 0l2.3-2.3a2.6 2.6 0 0 0-3.7-3.7l-.9.9M9.4 6.6a2.6 2.6 0 0 0-3.7 0L3.4 8.9a2.6 2.6 0 0 0 3.7 3.7l.9-.9" />
  </svg>
);

/**
 * Links between marks and what they follow (editor only): a chain on every linked mark, stronger with an outline around the partner when
 * one of the two is selected. The chain of a selected mark removes the link. Also the preview while dragging and the choice of a target.
 */
function LinkMarks({ slide, scale }: { slide: Slide; scale: number }) {
  const selection = useStore((s) => s.selection);
  const preview = useStore((s) => s.linkPreview);
  const pick = useStore((s) => s.linkPick);
  const busy = useStore((s) => !!s.slotDrag || !!s.cropEditId);
  if (busy) return null;
  const size = 18 / scale, bw = 1.5 / scale;
  const outline = (id: string, cls: string, label?: string) => {
    const e = slide.elements.find((x) => x.id === id);
    return e && <div key={cls + id} className={`link-outline ${cls}`} data-link-target={id} style={{ left: e.x - 3 / scale, top: e.y - 3 / scale, width: e.w + 6 / scale, height: e.h + 6 / scale, borderWidth: bw, fontSize: 12 / scale }}>{label && <span>{label}</span>}</div>;
  };
  const linked = slide.elements.filter((e) => e.anchor && !e.cropped);
  const partners = new Set(linked.flatMap((e) => (selection.includes(e.id) ? [e.anchor!.to] : selection.includes(e.anchor!.to) ? [e.id] : [])).filter((id) => !selection.includes(id)));
  return (
    <>
      {[...partners].map((id) => outline(id, 'partner'))}
      {preview && outline(preview, 'preview', '놓으면 연결 · ⌘ 연결 안 함')}
      {linked.map((e) => {
        const own = selection.includes(e.id), on = own || selection.includes(e.anchor!.to);
        return (
          <button key={e.id} type="button" tabIndex={-1} className={`link-badge${on ? ' on' : ''}${own ? ' own' : ''}`} data-link={e.id} title="연결됨 · 클릭하면 연결 해제" aria-label="연결 해제"
            style={{ left: Math.min(e.x + e.w + 6 / scale, SLIDE_W - size), top: Math.max(0, e.y - size - 6 / scale), width: size, height: size }}
            onPointerDown={(ev) => ev.stopPropagation()} onClick={() => useStore.getState().unlink([e.id])}><ChainIcon /></button>
        );
      })}
      {pick && (
        <div className="link-pick" onPointerDown={(ev) => { ev.stopPropagation(); useStore.setState({ linkPick: null }); }}>
          {targetsFor(slide, pick).map((t) => (
            <div key={t.id} className="link-choice" data-link-choice={t.id} style={{ left: t.x, top: t.y, width: t.w, height: t.h, borderWidth: 2 / scale }}
              onPointerDown={(ev) => { ev.stopPropagation(); useStore.getState().link(pick, t.id); }} />
          ))}
        </div>
      )}
    </>
  );
}

/** Where dragged content will land. */
function DropMark({ scale, fileArea }: { scale: number; fileArea: AreaBox | null }) {
  const mark = useStore((s) => s.slotDrag?.target?.mark) ?? (fileArea && { kind: 'area' as const, box: fileArea.box });
  if (!mark) return null;
  const { box: b, kind } = mark, t = 3 / scale;
  return kind === 'line'
    ? <div className="drop-mark line" data-drop="line" style={{ left: b.x, top: b.y - t / 2, width: b.w, height: t }} />
    : <div className={`drop-mark ${kind}`} data-drop={kind} style={{ left: b.x, top: b.y, width: b.w, height: b.h, borderWidth: 2 / scale }}>
        {kind === 'swap' && <span style={{ fontSize: 12 / scale, padding: `${3 / scale}px ${8 / scale}px`, borderRadius: 4 / scale }}>자리 바꾸기</span>}
      </div>;
}

function OverflowMarks({ slide, scale }: { slide: Slide; scale: number }) {
  const deck = useStore((s) => s.deck);
  const assets = useStore((s) => s.assets);
  const opened = useStore(openedBox);
  const { issues, shapes } = layoutInfo(deck, slide, assets, opened);
  return (
    <>
      {slide.elements.filter((e) => shapes.includes(e.id)).map((e) => (
        <div key={e.id} className="overflow-mark" data-overflow-shape={e.id} style={{ left: e.x, top: e.y, width: e.w, height: e.h, borderWidth: 2 / scale }}>
          <span style={{ fontSize: 12 / scale, padding: `${2 / scale}px ${6 / scale}px` }}>글이 도형보다 깁니다</span>
        </div>
      ))}
      {issues.map((i) => {
        const b = unionBox(slide.elements.filter((e) => e.slot?.area === i.area && isSlotted(slide, e)).map(boxOf));
        if (!b) return null;
        return (
          <div key={i.area + i.kind} className="overflow-mark" data-overflow={i.area} style={{ left: b.x, top: b.y, width: b.w, height: b.h, borderWidth: 2 / scale }}>
            <span style={{ fontSize: 12 / scale, padding: `${2 / scale}px ${6 / scale}px` }}>{i.kind === 'too-wide' ? '폭을 넘는 내용이 있습니다' : '내용이 넘칩니다'}</span>
          </div>
        );
      })}
    </>
  );
}

/** What to do about content that does not fit; the text itself is never made smaller without being asked. */
function OverflowBar({ slide }: { slide: Slide }) {
  const deck = useStore((s) => s.deck);
  const assets = useStore((s) => s.assets);
  const busy = useStore((s) => !!s.slotDrag || !!s.cropEditId || !!s.linkPick);
  const opened = useStore(openedBox);
  const { issues, relief } = layoutInfo(deck, slide, assets, opened);
  if (busy || !issues.length || (!relief.compact && !relief.split)) return null;
  const st = useStore.getState();
  return (
    <div className="overflow-bar" onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.preventDefault()}>
      <span>{issues.some((i) => i.kind === 'too-tall') ? '내용이 슬라이드보다 깁니다' : '내용이 영역보다 넓습니다'}</span>
      {relief.compact && <button type="button" data-relief="compact" className={relief.compact === 'solves' ? 'best' : ''} title={`본문 글자와 간격을 한 단계 줄입니다${relief.compact === 'helps' ? ' (이 슬라이드는 그래도 조금 넘칩니다)' : ''}`}
        onClick={() => st.setCompact(true)}>촘촘하게</button>}
      {relief.split && <button type="button" data-relief="split" className={relief.compact !== 'solves' ? 'best' : ''} title="들어가지 않는 내용을 같은 제목의 새 슬라이드로 옮깁니다" onClick={() => st.splitSlide()}>다음 슬라이드로 나누기</button>}
    </div>
  );
}

/** Editor-only caption field (plain text) under the selected element. One undo step per editing session. */
function CaptionInput({ el }: { el: SlideElement }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const active = useRef(false);
  const last = useRef(el.caption ?? '');
  last.current = el.caption ?? '';
  const value = el.caption ?? '';
  useLayoutEffect(() => { const t = ref.current; if (t) { t.style.height = '0'; t.style.height = `${t.scrollHeight}px`; } }, [value, el.w]);
  // Ends the editing session (also when the field unmounts while focused, e.g. the image is deselected).
  const finish = useCallback(() => {
    if (!active.current) return;
    active.current = false;
    const st = useStore.getState();
    // Emptied caption → back to the no-caption state (same gesture, so it is part of the editing step).
    if (!last.current.trim()) st.updateElements([el.id], (d) => { delete d.caption; delete d.captionSize; }, true);
    st.endGesture();
  }, [el.id]);
  useEffect(() => { if (!el.caption) ref.current?.focus(); return finish; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <textarea ref={ref} className="img-caption-input" style={captionStyle(el)} value={value} rows={1} placeholder="Add a caption..." spellCheck={false}
      onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
      onFocus={() => { const st = useStore.getState(); if (st.editingId === el.id) st.stopEditing(); }} // a table's cell edit ends here, so the two undo steps never merge
      onChange={(e) => { if (!active.current) { active.current = true; useStore.getState().beginGesture(); } useStore.getState().updateElements([el.id], (d) => { d.caption = e.target.value; }, true); }}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') ref.current?.blur(); }}
      onBlur={finish} />
  );
}

function SelectionOverlay({ scale }: { scale: number }) {
  const selection = useStore((s) => s.selection);
  const editingId = useStore((s) => s.editingId);
  const cropEditId = useStore((s) => s.cropEditId);
  const slide = useStore((s) => s.deck.slides.find((x) => x.id === s.currentSlideId));
  const dragging = useStore((s) => !!s.slotDrag);
  if (!slide || dragging) return null;
  const els = slide.elements.filter((e) => selection.includes(e.id));
  if (!els.length) return null;
  const hs = 10 / scale;
  const bw = 1.5 / scale;

  if (els.length > 1) {
    const u = unionBox(els.map(boxOf))!;
    return (
      <>
        {els.map((e) => <div key={e.id} className="sel-frame thin" style={{ left: e.x, top: e.y, width: e.w, height: e.h, borderWidth: bw / 1.5 }} />)}
        <div className="sel-frame group" style={{ left: u.x, top: u.y, width: u.w, height: u.h, borderWidth: bw }} />
      </>
    );
  }
  const el = els[0];
  if (el.type === 'image' && cropEditId === el.id) return <CropOverlay el={el} scale={scale} />;
  if (el.type === 'line') {
    return (
      <>
        {(['p1', 'p2'] as const).map((h) => (
          <div key={h} className="handle round" style={{ left: h === 'p1' ? el.x1 : el.x2, top: h === 'p1' ? el.y1 : el.y2, width: hs, height: hs, borderWidth: bw }}
            onPointerDown={(e) => startResize(e, el, h)} />
        ))}
      </>
    );
  }
  const handles: Handle[] =
    el.type === 'text' ? ['nw', 'ne', 'se', 'sw', 'e', 'w'] :
    el.type === 'table' ? ['nw', 'ne', 'se', 'sw', 'e', 'w'] : // scales the whole table (text included); height is content-driven
    el.type === 'emoji' ? ['nw', 'ne', 'se', 'sw'] : // always square: uniform scaling from the corners only

    ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  const pos = (h: Handle) => ({
    left: h.includes('w') ? el.x : h.includes('e') ? el.x + el.w : el.x + el.w / 2,
    top: h.includes('n') ? el.y : h.includes('s') ? el.y + el.h : el.y + el.h / 2,
  });
  const held = isSlotted(slide, el); // sized and placed by the layout: no resize handles
  const editing = editingId === el.id;
  const edge = 8 / scale;
  return (
    <>
      <div className={`sel-frame${editing ? ' editing' : ''}`} style={{ left: el.x, top: el.y, width: el.w, height: el.h, borderWidth: bw }}>
        {editing && !held && (['top', 'bottom', 'left', 'right'] as const).map((side) => (
          // While editing, the box can still be dragged by its border.
          <div key={side} className={`edge-grab ${side}`} style={{ [side]: -edge / 2, ...(side === 'top' || side === 'bottom' ? { height: edge } : { width: edge }) }}
            onPointerDown={(e) => { e.stopPropagation(); useStore.getState().stopEditing(); startMove(e, el); }} />
        ))}
      </div>
      {!held && handles.map((h) => (
        <div key={h} className={`handle h-${h}`} style={{ ...pos(h), width: hs, height: hs, borderWidth: bw }}
          onPointerDown={(e) => startResize(e, el, h)} />
      ))}
      {el.type === 'table' && <TableOverlay el={el} scale={scale} fixed={held} />}
      {el.type === 'shape' && el.shape === 'blockArrow' && !editing && (['shaft', 'head'] as const).map((k) => {
        const at = blockArrowHandles(el)[k];
        return <div key={k} className={`handle adjust adjust-${k}`} style={{ left: el.x + at.x, top: el.y + at.y, width: hs * 0.85, height: hs * 0.85, borderWidth: bw }}
          onPointerDown={(e) => startAdjust(e, el, k)} />;
      })}
    </>
  );
}

/**
 * Alignment references of the current slide's elements — the same snap targets the drag guides use
 * (edges and centers), minus the slide border itself, de-duplicated to the pixel.
 */
export function previewGuides(): Guide[] {
  const t = snapTargets(currentSlide().elements.filter((e) => !e.cropped).map(boxOf));
  const uniq = (vs: number[], max: number) => [...new Set(vs.map(Math.round))].filter((v) => v > 0 && v < max);
  return [
    ...uniq(t.xs, SLIDE_W).map((pos) => ({ axis: 'x' as const, pos })),
    ...uniq(t.ys, SLIDE_H).map((pos) => ({ axis: 'y' as const, pos })),
  ];
}

/**
 * Holding Shift on the idle canvas previews the alignment guides (editor-only overlay, nothing is stored).
 * Not while editing text / cropping / typing in a field, not with other keys or modifiers, and it hides
 * on pointer-down (Shift-drag / Shift-click keep their usual meaning) and when the window loses focus.
 */
function useShiftPreview() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const idle = () => {
      const st = useStore.getState();
      const a = document.activeElement as HTMLElement | null;
      const typing = !!a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
      return st.focusArea === 'canvas' && !st.editingId && !st.cropEditId && !st.presenting && !typing;
    };
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Shift' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) setOn(idle());
      else if (e.key !== 'Shift') setOn(false);
    };
    const off = () => setOn(false);
    const up = (e: KeyboardEvent) => { if (e.key === 'Shift') off(); };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', off);
    window.addEventListener('pointerdown', off, true);
    return () => {
      window.removeEventListener('keydown', down); window.removeEventListener('keyup', up);
      window.removeEventListener('blur', off); window.removeEventListener('pointerdown', off, true);
    };
  }, []);
  return on;
}

function Guides({ scale, preview }: { scale: number; preview: boolean }) {
  const dragGuides = useStore((s) => s.guides);
  const elements = useStore((s) => s.deck.slides.find((x) => x.id === s.currentSlideId)?.elements);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const guides = dragGuides.length ? dragGuides : preview ? previewGuides() : [];
  void elements; // re-render when the slide's elements change while previewing
  return (
    <>
      {guides.map((g, i) =>
        g.axis === 'x'
          ? <div key={i} className={g.kind ? 'guide axis v' : 'guide'} style={{ left: g.pos, top: 0, width: 1 / scale, height: SLIDE_H }} />
          : <div key={i} className={g.kind ? 'guide axis h' : 'guide'} style={{ top: g.pos, left: 0, height: 1 / scale, width: SLIDE_W }} />,
      )}
    </>
  );
}

/**
 * Footer on the editing canvas: fixed slide number (not editable, clicks pass through) and the
 * anchored reference area — linked academic citations (click = open paper, hover = remove/retry)
 * followed by free text you can click and type. Pasting/typing an arXiv URL turns it into a citation.
 */
function CanvasFooter({ slideId }: { slideId: string }) {
  const index = useStore((s) => s.deck.slides.findIndex((x) => x.id === slideId));
  const total = useStore((s) => s.deck.slides.length);
  const slide = useStore((s) => s.deck.slides.find((x) => x.id === slideId));
  const registry = useStore((s) => s.deck.citations);
  const reference = slide?.reference ?? '';
  const cites = slide ? footerParts(slide, registry) : [];
  const num = slideNumberText(index, total, useStore((s) => s.deck.design?.pageNumber));
  const fs = useFooterStyles(slide ?? ({ elements: [] } as unknown as Slide));
  const ref = useRef<HTMLSpanElement>(null);
  // Uncontrolled while focused (keeps the caret); synced from the store otherwise (undo, slide switch).
  useLayoutEffect(() => {
    const node = ref.current;
    if (node && document.activeElement !== node && node.textContent !== reference) node.textContent = reference;
  }, [reference, slideId]);
  const save = (extract: boolean) => {
    const node = ref.current;
    if (!node) return;
    let v = (node.textContent ?? '').replace(/\s*\n\s*/g, ' ');
    if (extract) {
      const rest = extractCitations(slideId, v);
      if (rest !== v) { v = rest; node.textContent = rest; }
    }
    useStore.getState().live((d) => { const sl = d.slides.find((x) => x.id === slideId); if (sl) sl.reference = v; });
  };
  const stop = (e: React.PointerEvent) => { e.stopPropagation(); const st = useStore.getState(); if (st.editingId) st.stopEditing(); if (st.selection.length) st.select([]); };
  return (
    <>
      {num && <div className="footer-num" style={fs.num}>{num}</div>}
      <div className="footer-ref editable-wrap" style={fs.ref} onPointerDown={stop}>
        {cites.map((c, i) => (
          <Fragment key={c.id}>
            {i > 0 && '; '}
            <span className="cite-chip">
              <CitationLabel c={c} />
              {c.status === 'loading' && <span className="cite-state"> 불러오는 중…</span>}
              {c.status === 'error' && <button className="cite-btn" title={`메타데이터를 가져오지 못했습니다 (${c.error}). 다시 시도`} onClick={() => resolveCitation(c.id)}>↻</button>}
              <button className="cite-btn remove" title="이 슬라이드에서 인용 삭제" onClick={() => useStore.getState().removeCitation(slideId, c.id)}>×</button>
            </span>
          </Fragment>
        ))}
        {cites.length > 0 && reference ? '; ' : ''}
        <span ref={ref} className="footer-ref-text" contentEditable="plaintext-only" suppressContentEditableWarning
          spellCheck={false} data-placeholder={cites.length ? '' : '참고문헌 (클릭해서 입력 · arXiv 링크 붙여넣기)'} title="참고문헌 / 출처"
          onFocus={() => useStore.getState().beginGesture()}
          onBlur={() => { save(true); useStore.getState().endGesture(); }}
          onInput={() => save(false)}
          onPaste={(e) => {
            const text = e.clipboardData.getData('text/plain');
            if (!findCitations(text).length) return; // ordinary text: default paste
            e.preventDefault();
            const rest = extractCitations(slideId, text);
            if (rest) document.execCommand('insertText', false, rest);
            save(false);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' && e.key !== 'Escape') return;
            e.preventDefault();
            // Finish here rather than relying on the blur event (not fired when the window lacks focus).
            save(true);
            useStore.getState().endGesture();
            (e.target as HTMLElement).blur();
          }} />
      </div>
    </>
  );
}

export function Canvas() {
  const vpRef = useRef<HTMLDivElement>(null);
  const slideRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  const [marquee, setMarquee] = useState<Box | null>(null);
  const [quickBox, setQuickBox] = useState<Box | null>(null);
  const [dropping, setDropping] = useState(false);
  const [fileArea, setFileArea] = useState<AreaBox | null>(null);
  const slide = useStore((s) => s.deck.slides.find((x) => x.id === s.currentSlideId)!);
  const editingId = useStore((s) => s.editingId);
  const cropEditId = useStore((s) => s.cropEditId);
  const shiftPreview = useShiftPreview();
  const themeColor = useStore((s) => s.deck.themeColor);
  const fontFamily = useStore((s) => s.deck.fontFamily);
  const design = useStore((s) => s.deck.design);

  useLayoutEffect(() => {
    const vp = vpRef.current!;
    const fit = () => {
      const pad = 40;
      const s = Math.min((vp.clientWidth - pad * 2) / SLIDE_W, (vp.clientHeight - pad * 2) / SLIDE_H);
      setScale(Math.max(0.1, s));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(vp);
    return () => ro.disconnect();
  }, []);
  view.scale = scale;
  useEffect(() => { view.slideEl = slideRef.current; });

  const onBgPointerDown = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const st = useStore.getState();
    const wasEditing = !!st.editingId;
    const hadSelection = st.selection.length > 0;
    if (wasEditing) st.stopEditing();
    const base = e.shiftKey ? useStore.getState().selection : [];
    st.select(base);
    const start = toSlide(e.clientX, e.clientY);
    track(e, (ev) => {
      const p = toSlide(ev.clientX, ev.clientY);
      const box = { x: Math.min(p.x, start.x), y: Math.min(p.y, start.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
      setMarquee(box);
      const hit = currentSlide().elements.filter((el) => !el.cropped && intersects(box, boxOf(el))).map((el) => el.id);
      useStore.getState().select([...new Set([...base, ...hit])]);
    }, (_ev, moved) => {
      setMarquee(null);
      const hint = moved ? null : (e.target as Element).closest<HTMLElement>('.area-hint');
      if (hint) { fillHint(e.target as Element, hint); return; }
      const inside = start.x >= 0 && start.y >= 0 && start.x <= SLIDE_W && start.y <= SLIDE_H;
      // Click on empty slide area (with nothing selected) creates a text box right there.
      // (Shift is allowed: it only previews alignment guides, and with nothing selected it adds nothing to a marquee.)
      if (!moved && !wasEditing && !hadSelection && inside) insertTextAt(start.x, start.y);
    });
  }, []);

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDropping(false);
    setFileArea(null);
    const files = Array.from(e.dataTransfer.files);
    if (files.length) insertImageFiles(files, toSlide(e.clientX, e.clientY), areaUnder(e)?.area);
  };
  /** Pictures dropped on an empty area fill it; anywhere else (or with ⌘) they stay where they are dropped. */
  const areaUnder = (e: React.DragEvent): AreaBox | null => {
    const st = useStore.getState(), p = toSlide(e.clientX, e.clientY);
    if (e.metaKey) return null;
    return layoutInfo(st.deck, currentSlide(), st.assets).areas.find(({ area, box: b, empty }) => empty && accepts(area, { type: 'image' })
      && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) ?? null;
  };

  return (
    <div ref={vpRef} className={`canvas-viewport${dropping && !fileArea ? ' dropping' : ''}`} onPointerDown={onBgPointerDown}
      onPointerDownCapture={(e) => { if (quickDrawStarts(e)) startQuickDraw(e, setQuickBox); }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true); setFileArea(areaUnder(e)); } }}
      onDragLeave={() => { setDropping(false); setFileArea(null); }} onDrop={onDrop}>
      <div className="slide-frame" style={{ width: SLIDE_W * scale, height: SLIDE_H * scale }}>
        <div ref={slideRef} className="slide editable" style={{ width: SLIDE_W, height: SLIDE_H, transform: `scale(${scale})`, background: slide.background, ['--todo-accent' as string]: todoAccent({ themeColor, design }), ...slideFontVars(fontFamily) }}>
          <div className="slide-content" onClickCapture={(e) => { if ((e.target as Element).closest('.el a[href]')) e.preventDefault(); }}>
            <ThemeDecor slide={slide} />
            <LayoutMarks slide={slide} />
            <RatioHandles slide={slide} scale={scale} />
            {slide.elements.map((el) => (!el.cropped || el.anchor?.to === cropEditId) && <CanvasElement key={el.id} el={el} editing={editingId === el.id} />)}
            <CanvasFooter slideId={slide.id} />
          </div>
          <div className="overlay">
            <OverflowMarks slide={slide} scale={scale} />
            <DropMark scale={scale} fileArea={fileArea} />
            <SelectionOverlay scale={scale} />
            <LinkMarks slide={slide} scale={scale} />
            <Guides scale={scale} preview={shiftPreview} />
            {quickBox && <div className="quick-draw-preview" style={{ left: quickBox.x, top: quickBox.y, width: quickBox.w, height: quickBox.h, boxShadow: `inset 0 0 0 ${QUICK_DRAW_WIDTH}px ${QUICK_DRAW_COLOR}` }} />}
            {marquee && <div className="marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h, borderWidth: 1 / scale }} />}
          </div>
        </div>
      </div>
      <OverflowBar slide={slide} />
    </div>
  );
}
