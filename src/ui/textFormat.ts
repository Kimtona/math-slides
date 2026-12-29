import { getMarkRange, getSchema, type Editor } from '@tiptap/core';
import type { SlideElement, TextElement, TextStyle } from '../model/types';
import { currentSlide, useStore } from '../store/store';
import { getActiveEditor } from '../editor/active';
import { applyMathLeafColor } from '../editor/mathNodes';
import { docAllMarked, makeExtensions, transformDoc } from '../editor/extensions';
import { Node as PMNodeT, type Mark, type Schema } from '@tiptap/pm/model';
import { closeHistory } from '@tiptap/pm/history';
import { Transform } from '@tiptap/pm/transform';
import { activeMathColors, type MathColors } from '../math/mathjax';
import { normalizeTextColor, opacityOf, parseColor, withOpacity } from '../model/colors';
import { INLINE_CODE_COLOR } from '../model/textFormatting';
import { themedTextColor } from '../model/theme';
import { shapeTextStyle } from '../model/defaults';
import { DEFAULT_FONT, clearRunFonts, deckFont, type SlideFont } from '../model/fonts';

/** Capture before a palette input takes focus. Refuse stale targets instead of coloring another box. */
export function captureTextSelection(): () => boolean {
  const ed = getActiveEditor();
  const { editingId, currentSlideId, selection } = useStore.getState();
  const bookmark = ed && editingId ? ed.state.selection.getBookmark() : null;
  const storedMarks = ed?.state.storedMarks ?? null;
  const doc = ed?.state.doc;
  return () => {
    const st = useStore.getState();
    if (st.currentSlideId !== currentSlideId || st.editingId !== editingId) return false;
    if (editingId) {
      if (!ed || ed.isDestroyed || getActiveEditor() !== ed || ed.state.doc !== doc || !bookmark) return false;
      ed.view.dispatch(ed.state.tr.setSelection(bookmark.resolve(ed.state.doc)).setStoredMarks(storedMarks));
    } else if (selection.join() !== st.selection.join()) return false;
    return true;
  };
}

const selectedTexts = () => {
  const st = useStore.getState();
  return currentSlide().elements.filter((e): e is TextElement => e.type === 'text' && st.selection.includes(e.id));
};

/** Run an editor command on the live editor, or on the whole content of each selected text box. */
function applyEditor(fn: (ed: Editor) => void, forBoxes?: (doc: TextElement['doc']) => (ed: Editor) => void) {
  const ed = getActiveEditor();
  if (ed && useStore.getState().editingId) {
    fn(ed);
    return;
  }
  const texts = selectedTexts();
  if (!texts.length) return;
  useStore.getState().updateElements(texts.map((t) => t.id), (d) => {
    const t = d as TextElement;
    t.doc = transformDoc(t.doc as any, forBoxes ? forBoxes(t.doc as any) : fn);
  });
}

const isBoldBox = (t: TextElement) => (t.style.fontWeight ?? 400) >= 600;

export type MarkName = 'bold' | 'italic' | 'underline' | 'strike' | 'code';

export function toggleMark(mark: MarkName) {
  const cmd: Record<MarkName, (ed: Editor) => void> = {
    bold: (ed) => ed.chain().focus().toggleBold().run(),
    italic: (ed) => ed.chain().focus().toggleItalic().run(),
    underline: (ed) => ed.chain().focus().toggleUnderline().run(),
    strike: (ed) => ed.chain().focus().toggleStrike().run(),
    code: (ed) => ed.chain().focus().toggleMark('code').run(),
  };
  // Titles and subheadings of a layout are bold as a whole: B switches that weight, not marks inside it.
  if (mark === 'bold' && !useStore.getState().editingId) {
    const texts = selectedTexts();
    if (texts.length && texts.every(isBoldBox)) {
      useStore.getState().updateElements(texts.map((t) => t.id), (d) => { const t = d as TextElement; t.style.fontWeight = 400; t.doc = transformDoc(t.doc as any, (ed) => ed.chain().unsetMark('bold').run()); });
      return;
    }
  }
  // For whole boxes: if every run already has the mark, remove it; otherwise add it everywhere.
  applyEditor(cmd[mark], (doc) => (ed) => {
    if (docAllMarked(doc, mark)) ed.chain().unsetMark(mark).run();
    else ed.chain().setMark(mark).run();
  });
}

/**
 * Text color:
 * - an actual text range selected (while editing) → only that range gets a color mark;
 * - caret only, or the box itself selected → the box's default color (TextStyle.color) changes and
 *   per-run colors are cleared, so block equations and list markers, which inherit the box color,
 *   follow too. No per-character marks are added in this case.
 */
/** The style object a text-like element keeps its defaults in (text box: `style`; shape: `textStyle`). */
function styleOf(d: any): TextStyle {
  if (d.type === 'shape') return (d.textStyle ??= { ...shapeTextStyle(d) });
  if (d.type === 'table') return d.textStyle;
  return d.style;
}

/** 기본 색상 for the picked equation symbols: drop their partial color so they follow the equation's color again. */
export function resetMathLeafColor() {
  const ed = getActiveEditor();
  if (ed && useStore.getState().editingId) applyMathLeafColor(ed, null);
}

export function setTextColor(color: string) {
  const ed = getActiveEditor();
  const st = useStore.getState();
  // Symbols picked by dragging over a rendered equation: color just those (equation metadata, never the LaTeX).
  if (ed && st.editingId && st.mathLeafSel && applyMathLeafColor(ed, color)) return;
  if (ed && st.editingId && !ed.state.selection.empty) {
    ed.chain().focus().setColor(color).run();
    return;
  }
  if (ed && st.editingId) {
    // Clear run colors in place (one text-history step), keeping the caret and other stored marks.
    const { tr, schema, selection } = ed.state;
    const type = schema.marks.textStyle;
    // Only the color goes: a per-range font (same textStyle mark) is kept.
    const dropColor = (m: Mark) => (m.attrs.fontFamily ? [type.create({ ...m.attrs, color: null })] : []);
    tr.doc.descendants((node, pos) => {
      for (const m of node.marks) {
        if (m.type !== type || !m.attrs.color) continue;
        tr.removeMark(pos, pos + node.nodeSize, m);
        dropColor(m).forEach((k) => tr.addMark(pos, pos + node.nodeSize, k));
      }
    });
    const stored = ed.state.storedMarks ?? selection.$from.marks();
    tr.setStoredMarks(stored.flatMap((m) => (m.type === type ? dropColor(m) : [m])));
    if (tr.docChanged || tr.storedMarksSet) ed.view.dispatch(tr);
    ed.view.focus();
  }
  const ids = st.editingId ? [st.editingId] : selectedTexts().map((t) => t.id);
  st.updateElements(ids, (d) => {
    const t = d as TextElement;
    styleOf(d).color = color;
    if (!st.editingId) t.doc = transformDoc(t.doc as any, (e) => e.chain().unsetColor().run());
  });
}

/**
 * Font of the selected text (a per-range textStyle mark). Needs an actual selection while editing, or a caret
 * (applies to what is typed next); with a whole box selected it applies to all of that box's text.
 * The presentation-wide font is a separate action (setDeckFont).
 */
export function setSelectionFont(font: SlideFont) {
  applyEditor((ed) => ed.chain().focus().setMark('textStyle', { fontFamily: font }).run());
}

/** The font of the selected text: the run's own font, else the deck's. null = mixed. */
export function activeTextFont(el: TextElement, editing: boolean): SlideFont | null {
  // A box created with a configured font carries it (style.fontFamily); older boxes follow the presentation font.
  const deck = deckFont(el.style.fontFamily ?? useStore.getState().deck.fontFamily);
  const values = new Set<SlideFont>();
  const collect = (marks: readonly Mark[] | NonNullable<TextElement['doc']['marks']>) => {
    const found = marks.find((m) => (typeof m.type === 'string' ? m.type : m.type.name) === 'textStyle');
    values.add(deckFont(found?.attrs?.fontFamily ?? deck));
  };
  const ed = editing ? getActiveEditor() : null;
  if (ed) {
    const { from, to, empty, $from } = ed.state.selection;
    if (empty) collect(ed.state.storedMarks ?? $from.marks());
    else ed.state.doc.nodesBetween(from, to, (node) => { if (node.isInline) collect(node.marks); });
  } else {
    const walk = (n: TextElement['doc']) => {
      if (n.type === 'text' || n.type === 'mathInline') collect(n.marks ?? []);
      n.content?.forEach(walk);
    };
    walk(el.doc);
  }
  return values.size > 1 ? null : [...values][0] ?? deck;
}

/** One font for all text in the presentation (no button for it: new decks are in the default font, saved ones keep theirs): sets the deck font and clears every per-range font override. */
export function setDeckFont(font: SlideFont) {
  useStore.getState().commit((d) => {
    if (font === DEFAULT_FONT) delete d.fontFamily;
    else d.fontFamily = font;
    for (const slide of d.slides) for (const el of slide.elements) {
      if ((el.type === 'text' || el.type === 'shape') && el.doc) clearRunFonts(el.doc as any);
      else if (el.type === 'table') el.rows.forEach((row) => row.forEach((c) => clearRunFonts(c.doc as any))); // cell fonts too; other formatting stays
      // "All text in the presentation": also drop the per-box font a configured default may have stamped.
      if (el.type === 'text') delete el.style.fontFamily;
      else if (el.type === 'shape' && el.textStyle) delete el.textStyle.fontFamily;
      else if (el.type === 'table') delete el.textStyle.fontFamily;
    }
  });
}

export function setHighlight(color: string | null) {
  applyEditor((ed) => {
    const chain = ed.chain().focus();
    if (color) chain.setMark('highlight', { color }).run();
    else chain.unsetMark('highlight').run();
  });
}

// ---------- opacity of text and highlight colors ----------

type ColorKind = 'textStyle' | 'highlight';
/** Links without a color of their own (styles.css: .doc-link.user-link). */
const LINK_COLOR = '#1A62D6';

/** withOpacity for any CSS color: pasted text may carry a named one (`red`). */
function fadeColor(color: string, percent: number): string {
  if (parseColor(color)) return withOpacity(color, percent);
  const g = document.createElement('canvas').getContext('2d')!;
  g.fillStyle = color;
  return withOpacity(g.fillStyle, percent);
}

/**
 * Sets the opacity of the text or highlight colors in a range; every run keeps its own color. `base` is the color of
 * runs without one: they get it as their own, or stay as they are (null) when the box color itself is being faded.
 */
function fadeRange(tr: Transform, from: number, to: number, kind: ColorKind, percent: number, base: string | null) {
  const { doc } = tr, type = doc.type.schema.marks[kind];
  doc.nodesBetween(from, to, (node, pos, parent) => {
    const colors = kind === 'textStyle' ? node.attrs.colors as MathColors | null | undefined : null;
    if (colors) tr.setNodeAttribute(pos, 'colors', { ...colors, items: colors.items.map((x) => ({ ...x, c: withOpacity(x.c, percent) })) });
    if (!node.isInline) return;
    const mark = type.isInSet(node.marks), has = (name: string) => node.marks.some((m) => m.type.name === name);
    // What a run without a color shows. A ### line has the color of its design, which it loses once its box has a color of its own: its text keeps it.
    const plain = has('code') ? base && INLINE_CODE_COLOR : has('userLink') ? base && LINK_COLOR : parent?.attrs.heading?.color ?? base;
    const own = mark?.attrs.color || (kind === 'textStyle' ? plain : null);
    if (own) tr.addMark(Math.max(from, pos), Math.min(to, pos + node.nodeSize), type.create({ ...mark?.attrs, color: fadeColor(own, percent) }));
  });
}

let docSchema: Schema | null = null;
/** fadeRange on the stored text of a box that is not being edited. */
function fadeDoc(doc: TextElement['doc'], kind: ColorKind, percent: number): TextElement['doc'] {
  const tr = new Transform(PMNodeT.fromJSON((docSchema ??= getSchema(makeExtensions(false))), doc));
  fadeRange(tr, 0, tr.doc.content.size, kind, percent, null);
  return tr.docChanged ? tr.doc.toJSON() : doc;
}

/** The color a box shows its text in: its own, or the readable one on a theme-colored area. */
const shownColor = (el: SlideElement): string => {
  const { deck } = useStore.getState();
  return themedTextColor(deck, currentSlide(), el) ?? (el.type === 'shape' ? shapeTextStyle(el).color : el.type === 'table' ? el.textStyle.color : (el as TextElement).style.color);
};

/**
 * Opacity of the text or highlight color, for the same target as setTextColor / setHighlight: the selected range or
 * equation symbols; with only a caret the whole box (highlight: the highlighted passage around the caret).
 * All changes with the same `step` are one step for the editor's own undo.
 */
export function setTextOpacity(kind: ColorKind, percent: number, step: object) {
  const st = useStore.getState(), ed = st.editingId ? getActiveEditor() : null;
  const ids = st.editingId ? [st.editingId] : selectedTexts().map((t) => t.id);
  let box = kind === 'textStyle'; // the box's own color changes too
  if (ed) {
    const { tr, selection, doc, storedMarks } = ed.state, { from, to, empty, $from } = selection;
    const el = currentSlide().elements.find((e) => e.id === st.editingId);
    const pick = kind === 'textStyle' ? st.mathLeafSel : null, equation = pick && doc.nodeAt(pick.pos);
    if (pick && equation) {
      box = false;
      const items = activeMathColors(equation.attrs.latex, equation.attrs.colors);
      const own = equation.marks.find((m) => m.type.name === kind)?.attrs.color ?? (el ? shownColor(el) : null);
      const leaves = pick.leaves.flatMap((i) => { const c = items.find((x) => x.i === i)?.c ?? own; return c ? [{ i, c: fadeColor(c, percent) }] : []; });
      tr.setNodeAttribute(pick.pos, 'colors', { src: equation.attrs.latex, items: [...items.filter((x) => !pick.leaves.includes(x.i)), ...leaves].sort((a, b) => a.i - b.i) });
    } else if (!empty) {
      box = false;
      fadeRange(tr, from, to, kind, percent, el ? shownColor(el) : null);
    } else {
      const passage = kind === 'highlight' ? getMarkRange($from, ed.schema.marks.highlight) : { from: 0, to: doc.content.size };
      if (passage) fadeRange(tr, passage.from, passage.to, kind, percent, null);
      // Marks waiting for the next typed letter.
      if (storedMarks) tr.setStoredMarks(storedMarks.map((m) => (m.type.name === kind && m.attrs.color ? m.type.create({ ...m.attrs, color: fadeColor(m.attrs.color, percent) }) : m)));
    }
    if (tr.docChanged || tr.storedMarksSet) {
      // prosemirror-history keeps transactions of one "composition" together, whatever their timing and position.
      if (lastStep !== step) closeHistory(tr);
      lastStep = step;
      ed.view.dispatch(tr.setMeta('composition', step));
    }
  }
  if (ed && !box) return;
  const next = new Map(currentSlide().elements.filter((e) => ids.includes(e.id)).map((e) => [e.id, {
    color: fadeColor(shownColor(e), percent), doc: ed ? null : fadeDoc((e as TextElement).doc, kind, percent),
  }]));
  st.updateElements(ids, (d) => {
    const { color, doc } = next.get(d.id)!;
    if (box) styleOf(d).color = color;
    if (doc) (d as TextElement).doc = doc;
  });
}
let lastStep: object | null = null;

/** Opacity of the selected text or highlight: null = mixed, undefined = nothing is highlighted. */
export function activeTextOpacity(el: TextElement, editing: boolean, kind: ColorKind = 'textStyle'): number | null | undefined {
  const pick = editing && kind === 'textStyle' ? useStore.getState().mathLeafSel : null, equation = pick && getActiveEditor()?.state.doc.nodeAt(pick.pos);
  const runs = [...runColors(el, editing, kind)].filter(Boolean);
  if (!runs.length && kind === 'textStyle') runs.push(el.style.color); // a selected block equation: no text runs, the box color
  const items = equation ? activeMathColors(equation.attrs.latex, equation.attrs.colors) : [];
  const values = new Set((equation ? pick!.leaves.map((i) => items.find((x) => x.i === i)?.c ?? runs[0]) : runs).map(opacityOf));
  return values.size > 1 ? null : [...values][0];
}

/** null = mixed; base color/absence are included rather than taking the first marked run. */
export function activeTextColor(el: TextElement, editing: boolean, kind: ColorKind = 'textStyle'): string | null {
  const values = runColors(el, editing, kind);
  return values.size > 1 ? null : [...values][0] ?? (kind === 'textStyle' ? el.style.color : '');
}

function runColors(el: TextElement, editing: boolean, kind: ColorKind): Set<string> {
  const fallback = kind === 'textStyle' ? el.style.color : '';
  const values = new Set<string>();
  const collect = (marks: readonly Mark[] | NonNullable<TextElement['doc']['marks']>) => {
    const found = marks.find((m) => (typeof m.type === 'string' ? m.type : m.type.name) === kind);
    const value = found?.attrs?.color || fallback;
    values.add(normalizeTextColor(value));
  };
  const ed = editing ? getActiveEditor() : null;
  if (ed) {
    const { from, to, empty, $from } = ed.state.selection;
    if (empty) collect(ed.state.storedMarks ?? $from.marks());
    else ed.state.doc.nodesBetween(from, to, (node) => { if (node.isInline) collect(node.marks); });
  } else {
    const walk = (n: TextElement['doc']) => {
      if (n.type === 'text' || n.type === 'mathInline') collect(n.marks ?? []);
      n.content?.forEach(walk);
    };
    walk(el.doc);
  }
  return values;
}

export function toggleList(kind: 'bullet' | 'ordered') {
  applyEditor((ed) => (kind === 'bullet' ? ed.chain().focus().toggleBulletList().run() : ed.chain().focus().toggleOrderedList().run()));
}

export function setTextStyle(partial: Partial<TextStyle>) {
  const st = useStore.getState();
  const ids = st.editingId ? [st.editingId] : selectedTexts().map((t) => t.id);
  st.updateElements(ids, (d) => Object.assign(styleOf(d), partial));
}

/** Current mark state for toolbar highlighting. */
export function markActive(mark: MarkName, el: TextElement | undefined, editing: boolean): boolean {
  const ed = getActiveEditor();
  if (editing && ed) return ed.isActive(mark);
  return !!el && ((mark === 'bold' && el.type === 'text' && isBoldBox(el)) || docAllMarked(el.doc, mark));
}
