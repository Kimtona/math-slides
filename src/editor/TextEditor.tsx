import { useEffect, useMemo, useRef } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { Selection, TextSelection } from '@tiptap/pm/state';
import type { ShapeElement, TextElement } from '../model/types';
import type { PMNode } from '../model/types';
import { currentSlide, useStore } from '../store/store';
import { makeExtensions } from './extensions';
import { setActiveEditor } from './active';
import { SlashMenu } from './SlashMenu';
import { handleMathLeafKey, hasArmedMathPick, openMath, runArmedMathPick } from './mathNodes';
import { insertImageFiles } from '../canvas/insert';
import { areaLabel } from '../model/layout/hints';
import { isSlotted } from '../model/layout/presets';

/** In-place rich text editor for the text box being edited. */
export function TextEditor({ el }: { el: TextElement | ShapeElement }) {
  const role = el.type === 'text' ? el.role : undefined;
  const slashKey = useRef<((e: KeyboardEvent) => boolean) | null>(null);
  // An area of a layout keeps asking for what its hint asked for.
  const label = useStore((s) => { const slide = s.deck.slides.find((x) => x.id === s.currentSlideId); return slide && el.type === 'text' && isSlotted(slide, el) ? areaLabel(slide, el.slot!.area) : true; });
  const extensions = useMemo(() => makeExtensions(label, { toc: role === 'toc' }), [role, label]);

  const editor = useEditor({
    extensions,
    content: el.doc ?? { type: 'doc', content: [{ type: 'paragraph' }] },
    editorProps: {
      attributes: { class: 'tb-content', spellcheck: 'false' },
      handleKeyDown: (_view, event) => {
        if (slashKey.current?.(event)) return true;
        if (event.key === 'Escape' && !useStore.getState().mathEdit) {
          useStore.getState().stopEditing();
          const exists = currentSlide().elements.some((e) => e.id === el.id);
          useStore.setState({ selection: exists ? [el.id] : [] });
          return true;
        }
        return false;
      },
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'));
        if (files.length) {
          insertImageFiles(files); // ends the editing; an empty box makes room for the picture
          return true;
        }
        return false;
      },
      handleDrop: () => true, // images dropped on a text box go to the canvas handler
    },
    onUpdate: ({ editor }) => {
      const doc = editor.getJSON() as PMNode;
      useStore.getState().updateElements([el.id], (e) => { (e as TextElement | ShapeElement).doc = doc; }, true);
    },
  });

  // Shift+←/→ and Esc on picked equation symbols (inactive unless symbols are picked).
  useEffect(() => {
    if (!editor) return;
    const onKey = (e: KeyboardEvent) => { if (handleMathLeafKey(e, editor)) { e.preventDefault(); e.stopPropagation(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    setActiveEditor(editor);
    const { editCaret } = useStore.getState();
    const view = editor.view;
    view.focus();
    // Not commands.focus('end'): it focuses again a frame later, taking the focus from an equation field opened meanwhile.
    const caretToEnd = () => {
      const end = Selection.atEnd(view.state.doc);
      if (!view.state.selection.eq(end)) view.dispatch(view.state.tr.setSelection(end));
    };
    if (hasArmedMathPick(el.id)) {
      // Pressed on an equation symbol of a selected box: continue as symbol picking once the editor has settled (a remount drops this instance).
      let f2 = 0;
      const f1 = requestAnimationFrame(() => { f2 = requestAnimationFrame(() => { if (!editor.isDestroyed && view.dom.isConnected) runArmedMathPick(editor, el.id); }); });
      return () => { cancelAnimationFrame(f1); cancelAnimationFrame(f2); setActiveEditor(null); };
    }
    if (editCaret === 'all') editor.commands.selectAll();
    else if (editCaret === 'math') openMath(editor, 0);
    else if (editCaret && typeof editCaret === 'object') {
      const hit = view.posAtCoords({ left: editCaret.x, top: editCaret.y });
      if (hit) {
        const node = hit.inside >= 0 ? view.state.doc.nodeAt(hit.inside) : null;
        if (node && (node.type.name === 'mathInline' || node.type.name === 'mathBlock')) openMath(editor, hit.inside);
        else view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(hit.pos))));
      } else caretToEnd();
    } else caretToEnd();
    return () => setActiveEditor(null);
  }, [editor]);

  return (
    <>
      <EditorContent editor={editor} />
      {editor && <SlashMenu editor={editor} keyRef={slashKey} />}
    </>
  );
}
