import { useEffect, useRef, useState } from 'react';
import { deleteKept, listKept, type KeptItem } from '../store/keptWork';
import { useFileState } from '../store/fileWatch';
import { flash, openKept } from '../store/persistence';

const size = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))}KB` : `${(n / 1e6).toFixed(n < 1e8 ? 1 : 0)}MB`);
const when = (t: number) => new Date(t).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
const close = () => useFileState.setState({ list: false });

/** The kept sides of conflicts (∑ menu). They stay until they are deleted here. */
export function KeptWork() {
  const open = useFileState((s) => s.list);
  return open ? <List /> : null;
}

function List() {
  const [kept, setKept] = useState<{ items: KeptItem[]; bytes: number } | null>(null), [asking, setAsking] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const failed = (e: unknown) => { console.warn('kept work', e); flash('보관한 내용을 처리하지 못했습니다. 보관한 내용은 그대로 있습니다', 4000); };
  const load = () => listKept().then(setKept).catch((e) => { console.warn('kept work', e); flash('보관한 내용을 지금 읽을 수 없습니다. 디스크 공간을 확인한 뒤 다시 열어 주세요', 5000); close(); });
  useEffect(() => { void load(); box.current?.focus(); }, []);
  const remove = async (sha: string) => {
    try { await deleteKept(sha); } catch (e) { failed(e); }
    setAsking(null);
    box.current?.focus();
    await load();
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const all = [...box.current!.querySelectorAll('button')], i = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Tab') all[i < 0 ? (e.shiftKey ? all.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
    else if (e.key === 'Escape') { if (asking) { setAsking(null); box.current?.focus(); } else close(); } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <>
      <div className="layout-backdrop file-backdrop" onPointerDown={(e) => { e.preventDefault(); close(); }} />
      <div className="file-conflict kept-work" ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="kept-work-title" onKeyDown={onKeyDown}>
        <h3 id="kept-work-title">충돌 때 보관한 내용</h3>
        <p>직접 삭제하기 전까지 보관합니다.</p>
        <ul>
          {kept?.items.map((k) => (
            <li key={k.sha} data-kept={k.sha}>
              {asking === k.sha ? (
                <>
                  <div role="alert"><b>‘{k.title || '제목 없음'}’을(를) 삭제할까요?</b><span>삭제하면 이 작업은 다시 복구할 수 없습니다.</span></div>
                  <button type="button" key="keep" autoFocus data-act="keep" onClick={() => { setAsking(null); box.current?.focus(); }}>취소</button>
                  <button type="button" key="really" className="danger" data-act="delete-really" onClick={() => void remove(k.sha)}>영구 삭제</button>
                </>
              ) : (
                <>
                  <div><b>{k.title || '제목 없음'}</b><span>{when(k.savedAt)} · {k.side === 'mine' ? '내 작업' : '파일의 이전 내용'} · {k.slides}장</span>
                    {k.saved && <span className="saved">{k.saved.same ? '파일로 저장함' : '고친 뒤 파일로 저장함'} · {k.saved.name}</span>}</div>
                  <button type="button" data-act="open" onClick={() => { close(); void openKept(k.sha); }}>열기</button>
                  <button type="button" data-act="delete" onClick={() => setAsking(k.sha)}>삭제</button>
                </>
              )}
            </li>
          ))}
          {kept?.items.length === 0 && <li className="none">보관한 내용이 없습니다.</li>}
        </ul>
        <footer><span>{kept ? `${kept.items.length}개 · 전체 용량 약 ${kept.items.length ? size(kept.bytes) : '0KB'}` : ''}</span><button type="button" data-act="close" onClick={close}>닫기</button></footer>
      </div>
    </>
  );
}
