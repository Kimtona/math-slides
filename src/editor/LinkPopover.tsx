import { useLayoutEffect, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { getActiveEditor } from './active';
import { followHref } from './followHref';
import { getLinkEdit, subscribeLinkEdit, type LinkEdit } from './linkEdit';
import { applyLink, closeLinkPopover } from './linkMark';
import { toHref } from '../model/linkUrl';
import { isDeadLink, linkedSlideId, slideHref, slideLabel } from '../model/slideLink';
import { useStore } from '../store/store';

const WIDTH = 360;

/** Screen box of what gets the link. */
function targetBox(edit: LinkEdit) {
  if (!edit.editor) return document.querySelector(`.slide.editable [data-el-id="${edit.imageId}"]`)?.getBoundingClientRect() ?? null;
  const a = edit.editor.view.coordsAtPos(edit.from), b = edit.editor.view.coordsAtPos(edit.to);
  return { left: a.left, right: b.right, top: a.top, bottom: b.bottom };
}

/** Whether the text or picture the popover belongs to is still being edited. */
const isCurrent = (edit: LinkEdit) => {
  if (edit.editor) return getActiveEditor() === edit.editor;
  const { selection } = useStore.getState();
  return selection.length === 1 && selection[0] === edit.imageId;
};

/** Cmd+K link field: a web address (Enter applies) or a slide of the presentation (a click applies). Esc cancels. */
export function LinkPopover() {
  const edit = useSyncExternalStore(subscribeLinkEdit, getLinkEdit);
  const slides = useStore((s) => s.deck.slides);
  const [mode, setMode] = useState<'web' | 'slide'>('web');
  const [value, setValue] = useState('');
  const [bad, setBad] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  // (Re)load the field when a new edit starts.
  useLayoutEffect(() => {
    if (!edit) return setPos(null);
    const toSlide = linkedSlideId(edit.href) !== null;
    setMode(toSlide ? 'slide' : 'web');
    setValue(toSlide ? '' : edit.href);
    setBad(false);
    const t = targetBox(edit);
    if (!t) return closeLinkPopover();
    setPos({ x: Math.max(8, Math.min((t.left + t.right) / 2 - WIDTH / 2, window.innerWidth - WIDTH - 8)), y: t.bottom + 8 });
  }, [edit]);

  // Below the target, else above it, else as low as the window allows.
  useLayoutEffect(() => {
    const t = edit && pos && targetBox(edit), h = box.current?.offsetHeight;
    if (!t || !h) return;
    const y = t.bottom + 8 + h <= window.innerHeight - 8 ? t.bottom + 8 : t.top - h - 8 >= 8 ? t.top - h - 8 : Math.max(8, window.innerHeight - h - 8);
    if (y !== pos.y) setPos({ ...pos, y });
  }, [edit, pos, mode]);

  const open = !!edit && !!pos;
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      if (mode === 'web') { input.current?.focus(); input.current?.select(); return; }
      const row = list.current?.querySelector<HTMLElement>('.current') ?? list.current?.querySelector<HTMLElement>('button');
      row?.focus();
      row?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, edit, mode]);

  // Outside click or leaving the text editor / picture closes it.
  useEffect(() => {
    if (!edit) return;
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) closeLinkPopover(); };
    const stale = setInterval(() => { if (!isCurrent(edit)) closeLinkPopover(); }, 250);
    window.addEventListener('pointerdown', onDown, true);
    return () => { window.removeEventListener('pointerdown', onDown, true); clearInterval(stale); };
  }, [edit]);

  if (!edit || !pos) return null;

  const apply = () => {
    if (!value.trim()) return applyLink(null);
    const href = toHref(value);
    if (!href) return setBad(true);
    applyLink(href, value.trim());
  };
  const dead = isDeadLink({ slides }, edit.href);
  const follow = () => {
    const href = mode === 'slide' ? edit.href : toHref(value);
    if (!href) return;
    if (linkedSlideId(href) !== null) closeLinkPopover();
    followHref(href);
  };
  const help = mode === 'slide' ? (dead ? '연결된 슬라이드가 지워졌습니다' : '슬라이드를 옮겨도 링크가 따라갑니다')
    : edit.insert ? '링크 텍스트로 삽입됩니다' : edit.editor ? '표시 텍스트는 바뀌지 않습니다' : '발표할 때 이미지를 누르면 열립니다';
  const canFollow = mode === 'slide' ? linkedSlideId(edit.href) !== null && !dead : !!edit.href && linkedSlideId(edit.href) === null;

  return createPortal(
    <div ref={box} className="link-popover" style={{ left: pos.x, top: pos.y }} onKeyDown={(e) => {
      e.stopPropagation();
      if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); closeLinkPopover(); }
    }}>
      <div className="link-modes">
        <button type="button" className={mode === 'web' ? 'on' : ''} onClick={() => setMode('web')}>웹 주소</button>
        <button type="button" className={mode === 'slide' ? 'on' : ''} onClick={() => setMode('slide')}>슬라이드</button>
      </div>
      {mode === 'web' ? (
        <input
          ref={input}
          className={'link-input' + (bad ? ' bad' : '')}
          value={value}
          spellCheck={false}
          placeholder="https://"
          onChange={(e) => { setValue(e.target.value); setBad(false); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); apply(); } }}
        />
      ) : (
        <div ref={list} className="link-slides" onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          e.preventDefault();
          const at = document.activeElement;
          ((e.key === 'ArrowDown' ? at?.nextElementSibling : at?.previousElementSibling) as HTMLElement | null)?.focus();
        }}>
          {slides.map((s, i) => {
            const label = slideLabel(s), href = slideHref(s.id);
            return (
              <button type="button" key={s.id} className={href === edit.href ? 'current' : ''} onClick={() => applyLink(href, label)}>
                <span>{i + 1}</span>{label}
              </button>
            );
          })}
        </div>
      )}
      <div className="link-popover-foot">
        <span className={bad || (mode === 'slide' && dead) ? 'math-err-msg' : 'math-help'}>{bad ? '올바른 http(s) 주소가 아닙니다' : help}</span>
        {!edit.insert && edit.href && <button type="button" className="btn small" onClick={() => applyLink(null)}>제거</button>}
        {canFollow && <button type="button" className="btn small" onClick={follow}>열기</button>}
        {mode === 'web' && <button type="button" className="btn primary small" onClick={apply}>적용 ↵</button>}
      </div>
    </div>,
    document.body,
  );
}
