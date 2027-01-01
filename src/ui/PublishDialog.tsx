import { useEffect, useRef, type ReactNode } from 'react';

/** A window over the editor: the keyboard stays in it, Esc closes it, and the shortcuts of the editor rest. */
export function Dialog({ className, label, onClose, children, card }: { className?: string; label: string; onClose: () => void; children: ReactNode; card?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!box.current!.contains(document.activeElement)) box.current!.focus(); return () => { document.querySelector<HTMLElement>('.pub')?.focus(); }; }, []);
  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
    if (e.key !== 'Tab') return;
    const all = [...box.current!.querySelectorAll<HTMLElement>('button:not(:disabled),input,textarea,summary,iframe')].filter((x) => x.getClientRects().length), i = all.indexOf(document.activeElement as HTMLElement);
    if (i < 0 || (e.shiftKey ? i === 0 : i === all.length - 1)) { e.preventDefault(); all.at(e.shiftKey ? -1 : 0)?.focus(); }
  };
  const keep = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <>
      <div className="pub-dim" style={card ? { zIndex: 402 } : undefined} onPointerDown={(e) => { e.preventDefault(); onClose(); }} />
      <div className={`pub ${card ? 'card ' : ''}${className ?? ''}`} ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label} onKeyDown={onKeyDown} onKeyUp={keep} onPaste={keep} onCopy={keep} onCut={keep}>{children}</div>
    </>
  );
}
