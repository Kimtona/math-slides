import { useEffect, useState } from 'react';
import { flash } from '../store/persistence';
import { ask, copyText, faultToast, isBusy, openPublish, openWeb, refreshPublish, situation, usePublish, type Fault } from '../store/publish';
import { useStore } from '../store/store';
import { bare } from './Publish';
import { Dialog, PAGES_ON, needsPages } from './PublishDialog';

interface CheckStep { what: string; state: 'ok' | 'failed' | 'unconfirmed'; message: string; code?: string }
/** What the command said, for somebody who can use it. */
export const Tech = ({ fault }: { fault: Fault }) => <details className="tech"><summary>자세한 내용</summary><p>{fault.code}: {fault.message}</p></details>;

/** The result of a check. What cannot be known without an upload says so. */
function Checked({ steps, url }: { steps: CheckStep[]; url: string }) {
  const of = (what: string) => steps.find((s) => s.what === what), bad = steps.find((s) => s.state === 'failed'), writing = of('writing');
  return (
    <ul className="lines" role="status">
      <li><i>✓</i><span>{bare(url)}</span></li>
      {bad ? <li className="x"><i>!</i><span>{whyNot(bad)}</span></li> : (
        <>
          {writing?.state === 'ok' ? <li><i>✓</i><span>GitHub 로그인과 올릴 권한</span></li> : <li className="q"><i>–</i><span>올릴 권한: 확인되지 않음<small>올려 보아야 알 수 있습니다.</small></span></li>}
          <li className="q"><i>–</i><span>저장소의 보호 규칙: 확인되지 않음<small>올려 보아야 알 수 있습니다. 막혀 있으면 그때 알려 드립니다.</small></span></li>
        </>
      )}
    </ul>
  );
}
function whyNot({ code, what }: CheckStep): string {
  return ({
    offline: '인터넷에 연결되어 있지 않거나 GitHub가 응답하지 않습니다.', 'not-found': '저장소를 찾을 수 없습니다. 주소를 확인해 주세요.', 'not-this-site': '저장소에 이미 다른 내용이 있습니다. README 없이 만든 빈 저장소가 필요합니다.',
    'no-access': 'GitHub에 로그인되어 있지 않거나 이 저장소에 올릴 권한이 없습니다.', 'no-git': 'git이 설치되어 있지 않습니다. 터미널에서 xcode-select --install을 실행해 주세요.', 'online-changed': '웹사이트가 다른 곳에서 바뀌었습니다.', 'online-unknown': '다른 곳에서 올린 아카이브가 있습니다.', uploading: '지금 다른 곳에서 올리는 중입니다.',
  } as Record<string, string>)[code ?? ''] ?? (what === 'repository' ? '저장소에 다른 내용이 있습니다.' : '확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
}

// ---------- once: where it goes ----------
export function Connect({ onClose }: { onClose: () => void }) {
  const [repository, setRepository] = useState(''), [at, setAt] = useState<'form' | 'checking' | 'login' | 'done'>('form'), [steps, setSteps] = useState<CheckStep[]>([]), [problem, setProblem] = useState<Fault | null>(null);
  const m = /^(?:https:\/\/)?(?:www\.)?github\.com\/([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(repository.trim()), web = m && (m[2].toLowerCase() === `${m[1].toLowerCase()}.github.io` ? m[2].toLowerCase() : `${m[1].toLowerCase()}.github.io/${m[2]}`);
  const connect = async () => {
    setAt('checking'); setProblem(null);
    const r = await ask<{ ready: boolean; steps: CheckStep[] }>('connect', { repository });
    const bad = r.ok ? r.steps.find((s) => s.state === 'failed') : undefined;
    if (r.ok && !bad) { setSteps(r.steps); setAt('done'); return; }
    const fault = r.ok ? { code: bad!.code ?? 'git-failed', message: bad!.message } : r.errors[0];
    setProblem(fault); setAt(fault.code === 'no-access' ? 'login' : 'form');
  };
  const finish = async () => { await refreshPublish(); onClose(); usePublish.setState((s) => ({ moved: s.moved + 1 })); if (!usePublish.getState().open) openPublish(); };
  if (at === 'checking') return <Dialog card label="연결 확인" onClose={() => {}}><h3>연결을 확인하는 중…</h3><ul className="lines"><li><i className="spin" /><span>GitHub에 로그인되어 있고 올릴 수 있는지 봅니다. 아무것도 올리지 않습니다.</span></li></ul></Dialog>;
  if (at === 'login') return (
    <Dialog card label="GitHub 로그인" onClose={onClose}>
      <h3>GitHub에 로그인해 주세요</h3>
      <p className="sub">이 Mac이 아직 GitHub에 로그인되어 있지 않거나, 로그인한 계정이 이 저장소에 올릴 수 없습니다. 비밀번호는 MathSlides에 저장하지 않고, 이 Mac의 GitHub 로그인을 그대로 씁니다.</p>
      <ol className="do"><li>터미널을 열고 이 명령을 실행합니다.<div className="url" style={{ marginTop: 8 }}><span className="mono">gh auth login</span><button type="button" className="plain" style={{ margin: 0 }} onClick={() => void copyText('gh auth login', '명령을 복사했습니다')}>복사</button></div><small>명령이 없다고 나오면 cli.github.com에서 GitHub CLI를 먼저 설치합니다.</small></li><li>브라우저에서 로그인을 마친 뒤 돌아옵니다.</li></ol>
      <Tech fault={problem!} />
      <div className="row"><button type="button" className="plain" onClick={onClose}>나중에</button><button type="button" className="go" data-act="recheck" onClick={() => void connect()}>다시 확인</button></div>
    </Dialog>
  );
  if (at === 'done') return <Dialog card label="연결됨" onClose={() => void finish()}><h3>연결했습니다</h3><Checked steps={steps} url={`https://${web}`} />{m && needsPages(`${m[1]}/${m[2]}`) && <div className="box warn" data-note="pages"><b>게시한 뒤 한 가지가 더 필요합니다</b>이름이 {m[1]}.github.io가 아닌 저장소는 웹사이트가 저절로 켜지지 않습니다. 처음 게시한 다음, GitHub의 {PAGES_ON} 한 번만 하면 됩니다.</div>}<div className="row"><button type="button" className="go" data-act="continue" autoFocus onClick={() => void finish()}>계속</button></div></Dialog>;
  return (
    <Dialog card label="게시할 곳 연결" onClose={onClose}>
      <h3>게시할 곳 연결</h3>
      <p className="sub">발표는 내 GitHub 계정의 무료 웹사이트에 올라갑니다. 처음 한 번만 연결하면 됩니다.</p>
      <ol className="do">
        <li>GitHub에서 공개 저장소를 만듭니다.<small>이름을 <b>내계정.github.io</b>로 하면 그대로 웹 주소가 됩니다. README는 추가하지 마세요.</small><button type="button" className="plain" onClick={() => openWeb('new-repository')}>GitHub에서 만들기 ↗</button></li>
        <li><label htmlFor="pub-repo">만든 저장소의 주소를 붙여 넣습니다.</label><input id="pub-repo" autoFocus placeholder="https://github.com/내계정/내계정.github.io" spellCheck={false} autoComplete="off" value={repository} onChange={(e) => { setRepository(e.target.value); setProblem(null); }} onKeyDown={(e) => { if (e.key === 'Enter' && web) void connect(); }} />
          <small>{web ? <>웹 주소: <b>{web}</b></> : repository.trim() ? 'GitHub 저장소의 주소가 아닙니다' : '\u00a0'}</small></li>
      </ol>
      {problem && <div className="box warn" role="alert"><b>연결하지 못했습니다</b>{whyNot({ what: '', state: 'failed', message: '', code: problem.code })}<Tech fault={problem} /></div>}
      <div className="row"><button type="button" className="link left" data-act="old" onClick={() => usePublish.setState({ card: 'archive' })}>쓰던 아카이브가 있나요?</button><button type="button" className="plain" onClick={onClose}>취소</button><button type="button" className="go" data-act="connect" disabled={!web} onClick={() => void connect()}>연결</button></div>
    </Dialog>
  );
}

export function ChooseArchive({ onClose }: { onClose: () => void }) {
  const [found, setFound] = useState<{ dir: string; decks: number; url: string } | null>(null), [problem, setProblem] = useState<Fault | null>(null);
  const choose = async () => {
    setProblem(null);
    const r = await ask<{ canceled?: boolean; dir: string; decks: number; url: string }>('chooseArchive');
    if (!r.ok) setProblem(r.errors[0]); else if (!r.canceled) setFound(r); else if (!found) onClose();
  };
  useEffect(() => { void choose(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [looking, setLooking] = useState(false); // it is compared with what is online, which takes some seconds
  const use = async () => { setLooking(true); const r = await ask('useArchive'); if (!r.ok) { setLooking(false); setProblem(r.errors[0]); return; } await refreshPublish(); usePublish.setState((s) => ({ compared: null, moved: s.moved + 1 })); onClose(); flash('이 아카이브를 씁니다'); if (!usePublish.getState().open) openPublish(); };
  return (
    <Dialog card label="아카이브 선택" onClose={looking ? () => {} : onClose}>
      <h3>{found ? '이 아카이브를 쓸까요?' : '쓰던 아카이브 선택'}</h3>
      {found ? <ul className="lines"><li><i>✓</i><span>{found.dir}<small>발표 {found.decks}개{found.url ? ` · ${bare(found.url)}` : ''}</small></span></li></ul> : <p className="sub">안에 data와 public 폴더가 있는 아카이브 폴더를 고릅니다.</p>}
      {problem && <div className="box warn" role="alert" style={{ marginTop: 12 }}>{problem.code === 'no-site' ? '이 폴더는 아카이브가 아닙니다.' : problem.code === 'newer-format' ? '더 새로운 MathSlides로 만든 아카이브입니다. 앱을 업데이트해 주세요.' : '이 아카이브를 열 수 없습니다.'}<Tech fault={problem} /></div>}
      <div className="row"><button type="button" className="plain" disabled={looking} onClick={onClose}>취소</button><button type="button" className="plain" disabled={looking} onClick={() => void choose()}>폴더 선택…</button><button type="button" className="go" data-act="use" disabled={!found || looking} onClick={() => void use()}>{looking ? '확인하는 중…' : '사용'}</button></div>
    </Dialog>
  );
}

// ---------- afterwards ----------
export function Manage({ onClose }: { onClose: () => void }) {
  const { site, compared, job } = usePublish(), deck = useStore((s) => s.deck), now = situation(site, deck.id), [web, setWeb] = useState<string | null>(null), [steps, setSteps] = useState<CheckStep[] | 'asking' | null>(null);
  const online = now.online;
  useEffect(() => { if (online) void ask<{ web: { state: string } }>('online').then((r) => setWeb(r.ok ? r.web.state : 'unreachable')); }, [online]);
  if (!site || !now.entry) return null;
  const url = `${site.url}${now.slug}/`, state = compared?.deck === deck ? compared.state : null, when = new Date(now.entry.updated).toLocaleDateString('ko-KR', { dateStyle: 'long' });
  const [mark, kind, text] = !online ? ['–', 'q', '이 Mac에만 있습니다. 아직 공개되지 않았습니다'] : web === null ? ['', '', '웹사이트를 확인하는 중…'] : web === 'live' ? ['✓', '', now.waiting ? '웹사이트에 이전 버전이 표시되고 있습니다' : '웹사이트에 표시되고 있습니다'] : web === 'not-yet' ? ['–', 'q', '웹사이트에 아직 최신 내용이 보이지 않습니다. 몇 분 걸릴 수 있습니다'] : ['–', 'q', '지금은 웹사이트를 확인할 수 없습니다'];
  return (
    <Dialog card label="게시 관리" onClose={onClose}>
      <h3>게시 관리</h3><p className="sub">{now.entry.title}</p>
      {online && <div className="url"><span>{bare(url)}</span><button type="button" className="plain" data-act="copy" onClick={() => void copyText(url, '게시 링크를 복사했습니다')}>복사</button><button type="button" className="plain" onClick={() => openWeb('page', now.slug)}>열기</button></div>}
      <ul className="lines" role="status" data-web={web ?? ''}><li className={kind}>{mark ? <i>{mark}</i> : <i className="spin" />}<span>{text}<small>{when}에 {online ? '게시' : '확정'}{state === 'changed' ? ' · 그 뒤로 발표가 수정되었습니다' : state === 'current' ? ' · 그 뒤로 바뀐 내용이 없습니다' : ''}</small></span></li></ul>
      <details><summary>게시하는 곳: {site.url ? bare(site.url).replace(/\/$/, '') : '아직 연결하지 않음'}</summary>
        <p className="sub" style={{ margin: '6px 0 0', overflowWrap: 'anywhere' }}>아카이브 폴더: {site.dir}</p>
        <div className="res">{steps === 'asking' ? <ul className="lines"><li><i className="spin" /><span>확인하는 중…</span></li></ul> : steps ? <Checked steps={steps} url={site.url} /> : site.connected && <button type="button" className="plain" data-act="check" style={{ marginTop: 8 }} onClick={() => { setSteps('asking'); void ask<{ steps: CheckStep[] }>('check').then((r) => setSteps(r.ok ? r.steps : [{ what: '', state: 'failed', message: '', code: r.errors[0].code }])); }}>연결 확인</button>} <button type="button" className="link" style={{ marginTop: 8 }} onClick={() => usePublish.setState({ card: 'archive' })}>다른 아카이브 선택…</button></div>
      </details>
      <div className="row"><button type="button" className="link left away" data-act="unpublish" disabled={isBusy(job)} onClick={() => usePublish.setState({ card: 'unpublish' })}>게시 취소…</button><button type="button" className="plain" data-act="update" onClick={openPublish}>{online ? '업데이트…' : '게시…'}</button><button type="button" className="go" autoFocus onClick={onClose}>닫기</button></div>
    </Dialog>
  );
}

export function Unpublish({ onClose }: { onClose: () => void }) {
  const { site, job } = usePublish(), deck = useStore((s) => s.deck), now = situation(site, deck.id), [mine, setMine] = useState<number | null>(null), [first] = useState(now), title = first.entry?.title ?? deck.title, slug = first.slug!;
  const run = job && job.id === mine ? job : null, busy = isBusy(run), failed = run?.step === 'failed' ? run.error : null, w = site?.waiting, others = first.online && site && w ? [...w.add, ...w.update].filter((s) => s !== slug).map((s) => site.decks.find((d) => d.slug === s)?.title ?? s) : [];
  useEffect(() => {
    if (!run || !['web', 'done'].includes(run.step)) return;
    onClose(); flash(run.step === 'web' ? '게시를 취소했습니다. 웹사이트에서 사라지기까지 몇 분 걸릴 수 있습니다' : '게시를 취소했습니다', 5000);
  }, [run?.step]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = async () => {
    const r = await ask<{ job: { id: number } }>(now.entry ? 'unpublish' : 'upload', now.entry ? { slug, title, online: now.online } : { slug, title, version: site!.version, kind: 'unpublish', check: true });
    if (r.ok) setMine(r.job.id); else flash('지금은 할 수 없습니다. 잠시 뒤 다시 시도해 주세요', 4000);
  };
  return (
    <Dialog card label="게시 취소" onClose={onClose}>
      <h3>{now.leaving ? `‘${title}’이(가) 아직 웹사이트에 있습니다` : `‘${title}’ 게시를 취소할까요?`}</h3>
      <ul className="bul">{first.online || now.leaving ? <li>웹사이트의 목록과 발표 페이지에서 사라집니다.</li> : <li>이 Mac에 확정해 둔 내용을 지웁니다. 공개된 적은 없습니다.</li>}<li>내 발표 파일은 그대로입니다. 다시 게시하면 같은 주소를 씁니다.</li></ul>
      {others.length > 0 && <div className="box others"><b>함께 공개됩니다</b>{others.map((o) => <div key={o}>{o}</div>)}</div>}
      {failed && <div className="box warn" role="alert"><b>아직 공개되어 있습니다</b>{faultToast[failed.code] ? `${faultToast[failed.code].replace('게시하지 못했습니다', '내리지 못했습니다')}.` : '웹사이트에서 내리지 못했습니다.'} 다시 시도해 주세요.<Tech fault={failed} /></div>}
      {(first.online || now.leaving) && <div className="box warn"><b>완전히 지워진다는 보장은 없습니다</b>이미 공개된 내용은 GitHub의 이전 기록, 검색 엔진, 다른 사람의 사본에 남을 수 있습니다.</div>}
      <div className="row"><button type="button" className="plain" autoFocus disabled={busy} data-act="keep" onClick={onClose}>{failed || now.leaving ? '나중에' : '그대로 두기'}</button><button type="button" className="go danger" disabled={busy} data-act="unpublish-really" onClick={() => void go()}>{busy ? '취소하는 중…' : failed || now.leaving ? '다시 시도' : '게시 취소'}</button></div>
    </Dialog>
  );
}
