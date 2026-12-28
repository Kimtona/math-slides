import { create } from 'zustand';
import { produce, type Draft } from 'immer';
import type { Asset, Deck, DeckTheme, ID, LayoutId, Slide, SlideElement, TableElement, TextElement } from '../model/types';
import { emptyDoc, isTemplatePlaceholder, newText, setDeckSizes, uid } from '../model/defaults';
import { newLayoutSlide, newLayoutThanksSlide, newLayoutTitleSlide, newLayoutTocSlide, newPresentation } from '../model/layout/slides';
import { applyPreset, freeElement, slotFor } from '../model/layout/remap';
import { isSlotted } from '../model/layout/presets';
import { adoptDesign, hasDesign, headingFor, headingStyle, setHeadingProvider, sizesOfDeck, withTheme } from '../model/deckDesign';
import { configuredSizes, tokensOf } from '../model/design';
import { autoTarget, touches, withNewIds, leftBehind } from '../model/anchor';
import { placeAt, swapPlaces, type DropTarget } from '../model/layout/drop';
import { anchorTo, forgetLayoutInfo, layoutDeck, splitOverflow } from './layout';
import { plainText } from '../editor/docUtils';
import type { Guide } from '../model/geometry';
import { isDocEmpty, trimTrailingEmpty } from '../editor/docUtils';
import { isManagedText, plainSlideCopy, reconcileStructure, referencesHaveContent } from '../model/structure';
import { flash } from './persistence';
import type { Citation } from '../model/types';

type Mutator = (d: Draft<Deck>) => void;

export interface MathEditState {
  pos: number; // ProseMirror position of the math node inside the editing text box
}

/** Picked equation symbols: `leaves` is the inclusive range anchor..focus (render-order indexes); Shift+←/→ moves the focus end. */
export interface MathLeafSel { pos: number; leaves: number[]; anchor?: number; focus?: number }

export interface AppState {
  deck: Deck;
  past: Deck[];
  future: Deck[];
  gestureBase: Deck | null;
  assets: Record<ID, Asset>;

  currentSlideId: ID;
  selection: ID[];
  editingId: ID | null;
  editingIsNew: boolean;
  editCaret: { x: number; y: number } | 'end' | 'start' | 'all' | 'math' | null;
  mathEdit: MathEditState | null;
  /** PoC: symbols (leaf indexes, see math/mathjax.ts) picked by dragging over a rendered equation; the Text Color palette then colors just those. */
  mathLeafSel: MathLeafSel | null;
  /** While a table is being edited (editingId): the cell with the text caret. */
  editCell: { row: number; col: number } | null;
  /** The table cell last edited, kept after leaving edit mode so cell-level actions (fill) keep targeting it. Esc clears it; selecting anything else forgets it. */
  activeCell: { id: ID; row: number; col: number } | null;
  /** Multi-cell selection of a table (Shift+click / drag across cells): the block Merge acts on. Cleared by any other selection or cell move. */
  cellRange: { id: ID; r1: number; c1: number; r2: number; c2: number } | null;
  /** Image being re-framed in crop edit mode (double-click an image). */
  cropEditId: ID | null;
  focusArea: 'canvas' | 'navigator';
  guides: Guide[];
  /** Content being dragged to another place of the layout: drawn shifted, nothing is stored until it is dropped. */
  slotDrag: { ids: ID[]; dx: number; dy: number; target: DropTarget | null } | null;
  exportMode: null | 'print' | 'measure';
  presenting: boolean;
  /** Target an element would be linked to if it were dropped now. */
  linkPreview: ID | null;
  /** Marks waiting for the user to click what they belong to. */
  linkPick: ID[] | null;
  /** Layout chooser: for the current slide, or for a new one. */
  layoutPicker: null | 'change' | 'new';
  fileHandle: any | null;
  saveState: 'saved' | 'saving' | 'dirty';

  // history
  commit: (fn: Mutator) => void;
  live: (fn: Mutator) => void;
  beginGesture: () => void;
  endGesture: () => void;
  undo: () => void;
  redo: () => void;
  loadDeck: (deck: Deck, assets: Record<ID, Asset>) => void;

  // selection / editing
  select: (ids: ID[]) => void;
  startEditing: (id: ID, caret?: AppState['editCaret'], isNew?: boolean) => void;
  stopEditing: () => void;
  /** Edit one cell of a table (starts editing the table, or moves between its cells; each cell edit is its own undo step). */
  startCellEditing: (id: ID, row: number, col: number, caret?: AppState['editCaret']) => void;
  /** Select a block of cells (corners in any order) in a table, or null to clear it. */
  setCellRange: (range: AppState['cellRange']) => void;
  /** Structural table change (rows/columns) as its own undo step; while editing, stays in edit mode at `next`. */
  editTable: (id: ID, fn: (t: Draft<TableElement>) => void, next?: { row: number; col: number } | null) => void;
  setMathEdit: (m: MathEditState | null) => void;
  setMathLeafSel: (m: MathLeafSel | null) => void;
  enterCrop: (id: ID) => void;
  exitCrop: () => void;

  // elements
  addElements: (els: SlideElement[], opts?: { edit?: boolean; caret?: AppState['editCaret'] }) => void;
  /** Add a divider line from inside the text editor as its own undo step (see below). */
  insertDividerFromEditor: (line: SlideElement, removeBoxId?: ID) => void;
  deleteSelection: () => void;
  updateElements: (ids: ID[], fn: (el: Draft<SlideElement>) => void, live?: boolean) => void;
  reorderSelection: (dir: 'forward' | 'backward' | 'front' | 'back') => void;

  // layout
  /** Puts the slide's content into a layout ('blank' = every element free). One undo step. */
  setLayout: (preset: LayoutId, slideId?: ID) => void;
  /** Starts typing in an empty area of the current slide. */
  fillArea: (area: string, kind?: 'text' | 'equation' | 'code') => void;
  /** One step smaller body text and spacing on a slide (the user's choice, never automatic). */
  setCompact: (on: boolean, slideId?: ID) => void;
  /** Moves what does not fit on a slide to new slides after it. One undo step. */
  splitSlide: (slideId?: ID) => void;
  /** Takes the selected elements out of the layout / puts them (back) into it. */
  setFree: (ids: ID[], free: boolean) => void;
  /** Moves elements to a place in an area of the layout (one undo step). */
  dropInto: (ids: ID[], target: Pick<DropTarget, 'area' | 'index' | 'swap'>) => void;
  /** Proportions of a split of the current slide's layout; null = those of the layout. */
  setRatios: (name: string, shares: number[] | null, live?: boolean) => void;
  /** Links free elements to a picture, table or text: from now on they follow it. One undo step. */
  link: (ids: ID[], target: ID) => void;
  /** Removes links; the elements stay where they are and are not linked automatically again. */
  unlink: (ids: ID[]) => void;
  /** End of a drag that put elements somewhere: links those lying on a picture or table, drops automatic links left behind. Part of the drag's undo step. */
  autoLink: (ids: ID[]) => void;
  /** Applies a whole design (settings, font, theme color) to the presentation. One undo step. */
  applyTheme: (theme: DeckTheme) => void;
  /** An older presentation takes over the standard design. One undo step. */
  adoptDesign: () => void;
  /** Drops the style the user set by hand, so the design decides again. */
  resetStyle: (ids: ID[]) => void;
  /** After fonts finished loading: measure and place again, without an undo step. */
  relayout: () => void;

  // slides
  goToSlide: (id: ID) => void;
  addSlide: (afterId?: ID, slide?: Slide) => void;
  duplicateSlide: (id: ID) => void;
  deleteSlide: (id: ID) => void;
  moveSlide: (from: number, to: number) => void;
  addTitleSlide: (afterId?: ID) => void;
  addTocSlide: () => void;
  addThanksSlide: () => void;

  // citations (footer of a slide)
  addCitations: (slideId: ID, cites: Citation[]) => void;
  removeCitation: (slideId: ID, citationId: ID) => void;
  /** Store fetched metadata everywhere (incl. undo history) without creating an undo step. */
  applyCitation: (c: Citation) => void;

  addAsset: (a: Asset) => void;
}

const HISTORY_LIMIT = 200;
let toldLink = false;

export function findSlide(deck: Deck, id: ID) {
  return deck.slides.find((s) => s.id === id);
}

function findElement(deck: Deck, id: ID) {
  for (const s of deck.slides) for (const e of s.elements) if (e.id === id) return e;
  return undefined;
}

/**
 * First-slide title → project title. Runs after every change; only reacts when the
 * designated title element's text actually changed (so renaming the project in the
 * toolbar sticks until the slide title is edited again).
 */
function syncTitle(prev: Deck, next: Deck): Deck {
  const id = next.titleElementId;
  if (!id || prev === next) return next;
  const a = findElement(prev, id), b = findElement(next, id);
  if (!b || b.type !== 'text' || (a?.type === 'text' && a.doc === b.doc)) return next;
  const text = plainText(b.doc).replace(/\s+/g, ' ').trim();
  if (!text || text === next.title) return next;
  return produce(next, (d) => { d.title = text; });
}

/** The box opened just now to be filled (see layoutInfo); null when an existing one is edited. */
export const openedBox = (s: Pick<AppState, 'editingId' | 'editingIsNew'>): ID | null => (s.editingIsNew ? s.editingId : null);

export const useStore = create<AppState>()((set, get) => {
  let closing: ID | null = null; // while stopEditing removes a box that was emptied
  let opening: ID | null = null; // while addElements puts in a box that opens right away
  const deck0 = newPresentation();

  /** Current slide id that exists in `deck`: unchanged if it survived, else the slide now at its old position (clamped). */
  const validCurrent = (deck: Deck, cur: ID): ID => {
    if (deck.slides.some((x) => x.id === cur)) return cur;
    const oldIdx = get().deck.slides.findIndex((x) => x.id === cur);
    return deck.slides[Math.max(0, Math.min(oldIdx, deck.slides.length - 1))].id;
  };

  /** Keeps current slide / selection valid after the deck changes underneath (undo, delete...). */
  const fixup = (deck: Deck, s: Partial<AppState> = {}): Partial<AppState> => {
    const st = { ...get(), ...s };
    const cur = validCurrent(deck, st.currentSlideId);
    const slide = findSlide(deck, cur)!;
    const ids = new Set(slide.elements.map((e) => e.id));
    return { ...s, deck, currentSlideId: cur, selection: st.selection.filter((i) => ids.has(i)) };
  };

  /** After commit/live: only if reconciliation or the mutation removed the current slide, move to the fallback. */
  const keepCurrentValid = (deck: Deck): Partial<AppState> => {
    const cur = get().currentSlideId;
    const valid = validCurrent(deck, cur);
    return valid === cur ? {} : { currentSlideId: valid, selection: [] };
  };

  /** What every edit goes through: project title, generated slides, then the layout of the slides that changed. */
  const settle = (deck: Deck, fn: Mutator): Deck =>
    layoutDeck(deck, reconcileStructure(deck, syncTitle(deck, produce(deck, fn))), get().assets, { frozen: get().cropEditId, opened: opening ?? openedBox(get()), typing: closing ?? get().editingId });

  /** Marks whose picture, table or row an edit removed stay where they are: say so, and offer to remove them too (in the same undo step). */
  const tellLeftBehind = (before: Deck, after: Deck) => {
    const old = new Map(before.slides.map((s) => [s.id, s]));
    const ids = after.slides.flatMap((s) => (old.get(s.id) ? leftBehind(old.get(s.id)!, s).map((e) => e.id) : []));
    if (!ids.length) return;
    flash(`연결된 대상이 삭제되어 표시 ${ids.length}개가 따로 남았습니다`, 7000, { label: '표시도 삭제', run: () => {
      const st = get(), gone = new Set(ids);
      if (st.editingId && gone.has(st.editingId)) st.stopEditing();
      (get().deck === after ? st.live : st.commit)((d) => { for (const s of d.slides) if (s.elements.some((e) => gone.has(e.id))) s.elements = s.elements.filter((e) => !gone.has(e.id)); });
      set({ selection: get().selection.filter((i) => !gone.has(i)) });
    } });
  };
  /** After a crop: marks on the part that was cropped away disappear with it. */
  const tellCropped = (before: Deck, after: Deck) => {
    const count = (d: Deck) => findSlide(d, get().currentSlideId)?.elements.filter((e) => e.cropped).length ?? 0;
    const n = count(after) - count(before);
    if (n > 0) flash(`잘린 부분을 가리키던 표시 ${n}개를 숨겼습니다. 크롭을 넓히면 다시 나타납니다`, 4000);
  };

  return {
    deck: deck0,
    past: [],
    future: [],
    gestureBase: null,
    assets: {},
    currentSlideId: deck0.slides[0].id,
    selection: [],
    editingId: null,
    editingIsNew: false,
    editCaret: null,
    mathEdit: null,
    mathLeafSel: null,
    editCell: null,
    activeCell: null,
    cellRange: null,
    cropEditId: null,
    focusArea: 'canvas',
    guides: [],
    slotDrag: null,
    linkPreview: null,
    linkPick: null,
    exportMode: null,
    presenting: false,
    layoutPicker: null,
    fileHandle: null,
    saveState: 'saved',

    commit: (fn) => {
      const { deck, past, gestureBase } = get();
      const next = settle(deck, fn);
      if (next === deck) return;
      const cur = keepCurrentValid(next);
      if (gestureBase) set({ deck: next, ...cur });
      else set({ deck: next, past: [...past, deck].slice(-HISTORY_LIMIT), future: [], ...cur });
      tellLeftBehind(deck, next);
    },
    live: (fn) => {
      const { deck } = get();
      const next = settle(deck, fn);
      if (next !== deck) { set({ deck: next, ...keepCurrentValid(next) }); tellLeftBehind(deck, next); }
    },
    beginGesture: () => {
      if (!get().gestureBase) set({ gestureBase: get().deck });
    },
    endGesture: () => {
      const { gestureBase, deck, past } = get();
      if (!gestureBase) return;
      if (gestureBase === deck) set({ gestureBase: null });
      else { set({ gestureBase: null, past: [...past, gestureBase].slice(-HISTORY_LIMIT), future: [] }); tellCropped(gestureBase, deck); }
    },
    undo: () => {
      if (get().editingId) get().stopEditing();
      if (get().cropEditId) get().exitCrop();
      const { past, future, deck } = get();
      if (!past.length) return;
      const prev = past[past.length - 1];
      set(fixup(prev, { past: past.slice(0, -1), future: [deck, ...future] }));
    },
    redo: () => {
      if (get().editingId) get().stopEditing();
      if (get().cropEditId) get().exitCrop();
      const { past, future, deck } = get();
      if (!future.length) return;
      set(fixup(future[0], { past: [...past, deck], future: future.slice(1) }));
    },
    loadDeck: (loaded, assets) => {
      const deck = layoutDeck(null, loaded, assets, { all: true }); // decks without layouts pass through as the same object
      set({
        deck, assets, past: [], future: [], gestureBase: null, selection: [], editingId: null, editCell: null, activeCell: null, cellRange: null, mathEdit: null, mathLeafSel: null, cropEditId: null, layoutPicker: null, linkPreview: null, linkPick: null,
        editingIsNew: false, editCaret: null, guides: [], focusArea: 'canvas', presenting: false,
        currentSlideId: deck.slides[0].id,
      });
    },

    select: (ids) => {
      const { cropEditId } = get();
      if (cropEditId && !(ids.length === 1 && ids[0] === cropEditId)) get().exitCrop();
      const { activeCell } = get();
      set({ selection: ids, focusArea: 'canvas', ...(activeCell && !(ids.length === 1 && ids[0] === activeCell.id) ? { activeCell: null } : {}), cellRange: null });
    },

    startEditing: (id, caret = 'end', isNew = false) => {
      if (get().cropEditId) get().exitCrop();
      const st = get();
      if (st.editingId === id) return;
      const target = findSlide(st.deck, st.currentSlideId)?.elements.find((e) => e.id === id);
      if (target && isManagedText(target)) {
        flash((target as { role?: string }).role!.startsWith('subtitle') ? '부제 슬라이드 글자는 목차에서 고치면 자동으로 바뀝니다' : 'References는 인용에서 자동으로 만들어집니다');
        return;
      }
      if (st.editingId) st.stopEditing();
      // A template box still showing its initial text: select it all so typing replaces it.
      const el = findSlide(get().deck, get().currentSlideId)?.elements.find((e) => e.id === id);
      if (el?.type === 'text' && caret !== 'math' && isTemplatePlaceholder(plainText(el.doc))) caret = 'all';
      get().beginGesture();
      set({ editingId: id, editingIsNew: isNew, editCaret: caret, selection: [id], mathEdit: null, mathLeafSel: null, focusArea: 'canvas' });
    },
    startCellEditing: (id, row, col, caret = 'end') => {
      if (get().cropEditId) get().exitCrop();
      const st = get();
      if (st.editingId === id) {
        // Moving between cells of the table being edited: close the previous cell's undo step (the next one opens on its first change).
        if (st.editCell?.row === row && st.editCell?.col === col) return;
        get().endGesture();
        set({ editCell: { row, col }, activeCell: { id, row, col }, editCaret: caret, cellRange: null });
        return;
      }
      if (st.editingId) st.stopEditing();
      // No gesture yet: CellEditor opens the undo step on the first real change, so that measuring alone never creates one.
      set({ editingId: id, editingIsNew: false, editCaret: caret, editCell: { row, col }, activeCell: { id, row, col }, selection: [id], mathEdit: null, mathLeafSel: null, focusArea: 'canvas' });
    },
    setCellRange: (cellRange) => {
      if (!cellRange) { if (get().cellRange) set({ cellRange: null }); return; }
      const { id, r1, c1, r2, c2 } = cellRange;
      set({ cellRange: { id, r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) }, activeCell: { id, row: r1, col: c1 } });
    },
    editTable: (id, fn, next) => {
      const editing = get().editingId === id;
      if (editing) get().endGesture(); // the structural change must be its own history step
      get().updateElements([id], (d) => fn(d as Draft<TableElement>));
      if (!editing) return;
      if (next) set({ editCell: next, activeCell: { id, ...next }, editCaret: 'end' });
      else get().stopEditing();
    },
    stopEditing: () => {
      const { editingId, currentSlideId, editingIsNew, gestureBase } = get();
      if (!editingId) return;
      const slide = findSlide(get().deck, currentSlideId);
      const el = slide?.elements.find((e) => e.id === editingId);
      set({ editingId: null, editCell: null, mathEdit: null, mathLeafSel: null, editCaret: null, cellRange: null });
      if (el && el.type === 'text' && !isDocEmpty(el.doc)) {
        const trimmed = trimTrailingEmpty(el.doc);
        if (trimmed !== el.doc) get().updateElements([el.id], (e) => { (e as any).doc = trimmed; }, true);
      }
      if (el && el.type === 'text' && isDocEmpty(el.doc) && el.role !== 'toc') {
        if (editingIsNew && gestureBase) {
          // A box that was created and left empty: leave no trace in history.
          set({ deck: gestureBase, gestureBase: null, selection: [] });
          return;
        }
        closing = editingId;
        get().live((d) => {
          const s = findSlide(d as Deck, currentSlideId)!;
          s.elements = s.elements.filter((e) => e.id !== editingId);
        });
        closing = null;
        set({ selection: [] });
      }
      if (el && el.type === 'shape' && el.doc && isDocEmpty(el.doc)) {
        // A shape left without text is exactly a shape without text again.
        get().updateElements([el.id], (e) => { delete (e as { doc?: unknown }).doc; }, true);
      }
      get().endGesture();
    },
    setMathEdit: (m) => set({ mathEdit: m, mathLeafSel: null }),
    setMathLeafSel: (m) => set({ mathLeafSel: m }),
    enterCrop: (id) => {
      const st = get();
      if (st.cropEditId === id) return;
      if (st.editingId) st.stopEditing();
      if (st.cropEditId) st.exitCrop();
      get().beginGesture(); // the whole crop session is one undo step
      set({ cropEditId: id, selection: [id], focusArea: 'canvas' });
    },
    exitCrop: () => {
      if (!get().cropEditId) return;
      set({ cropEditId: null });
      // The picture kept its place while it was re-framed; now its layout fits it in again (same undo step).
      const { deck, currentSlideId, assets } = get();
      const slide = findSlide(deck, currentSlideId);
      if (slide) { const next = layoutDeck(deck, deck, assets, { all: true }); if (next !== deck) set({ deck: next }); }
      get().endGesture();
    },

    addElements: (els, opts = {}) => {
      const { currentSlideId } = get();
      if (get().editingId) get().stopEditing();
      if (get().cropEditId) get().exitCrop();
      if (opts.edit) get().beginGesture();
      opening = opts.edit ? els[0]?.id ?? null : null;
      get().commit((d) => {
        findSlide(d as Deck, currentSlideId)!.elements.push(...(els as any));
      });
      opening = null;
      set({ selection: els.map((e) => e.id), focusArea: 'canvas' });
      if (opts.edit && els[0]?.type === 'text') {
        set({ editingId: els[0].id, editingIsNew: true, editCaret: opts.caret ?? 'end', mathEdit: null, mathLeafSel: null });
      }
    },
    insertDividerFromEditor: (line, removeBoxId) => {
      const { currentSlideId, editingId, editingIsNew, gestureBase } = get();
      const push = (d: Deck) => { findSlide(d, currentSlideId)!.elements.push(line as any); };
      if (removeBoxId && editingId === removeBoxId) {
        // The box held nothing but the shortcut: it becomes the divider (no empty box left behind).
        set({ editingId: null, editingIsNew: false, mathEdit: null, mathLeafSel: null, editCaret: null });
        if (editingIsNew && gestureBase) set({ deck: gestureBase, gestureBase: null }); // a box created just for this
        get().commit((d) => {
          const s = findSlide(d as Deck, currentSlideId)!;
          s.elements = s.elements.filter((e) => e.id !== removeBoxId);
          push(d as Deck);
        });
        get().endGesture(); // an existing box: the whole edit session + divider is one step
        set({ selection: [line.id], focusArea: 'canvas' });
        return;
      }
      // Editing continues: the text typed so far is one step, the divider the next, later typing a new one.
      get().endGesture();
      get().commit((d) => push(d as Deck));
      set({ editingIsNew: false });
      get().beginGesture();
    },
    deleteSelection: () => {
      if (get().cropEditId) get().exitCrop();
      const { selection, currentSlideId } = get();
      if (!selection.length) return;
      const ids = new Set(selection);
      get().commit((d) => {
        const s = findSlide(d as Deck, currentSlideId)!;
        s.elements = s.elements.filter((e) => !ids.has(e.id));
      });
      set({ selection: [] });
    },
    updateElements: (ids, fn, isLive = false) => {
      const { currentSlideId } = get();
      const set_ = new Set(ids);
      (isLive ? get().live : get().commit)((d) => {
        const s = findSlide(d as Deck, currentSlideId);
        s?.elements.forEach((e) => set_.has(e.id) && fn(e));
      });
    },
    reorderSelection: (dir) => {
      const { selection, currentSlideId } = get();
      const ids = new Set(selection);
      if (!ids.size) return;
      get().commit((d) => {
        const s = findSlide(d as Deck, currentSlideId)!;
        const els = s.elements;
        const sel = els.filter((e) => ids.has(e.id));
        const rest = els.filter((e) => !ids.has(e.id));
        if (dir === 'front') s.elements = [...rest, ...sel];
        else if (dir === 'back') s.elements = [...sel, ...rest];
        else if (dir === 'forward') {
          for (let i = els.length - 2; i >= 0; i--)
            if (ids.has(els[i].id) && !ids.has(els[i + 1].id)) [els[i], els[i + 1]] = [els[i + 1], els[i]];
        } else {
          for (let i = 1; i < els.length; i++)
            if (ids.has(els[i].id) && !ids.has(els[i - 1].id)) [els[i], els[i - 1]] = [els[i - 1], els[i]];
        }
      });
    },

    setLayout: (preset, slideId) => {
      if (get().editingId) get().stopEditing();
      if (get().cropEditId) get().exitCrop();
      const id = slideId ?? get().currentSlideId;
      const slide = findSlide(get().deck, id);
      if (!slide) return;
      if (slide.kind === 'subtitle' || slide.kind === 'references') { flash('자동으로 만들어지는 슬라이드라 레이아웃을 바꿀 수 없습니다'); return; }
      get().commit((d) => {
        const i = d.slides.findIndex((s) => s.id === id);
        d.slides[i] = applyPreset(slide, preset, tokensOf(get().deck).color) as Draft<Slide>;
      });
      set({ selection: [] });
    },
    fillArea: (area, kind = 'text') => {
      const equation = kind === 'equation';
      const el: TextElement = { ...newText(0, 0, { doc: equation ? { type: 'doc', content: [{ type: 'mathBlock', attrs: { latex: '' } }] } : kind === 'code' ? { type: 'doc', content: [{ type: 'codeBlock' }] } : emptyDoc() }), slot: { area, order: 0 } };
      get().addElements([el], { edit: true, caret: equation ? 'math' : 'end' });
      // The first slide's title names the project: link the new box if the linked one is gone.
      const { deck, currentSlideId } = get();
      if (area === 'title' && deck.slides[0].id === currentSlideId && deck.slides[0].kind === 'title' && !(deck.titleElementId && findElement(deck, deck.titleElementId)))
        get().live((d) => { d.titleElementId = el.id; });
    },
    setCompact: (on, slideId) => {
      if (get().editingId) get().stopEditing();
      const id = slideId ?? get().currentSlideId;
      get().commit((d) => {
        const l = findSlide(d as Deck, id)?.layout;
        if (l) { if (on) l.density = 'compact'; else delete l.density; }
      });
    },
    splitSlide: (slideId) => {
      if (get().editingId) get().stopEditing();
      if (get().cropEditId) get().exitCrop();
      const { deck, assets } = get(), id = slideId ?? get().currentSlideId, slide = findSlide(deck, id);
      const parts = slide && splitOverflow(deck, slide, assets);
      if (!parts) { flash('나눌 수 있는 내용이 없습니다. 글을 줄이거나 문단을 나눠 주세요', 2600); return; }
      get().commit((d) => { d.slides.splice(d.slides.findIndex((s) => s.id === id), 1, ...(parts as Draft<Slide>[])); });
      set({ selection: [] });
      flash(`슬라이드 ${parts.length}장으로 나눴습니다`, 2600);
    },
    setFree: (ids, free) => {
      if (get().editingId) get().stopEditing();
      if (get().cropEditId) get().exitCrop();
      const { currentSlideId } = get();
      get().commit((d) => {
        const s = findSlide(d as Deck, currentSlideId)!;
        for (const id of ids) {
          const i = s.elements.findIndex((e) => e.id === id);
          if (i < 0) continue;
          if (free) s.elements[i] = freeElement(s.elements[i]);
          else if (!isSlotted(s, s.elements[i])) { const slot = slotFor(s, s.elements[i]); if (slot) s.elements[i].slot = slot; }
        }
      });
    },
    dropInto: (ids, { area, index, swap }) => {
      const { currentSlideId, deck } = get();
      const slide = findSlide(deck, currentSlideId)!;
      const next = swap ? swapPlaces(slide, ids[0], swap) : placeAt(slide, ids, area, index);
      if (next !== slide) get().commit((d) => { d.slides[d.slides.findIndex((s) => s.id === currentSlideId)] = next as Draft<Slide>; });
    },
    setRatios: (name, shares, live = false) => {
      const { currentSlideId } = get();
      (live ? get().live : get().commit)((d) => {
        const l = findSlide(d as Deck, currentSlideId)?.layout;
        if (!l) return;
        const { [name]: _old, ...rest } = l.ratios ?? {};
        const ratios = shares ? { ...rest, [name]: shares } : rest;
        if (Object.keys(ratios).length) l.ratios = ratios; else delete l.ratios;
      });
    },
    link: (ids, target) => {
      const { deck, currentSlideId } = get();
      const slide = findSlide(deck, currentSlideId), to = slide?.elements.find((e) => e.id === target);
      if (!slide || !to) return;
      get().updateElements(ids, (e) => { delete e.noAutoLink; e.anchor = anchorTo(deck, slide.elements.find((x) => x.id === e.id)!, to); });
      set({ linkPick: null });
    },
    unlink: (ids) => get().updateElements(ids, (e) => { if (e.anchor) { delete e.anchor; delete e.cropped; e.noAutoLink = true; } }),
    autoLink: (ids) => {
      const { deck, currentSlideId } = get();
      const slide = findSlide(deck, currentSlideId);
      if (!slide) return;
      const found = new Map<ID, SlideElement | null>();
      for (const e of slide.elements) {
        if (!ids.includes(e.id)) continue;
        const target = autoTarget(slide, e), now = e.anchor && slide.elements.find((x) => x.id === e.anchor!.to);
        if (target && target !== now) found.set(e.id, target);
        else if (!target && e.anchor?.auto && !(now && touches(e, now))) found.set(e.id, null);
      }
      if (!found.size) return;
      get().updateElements([...found.keys()], (e) => {
        const target = found.get(e.id);
        if (target) e.anchor = anchorTo(deck, slide.elements.find((x) => x.id === e.id)!, target, true); else delete e.anchor;
      }, true);
      if ([...found.values()].some(Boolean) && !toldLink) { toldLink = true; flash('그림이나 표에 연결했습니다. 이제 함께 움직입니다 (⌘를 누른 채 놓으면 연결하지 않음)'); }
    },
    applyTheme: (theme) => { const next = withTheme(get().deck, theme); get().commit(() => next as Draft<Deck>); },
    adoptDesign: () => { const next = adoptDesign(get().deck); get().commit(() => next as Draft<Deck>); },
    resetStyle: (ids) => get().updateElements(ids, (e) => { delete (e as { styleOverrides?: unknown }).styleOverrides; }),
    relayout: () => {
      forgetLayoutInfo();
      const { deck, assets, cropEditId } = get();
      const next = layoutDeck(deck, deck, assets, { all: true, frozen: cropEditId, opened: openedBox(get()) });
      if (next !== deck) set({ deck: next });
    },

    goToSlide: (id) => {
      if (get().editingId) get().stopEditing();
      if (get().cropEditId) get().exitCrop();
      set({ currentSlideId: id, selection: [], linkPick: null });
    },
    addSlide: (afterId, slide) => {
      const s = slide ?? newLayoutSlide(); // every slide added after the first starts with the content layout
      const after = afterId ?? get().currentSlideId;
      if (get().editingId) get().stopEditing();
      if (get().cropEditId) get().exitCrop();
      get().commit((d) => {
        let i = d.slides.findIndex((x) => x.id === after) + 1;
        // New slides go before an automatic References slide / Thank You slide at the end.
        while (i > 0 && (d.slides[i - 1].kind === 'references' || d.slides[i - 1].kind === 'thanks')) i--;
        d.slides.splice(i, 0, s as any);
      });
      set({ currentSlideId: s.id, selection: [] });
    },
    duplicateSlide: (id) => {
      const src = findSlide(get().deck, id);
      if (!src) return;
      const copy: Slide = { ...structuredClone(plainSlideCopy(src)), id: uid() };
      copy.elements = withNewIds(copy.elements);
      get().addSlide(id, copy);
    },
    deleteSlide: (id) => {
      const { deck } = get();
      if (get().editingId) get().stopEditing();
      const victim = findSlide(deck, id);
      if (victim?.kind === 'subtitle') { flash('부제 슬라이드는 목차에서 항목을 지우면 함께 지워집니다'); return; }
      if (victim?.kind === 'references' && referencesHaveContent(victim) && deck.slides.some((x) => x.id !== id && x.citations?.length)) {
        flash('References 슬라이드는 슬라이드의 인용을 모두 지우면 사라집니다'); return;
      }
      if (deck.slides.length <= 1) {
        // Never leave the deck empty: replace the last slide with a blank one.
        const { slide: s, titleId } = newLayoutTitleSlide(deck.title); // the deck's (new) first slide is a Title Slide
        get().commit((d) => { d.slides = [s as any]; d.titleElementId = titleId; });
        set({ currentSlideId: s.id, selection: [] });
        return;
      }
      const idx = deck.slides.findIndex((s) => s.id === id);
      get().commit((d) => { d.slides.splice(idx, 1); });
      const slides = get().deck.slides;
      set({ currentSlideId: slides[Math.min(idx, slides.length - 1)].id, selection: [] });
    },
    moveSlide: (from, to) => {
      if (from === to) return;
      get().commit((d) => {
        const [s] = d.slides.splice(from, 1);
        d.slides.splice(to, 0, s);
      });
    },

    // An additional Title Slide: the title layout with empty areas, inserted right after `afterId` / the current slide.
    addTitleSlide: (afterId) => get().addSlide(afterId, newLayoutTitleSlide().slide),
    addTocSlide: () => {
      const existing = get().deck.slides.find((x) => x.kind === 'toc');
      if (existing) { get().goToSlide(existing.id); return; }
      get().addSlide(undefined, newLayoutTocSlide());
    },
    addThanksSlide: () => {
      if (get().editingId) get().stopEditing();
      const s = newLayoutThanksSlide();
      get().commit((d) => { d.slides.push(s as any); });
      set({ currentSlideId: s.id, selection: [] });
    },

    addCitations: (slideId, cites) => {
      if (!cites.length) return;
      get().commit((d) => {
        const s = findSlide(d as Deck, slideId);
        if (!s) return;
        d.citations = d.citations ?? {};
        for (const c of cites) {
          const have = d.citations[c.id];
          if (!have || have.status === 'error') d.citations[c.id] = c as any;
          s.citations = s.citations ?? [];
          if (!s.citations.includes(c.id)) s.citations.push(c.id);
        }
      });
    },
    removeCitation: (slideId, citationId) => {
      get().commit((d) => {
        const s = findSlide(d as Deck, slideId);
        if (s?.citations) s.citations = s.citations.filter((x) => x !== citationId);
      });
    },
    applyCitation: (c) => {
      const patch = (deck: Deck): Deck => {
        if (!deck.citations?.[c.id]) return deck;
        // The References slides change with it, so they are laid out again too.
        return layoutDeck(deck, reconcileStructure(null, produce(deck, (d) => { d.citations![c.id] = c as any; })), get().assets);
      };
      const st = get();
      set({
        deck: patch(st.deck),
        past: st.past.map(patch),
        future: st.future.map(patch),
        gestureBase: st.gestureBase ? patch(st.gestureBase) : null,
      });
    },

    addAsset: (a) => set({ assets: { ...get().assets, [a.id]: a } }),
  };
});

setDeckSizes(() => sizesOfDeck(useStore.getState().deck));

// What a line typed with # looks like in the box being edited.
setHeadingProvider((level) => {
  const { deck, editingId } = useStore.getState(), slide = currentSlide(), el = slide.elements.find((e) => e.id === editingId);
  const tokens = hasDesign(deck) ? tokensOf(deck) : null;
  const look = el ? headingFor(slide, el, level, tokens) : headingStyle(level, tokens);
  // A size the user set after this presentation (or slide) was made applies to what is typed from now on, like any size set by hand.
  const set = configuredSizes()[(['deckTitle', 'title', 'heading', 'body'] as const)[level - 1]];
  if (tokens && set && set !== look.fontSize) { look.fontSize = set; look.heading.own = true; }
  return look;
});

export const currentSlide = (st: AppState = useStore.getState()) => findSlide(st.deck, st.currentSlideId)!;
