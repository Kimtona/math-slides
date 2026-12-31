import { useEffect, useRef } from 'react';
import { useStore } from '../store/store';
import { saveProject } from '../store/persistence';
import { canOverwrite, loadFile, overwriteFile, postpone, resolveNotice, saveMineElsewhere, useFileState, type Conflict, type Locked } from '../store/fileWatch';

const NOTICE = {
  changed: '다른 프로그램이 이 파일을 수정했습니다',
  broken: '다른 프로그램이 바꾼 파일을 읽을 수 없습니다. 지금 작업은 그대로 있습니다',
  missing: '파일이 삭제되었거나 옮겨졌습니다. 저장하면 위치를 다시 묻습니다',
};

/** What another program did to the .mslides file. Never seen in ordinary work. */
export function FileConflict() {
  const { notice, conflict, locked } = useFileState();
  if (conflict) return <Choice conflict={conflict} />;
  if (!notice) return null;
  if (notice === 'locked') return locked ? <NotSaved locked={locked} /> : null;
  return (
    <div className="file-notice" role="status">
      <span>{NOTICE[notice]}</span>
      {notice === 'changed' && <button type="button" className="primary" onClick={() => void resolveNotice()}>불러오기</button>}
      <button type="button" aria-label="알림 닫기" onClick={() => useFileState.setState({ notice: null })}>{notice === 'changed' ? '나중에' : '닫기'}</button>
    </div>
  );
}

/** Another program is saving the file right now, or one that crashed has left its lock behind. */
function NotSaved({ locked: { name, lock, times, saveAs } }: { locked: Locked }) {
  return (
    <div className="file-notice locked" role="alert">
      <span>
        <b>아직 저장하지 못했습니다.</b> 다른 프로그램이 {name}을(를) 저장하고 있습니다. 작업은 그대로 있습니다.
        {times > 1 && <small>계속되면 다른 MathSlides와 mslides를 모두 끝내고, 발표 파일 옆의 {lock} 파일을 지운 뒤 다시 저장해 주세요.</small>}
      </span>
      <button type="button" className="primary" data-act="again" onClick={() => void saveProject(saveAs)}>다시 저장</button>
      <button type="button" data-act="elsewhere" onClick={() => void saveProject(true)}>다른 이름으로 저장…</button>
      <button type="button" aria-label="알림 닫기" onClick={() => useFileState.setState({ notice: null })}>닫기</button>
    </div>
  );
}

function Choice({ conflict }: { conflict: Conflict }) {
  const name = useStore((s) => s.fileHandle?.name as string | undefined), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.querySelector('button')?.focus();
    return () => { if (before?.isConnected) before.focus(); };
  }, []);
  const onKeyDown = (e: React.KeyboardEvent) => {
    const all = [...box.current!.querySelectorAll('button')], i = all.indexOf(document.activeElement as HTMLButtonElement);
    const step = { ArrowDown: 1, ArrowUp: -1, Tab: e.shiftKey ? -1 : 1 }[e.key];
    if (step) all[(i + step + all.length) % all.length].focus();
    else if (e.key === 'Escape') postpone();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <>
      <div className="layout-backdrop file-backdrop" onPointerDown={(e) => e.preventDefault()} />
      <div className="file-conflict" ref={box} role="alertdialog" aria-modal="true" aria-labelledby="file-conflict-title" onKeyDown={onKeyDown}>
        <h3 id="file-conflict-title">{conflict.mine ? '이 발표와 파일이 모두 수정되었습니다' : '다른 프로그램이 파일을 수정했습니다'}</h3>
        <p>{conflict.readable ? <>열어 둔 동안 다른 프로그램이 <b>{name}</b>을(를) 수정했습니다. 아직 아무것도 저장하지 않았습니다.</> : <><b>{name}</b>의 내용이 바뀌었고, MathSlides에서 읽을 수 없습니다. 아직 아무것도 저장하지 않았습니다.</>}</p>
        <button type="button" data-choice="save-as" onClick={() => void saveMineElsewhere()}><b>내 작업을 다른 이름으로 저장…</b><span>파일은 그대로 두고, 지금 화면의 발표를 새 파일로 만듭니다.</span></button>
        {conflict.readable && <button type="button" data-choice="load" onClick={() => void loadFile()}><b>파일 내용 불러오기</b><span>{conflict.mine ? '내 작업은 ∑ 메뉴에 보관합니다.' : '지금 화면은 실행 취소로 되돌릴 수 있습니다.'}</span></button>}
        {canOverwrite(conflict) && <button type="button" data-choice="overwrite" onClick={() => void overwriteFile()}><b>내 작업으로 덮어쓰기</b><span>파일의 지금 내용은 백업해 둡니다.</span></button>}
        <button type="button" className="cancel" data-choice="cancel" onClick={postpone}>취소</button>
      </div>
    </>
  );
}
