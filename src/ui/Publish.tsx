import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Deck } from '../model/types';
import { flash, projectJson } from '../store/persistence';
import {
  ask, comparePublished, copyText, isBusy, openPublish, openWeb, situation, startPublish, suggestAddress, usePublish,
  type Change, type Draft, type Entry, type Fault, type Finding, type Job, type Site,
} from '../store/publish';
import { useStore } from '../store/store';
import { MenuItem } from './controls';
import { Connect, ChooseArchive, Manage, Unpublish, Tech } from './PublishCards';
import { Dialog, PAGES_ON, needsPages } from './PublishDialog';
import './publish.css';

const CATEGORIES = ['Paper', 'Lecture', 'Research', 'Talk'];
export const monthOf = (d: string) => { const [y, m] = d.split('-'); return `${y}년 ${Number(m)}월`; };
export const bare = (url: string) => url.replace(/^https?:\/\//, '');
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

// ---------- the editor: a few lines in the export menu, nothing else ----------
export function PublishItems() {
  const { available, site, job, compared } = usePublish(), deck = useStore((s) => s.deck);
  useEffect(() => { if (available) void comparePublished(); }, [available, deck.id]); // it is there only while the menu is open
  if (!available) return null;
  const now = situation(site, deck.id), state = compared?.deck === deck ? compared.state : null, item = (name: string, label: string) => <MenuItem onClick={openPublish} shortcut={label}>{name}</MenuItem>;
  return (
    <div className="pub-items">
      <div className="menu-sep" />
      {isBusy(job) ? item('웹 게시…', '게시하는 중')
        : now.failed ? item('웹에 다시 게시…', '게시 안 됨')
          : now.online ? (
            <div className="menu-item" onClick={openPublish}><span>웹 게시 업데이트…</span><span className="menu-kbd pub-state">{now.waiting ? '이 Mac에만 있음' : state === 'changed' ? '수정됨' : state === 'current' ? '최신' : ''}</span></div>
          ) : item('웹에 게시…', now.entry ? '이 Mac에만 있음' : '')}
      {now.online && <MenuItem onClick={() => void copyText(`${site!.url}${now.slug}/`, '게시 링크를 복사했습니다')}>게시 링크 복사</MenuItem>}
      {now.entry && <MenuItem onClick={() => usePublish.setState({ card: 'manage' })}>게시 관리…</MenuItem>}
      {now.leaving && !isBusy(job) && <MenuItem onClick={() => usePublish.setState({ card: 'unpublish' })} shortcut="아직 공개됨">게시 취소 마무리…</MenuItem>}
      <MenuItem onClick={() => void copyCommand()}>AI용 명령 복사</MenuItem>
    </div>
  );
}
async function copyCommand() {
  const r = await ask<{ path: string }>('command'), file = (useStore.getState().fileHandle as { nativePath?: string } | null)?.nativePath;
  if (!r.ok) return;
  if (!file) { flash('먼저 발표를 파일로 저장해 주세요. AI는 저장된 파일을 고칩니다', 4000); return; }
  await copyText(`이 발표 파일을 mslides로 읽고 고쳐 줘. 먼저 사용법을 읽어:\n${JSON.stringify(r.path)} docs guide\n파일: ${JSON.stringify(file)}`, 'AI에게 붙여 넣을 안내를 복사했습니다');
}

/** Mounted once. Shows nothing until the menu asks for it. */
export function Publish() {
  const { open, card } = usePublish();
  useEffect(startPublish, []);
  const back = useRef<HTMLElement | null>(null), shown = open || !!card;
  useLayoutEffect(() => {
    if (shown) { back.current = document.activeElement as HTMLElement | null; return; }
    if (back.current?.isConnected) back.current.focus();
    back.current = null;
  }, [shown]);
  const end = () => usePublish.setState({ card: null });
  return (
    <>
      {open && <Window />}
      {card === 'connect' && <Connect onClose={end} />}
      {card === 'archive' && <ChooseArchive onClose={end} />}
      {card === 'manage' && <Manage onClose={end} />}
      {card === 'unpublish' && <Unpublish onClose={end} />}
    </>
  );
}

// ---------- the window: the page as large as possible, and one column beside it ----------
type View = 'page' | 'before' | 'list';
interface Info { category: string; date: string; event: string; tags: string; abstract: string; slug?: string; update?: string; isNew?: boolean }
const infoOf = (e: Entry): Info => ({ category: e.category, date: e.date, event: e.event, tags: e.tags.join(', '), abstract: e.abstract });
const allowedOf = (e: Entry) => e.review.filter((f) => f.level === 'allowed').map((f) => f.id);
/** What visitors get of a deck, to compare two states of it. */
const visible = (d: Deck) => JSON.stringify({ ...d, slides: d.slides.map(({ notes: _notes, ...s }) => s) });
const goTo = (slide?: string) => { usePublish.setState({ open: false }); if (slide) useStore.getState().goToSlide(slide); };

function Window() {
  const { site, job, moved } = usePublish(), deck = useStore((s) => s.deck), now = situation(site, deck.id);
  const [draft, setDraft] = useState<(Draft & { preview: string }) | null>(null), [problem, setProblem] = useState<Fault | null>(null), [busy, setBusy] = useState<string | null>('미리보기를 만드는 중…');
  const [view, setView] = useState<View>('page'), [other, setOther] = useState<string | null>(null), [hash, setHash] = useState(''), [big, setBig] = useState(false), [note, setNote] = useState('');
  const [watching, setWatching] = useState<number | null>(() => (isBusy(job) || (job?.step === 'failed' && job.kind !== 'unpublish' && job.slug === now.slug) ? job!.id : null));
  const [recorded, setRecorded] = useState(now.failed && watching === null); // a failure from before the app was started
  const [info, setInfo] = useState<Info>(() => (now.entry ? infoOf(now.entry) : { category: '', date: thisMonth(), event: '', tags: '', abstract: '' }));
  const [allow, setAllow] = useState<string[]>(() => now.entry ? allowedOf(now.entry) : []);
  const [loaded, setLoaded] = useState(''), made = useRef<Deck | null>(null), turn = useRef(0), first = useRef(true), timer = useRef<ReturnType<typeof setTimeout>>();

  const taken = [...(site?.decks ?? []).map((d) => d.slug), ...(site?.retired ?? []).map((r) => r.slug)];
  const addressOf = (i: Info, s = site) => i.update ?? situation(s, deck.id).slug ?? i.slug ?? suggestAddress(deck.title, i.date, taken);
  async function make(i: Info = info, a: string[] = allow, words = '미리보기를 만드는 중…') {
    clearTimeout(timer.current);
    const mine = ++turn.current, current = useStore.getState().deck, again = made.current === current, s = usePublish.getState().site, is = situation(s, current.id), isNew = !is.entry && !i.update;
    setBusy(words); setProblem(null);
    const r = await ask<{ draft: Draft; preview: string; at: string }>('draft', {
      ...(again ? {} : { text: projectJson() }), file: (useStore.getState().fileHandle as { nativePath?: string } | null)?.nativePath ?? '', allow: a,
      info: { category: i.category || CATEGORIES[1], date: i.date, event: i.event, tags: i.tags, abstract: i.abstract, ...(i.update ? { update: i.update } : {}), ...(i.isNew ? { isNew: true } : {}), ...(isNew && !is.slug ? { slug: addressOf(i, s) } : {}) },
    });
    if (mine !== turn.current) return;
    setBusy(null);
    if (!r.ok) { setProblem(r.errors[0]); return; }
    made.current = current;
    setDraft({ ...r.draft, preview: r.preview });
    if (first.current) { const go = r.draft.review.find((f) => f.level === 'stop' && f.n) ?? r.draft.changes?.find((c) => c.kind !== 'removed'); setHash(go ? `#${go.n}~${go.slide}` : ''); first.current = false; } else setHash(r.at);
  }
  useEffect(() => { if (watching === null && !recorded) void make(); return () => { turn.current++; clearTimeout(timer.current); void ask('close'); }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const change = (part: Partial<Info>, pause = 700) => { const next = { ...info, ...part }; setInfo(next); setNote(''); clearTimeout(timer.current); setBusy('바꾼 내용을 반영하는 중…'); timer.current = setTimeout(() => void make(next, allow, '바꾼 내용을 반영하는 중…'), pause); };
  const decide = (id: string, yes: boolean) => { const next = yes ? [...allow, id] : allow.filter((x) => x !== id); setAllow(next); void make(info, next, '바꾼 내용을 반영하는 중…'); };

  const stale = !!draft && made.current !== deck && visible(made.current!) !== visible(deck);
  const shown = watching !== null && job?.id === watching ? job : recorded && now.entry ? { id: -1, kind: 'upload', slug: now.entry.slug, title: now.entry.title, version: site!.version, step: 'failed', at: 'upload', slow: false, only: false, error: site!.failure ?? { code: site!.upload.state === 'failed' ? site!.upload.failed?.code ?? 'git-failed' : site!.upload.state === 'unknown' ? 'upload-unknown' : site!.upload.state, message: '' } } as Job : null;
  // What was confirmed is not what was seen any more: look again. Nothing was published.
  useEffect(() => { if (shown?.step === 'failed' && shown.at === 'confirm' && ['deck-changed', 'archive-changed', 'draft-changed', 'no-draft', 'blocked'].includes(shown.error!.code)) { setWatching(null); setNote('그사이 내용이 바뀌어 게시하지 않았습니다. 새로 만든 미리보기를 확인해 주세요.'); void make(); } }, [shown?.step]); // eslint-disable-line react-hooks/exhaustive-deps
  const backToPreview = () => { setWatching(null); setRecorded(false); first.current = !draft; void make(); };

  async function start(action: string, input: object) {
    const r = await ask<{ job: Job }>(action, input);
    if (r.ok) { usePublish.setState({ job: r.job }); setRecorded(false); setWatching(r.job.id); setView('page'); setOther(null); } else setProblem(r.errors[0]);
  }
  const side = useRef<HTMLDivElement>(null);
  function ready(): boolean {
    const open = draft!.review.find((f) => f.level === 'stop'), missing = open ? '.find:not(.ok)' : !info.category ? '.cat' : null;
    if (!missing) return true;
    const e = side.current!.querySelector(missing)!;
    e.classList.add(open ? 'need' : 'ask'); e.scrollIntoView({ block: 'nearest' }); e.querySelector('button')?.focus();
    return false;
  }
  const again = (check = false, kind = 'upload') => void start('upload', { version: shown?.version ?? site!.version, slug: shown?.slug ?? now.slug, title: shown?.title ?? deck.title, check, kind });
  const publish = (only = false) => {
    if (!draft || !ready()) return;
    if (!only && !site?.connected) usePublish.setState({ card: 'connect' });
    else if (draft.same && now.waiting && !only) void start('upload', { version: site!.version, slug: draft.slug, title: draft.title, kind: 'upload' });
    else void start('publish', { version: draft.version, text: projectJson(), title: draft.title, only });
  };
  // A place was connected or chosen: the address and what is published there are part of the page, so it is made again.
  const before = useRef(moved);
  useEffect(() => {
    if (moved === before.current) return;
    before.current = moved; first.current = true;
    const next = now.entry ? infoOf(now.entry) : info, allowed = now.entry ? [...new Set([...allow, ...allowedOf(now.entry)])] : allow;
    setInfo(next); setAllow(allowed); setWatching(null); setRecorded(false); setView('page'); setOther(null); setNote('게시할 곳에 맞춰 만든 미리보기입니다. 확인한 뒤 게시해 주세요.');
    void make(next, allowed, '웹 주소를 넣는 중…');
  }, [moved]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => { usePublish.setState({ open: false, card: null }); if (isBusy(job)) flash('닫아도 게시는 계속됩니다', 2600); };
  const updating = now.online, changes = draft?.changes ?? [], compare = updating && !now.waiting && !!site && changes.length > 0;
  const base = shown && !draft ? site?.live : draft?.preview, slug = other ?? draft?.slug ?? now.slug;
  const src = !base ? undefined : view === 'list' ? base : view === 'before' ? `${site!.live}${now.slug}/${hash}` : `${base}${slug}/${other ? '' : hash}`;
  const views: [View, string][] = compare ? [['page', '업데이트 후'], ['before', '지금 공개된 페이지'], ['list', '목록']] : [['page', '발표 페이지'], ['list', '목록']];
  const pick = (v: View) => { setOther(null); setView(v); }, jump = (n: number, id: string, v: View = 'page') => { setOther(null); setView(v); setHash(`#${n}~${id}`); };
  return (
    <Dialog className={big ? 'big' : ''} label={updating ? '웹 게시 업데이트' : '웹에 게시'} onClose={close}>
      <header>
        <h3>{updating ? '웹 게시 업데이트' : '웹에 게시'}</h3>
        <div className="seg mid">{views.map(([v, name]) => <button type="button" key={v} data-v={v} aria-pressed={view === v && !other} onClick={() => pick(v)}>{name}</button>)}</div>
        <div className="r">
          <button type="button" className="tbtn wide-view" aria-pressed={big} aria-label="옆 정보 숨기기" title={big ? '옆 정보 보기' : '옆 정보 숨기고 크게 보기'} onClick={() => setBig(!big)}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M15 5v14" /></svg>
          </button>
          <button type="button" className="tbtn tb-x" title="닫기" aria-label="닫기" data-act="close" onClick={close}>✕</button>
        </div>
      </header>
      <div className="body">
        <See src={src} onLoad={() => setLoaded(src!)} wait={busy ?? (src && loaded !== src && !loaded ? '미리보기를 여는 중…' : null)} soft={!!draft} empty={!!problem && !draft} />
        <div className="side" ref={side}>
          {shown ? <Stage job={shown} site={site} onClose={close} onRetry={() => again()} onCheck={() => again(true)} onPreview={backToPreview} />
            : <Details {...{ draft, problem, busy, info, note, site, now, stale, changes, compare, allow, change, decide, jump, hash, deckTitle: deck.title, address: addressOf(info), onMake: () => void make(), onPublish: publish, onLook: (s: string) => { setOther(s); setView('page'); } }} />}
        </div>
      </div>
    </Dialog>
  );
}

/** The real page, in a frame of its own. Visitors see it on a screen: in a small window it is drawn smaller, not rearranged like on a phone. */
function See({ src, onLoad, wait, soft, empty }: { src?: string; onLoad: () => void; wait: string | null; soft: boolean; empty: boolean }) {
  const box = useRef<HTMLDivElement>(null), [size, setSize] = useState({ w: 1040, h: 600, k: 1 });
  useLayoutEffect(() => {
    const fit = () => { const { clientWidth: w, clientHeight: h } = box.current!, k = Math.min(1, w / 1040); setSize({ w: w / k, h: h / k, k }); };
    fit();
    const o = new ResizeObserver(fit); o.observe(box.current!);
    return () => o.disconnect();
  }, []);
  return (
    <div className="see" ref={box}>
      {src && <iframe title="웹페이지 미리보기" sandbox="allow-scripts allow-same-origin allow-popups" src={src} onLoad={onLoad} style={{ width: size.w, height: size.h, transform: `scale(${size.k})` }} />}
      {wait && <div className={`wait${soft ? ' soft' : ''}`} role="status"><i className="spin" /><span>{wait}</span></div>}
      {empty && !wait && <div className="wait">미리보기가 없습니다</div>}
    </div>
  );
}

const KIND = { changed: '수정', added: '새 슬라이드', moved: '순서 바뀜', removed: '삭제됨' };
const FOUND: Record<string, string> = {
  'local-path': '컴퓨터의 폴더 경로가 있습니다', 'local-link': '다른 사람은 열 수 없는 링크가 있습니다', secret: '비밀번호나 키로 보이는 내용이 있습니다', 'id-number': '주민등록번호로 보이는 숫자가 있습니다',
  email: '이메일 주소', phone: '전화번호', 'student-id': '학번으로 보이는 숫자', 'shared-link': '공유 문서 링크', 'covered-text': '다른 것에 가려진 글', 'covered-picture': '상자로 가린 그림', 'invisible-text': '보이지 않는 글',
};
const placeOf = (f: Finding) => (f.n ? `${f.n}번 슬라이드` : /^a drawing/.test(f.message) ? 'SVG 그림' : '제목이나 소개 글');
/** Why there is no preview, in words for somebody who does not know the command. */
function reason(p: Fault): string {
  const at = p.n ? `${p.n}번 슬라이드의 ` : '';
  return ({
    'missing-image': `${at}그림이 파일에 없습니다. 그림을 다시 넣거나 빈 자리를 지워 주세요.`, 'bad-picture': `${at}그림을 읽을 수 없습니다. PNG나 JPG로 다시 넣어 주세요.`, 'cannot-write': '디스크에 쓸 수 없습니다. 남은 공간을 확인해 주세요.',
    locked: '다른 프로그램이 아카이브를 쓰고 있습니다. 잠시 뒤 다시 시도해 주세요.', 'no-site': '아카이브 폴더를 찾을 수 없습니다. 폴더를 옮겼다면 다시 선택해 주세요.', 'newer-format': '이 아카이브는 더 새로운 MathSlides로 만들었습니다. 앱을 업데이트해 주세요.',
    'bad-slug': '이 주소는 쓸 수 없습니다. 영어 소문자, 숫자, -만 쓸 수 있습니다.', 'slug-taken': '다른 발표가 쓰고 있는 주소입니다.', 'slug-retired': '예전에 게시했던 다른 발표의 주소입니다. 옛 링크가 엉뚱한 발표로 가지 않도록 다른 주소를 써 주세요.',
  } as Record<string, string>)[p.code] ?? '미리보기를 만들지 못했습니다.';
}

interface DetailsProps {
  draft: Draft | null; problem: Fault | null; busy: string | null; info: Info; note: string; site: Site | null; now: ReturnType<typeof situation>; stale: boolean; changes: Change[]; compare: boolean; allow: string[]; hash: string; deckTitle: string; address: string;
  change: (part: Partial<Info>, pause?: number) => void; decide: (id: string, yes: boolean) => void; jump: (n: number, id: string, v?: View) => void; onMake: () => void; onPublish: (only?: boolean) => void; onLook: (slug: string) => void;
}
function Details(p: DetailsProps) {
  const { draft, problem, info, now, site, changes, change, jump } = p, [editing, setEditing] = useState(false), [advanced, setAdvanced] = useState(false);
  const title = draft?.title ?? p.deckTitle, addressBad = !!problem && ['bad-slug', 'slug-taken', 'slug-retired'].includes(problem.code);
  const stops = draft?.review.filter((f) => f.level !== 'review') ?? [], soft = draft?.review.filter((f) => f.level === 'review') ?? [], nothing = !!draft?.same && now.online && !now.waiting;
  const w = draft?.waiting, all = (site?.decks ?? []).filter((d) => d.slug !== draft?.slug), others = [
    ...all.filter((d) => (w ? w.add.includes(d.slug) : site?.connected)).map((d) => ({ slug: d.slug, title: d.title, kind: '새 자료' })), ...all.filter((d) => w?.update.includes(d.slug)).map((d) => ({ slug: d.slug, title: d.title, kind: '수정' })),
    ...(w?.remove ?? []).filter((s) => s !== draft?.slug).map((s) => ({ slug: null, title: s, kind: '게시 취소' }))];
  const form = (
    <>
      <div className="cat">
        <div className="lab" id="pub-cat">분류</div>
        <div className="chips" role="group" aria-labelledby="pub-cat">
          {CATEGORIES.map((c) => <button type="button" key={c} data-cat={c} aria-pressed={c === info.category} onClick={(e) => { e.currentTarget.closest('.cat')!.classList.remove('ask'); change({ category: c }, 0); }}>{c}</button>)}
        </div>
        <p className="err choose">분류를 골라 주세요.</p>
      </div>
      <label>날짜<input type="month" name="date" value={info.date.slice(0, 7)} onChange={(e) => { if (e.target.value) change({ date: e.target.value }); }} /></label>
    </>
  );
  const extra = (
    <>
      <label>행사나 수업<input name="event" value={info.event} placeholder="예: 선형대수 스터디" onChange={(e) => change({ event: e.target.value })} /></label>
      <label>태그<input name="tags" value={info.tags} placeholder="쉼표로 구분" onChange={(e) => change({ tags: e.target.value })} /></label>
      <label>초록<textarea name="abstract" value={info.abstract} onChange={(e) => change({ abstract: e.target.value })} /></label>
    </>
  );
  const twin = problem?.code === 'maybe-update' ? problem.deck : undefined;
  return (
    <>
      <div className="scroll">
        {twin && <div className="find need-answer"><b>같은 제목의 발표가 이미 게시되어 있습니다</b><code>{site?.url ? bare(site.url) : ''}{twin}/</code>
          <button type="button" className="plain" data-act="same-deck" onClick={() => change({ update: twin, category: site?.decks.find((d) => d.slug === twin)?.category ?? info.category }, 0)}>그 발표의 새 버전입니다</button>
          <button type="button" className="plain" data-act="other-deck" onClick={() => change({ isNew: true }, 0)}>다른 발표입니다</button></div>}
        {problem && !twin && !addressBad && <div className="find" role="alert"><b>{reason(problem)}</b>{problem.slide && <button type="button" className="plain" onClick={() => goTo(problem.slide)}>편집기에서 고치기</button>}<Tech fault={problem} /></div>}
        {stops.map((f) => (
          <div className={`find${f.level === 'allowed' ? ' ok' : ''}`} key={f.id} data-find={f.id}>
            {f.level === 'allowed' ? <><b>{placeOf(f)}: 공개하기로 했습니다</b><code>{f.text}</code><button type="button" className="link" data-act="undo" disabled={!!p.busy} onClick={() => p.decide(f.id, false)}>되돌리기</button></>
              : <><b>{placeOf(f)}에 {FOUND[f.code] ?? f.code}</b><code>{f.text}</code>
                {f.slide && <button type="button" className="plain" data-act="fix" onClick={() => { goTo(f.slide); flash(`${f.n}번 슬라이드입니다. 고친 뒤 다시 게시해 주세요`, 4000); }}>편집기에서 고치기</button>}
                <button type="button" className="plain" data-act="allow" disabled={!!p.busy} onClick={() => p.decide(f.id, true)}>공개해도 괜찮습니다</button></>}
          </div>
        ))}
        {p.note && <div className="box" role="status">{p.note}</div>}
        <h4 className="name" style={{ margin: 0 }} title={title}>{title}</h4>
        <p className="where">{site?.url ? `${bare(site.url)}${p.address}/` : '웹 주소는 게시할 때 정합니다'}{site?.url && !now.slug && !info.update && !editing && !addressBad && <> <button type="button" className="link" data-act="address" onClick={() => setEditing(true)}>주소 바꾸기</button></>}</p>
        {!now.slug && !info.update && (editing || addressBad) && <label>주소의 마지막 부분 (게시한 뒤에는 바꿀 수 없습니다)<input name="slug" spellCheck={false} autoComplete="off" defaultValue={p.address} onChange={(e) => { const slug = e.target.value.trim(); if (slug) change({ slug }); }} />{addressBad && <p className="err" role="alert">{reason(problem!)}</p>}</label>}
        {changes.length > 0 && <div className="lab">공개된 뒤 바뀐 슬라이드 {changes.length}장</div>}
        {changes.map((c) => <button type="button" key={`${c.kind}${c.slide}`} className={`ch${p.hash === `#${c.n}~${c.slide}` ? ' on' : ''}`} data-n={c.n} onClick={() => jump(c.n, c.slide, c.kind === 'removed' ? 'before' : 'page')} disabled={c.kind === 'removed' && !p.compare}>
          <img src={`${c.kind === 'removed' ? site!.live : (draft as Draft & { preview: string }).preview}${draft!.slug}/t/${c.n}.webp`} alt="" /><span><b>{c.n}번 · {KIND[c.kind]}</b><span>{c.title}</span></span></button>)}
        {nothing && <div className="box" style={{ marginTop: 16 }}>지금 공개된 페이지와 같습니다. 정보를 바꾸면 업데이트할 수 있습니다.</div>}
        {now.entry || info.update ? <details><summary>{info.category} · {monthOf(info.date)} · 정보 수정</summary>{form}{extra}</details> : <>{form}<details><summary>행사, 태그, 초록 추가</summary>{extra}</details></>}
        {soft.length > 0 && <div className="box soft"><b>공개해도 되는지 봐 주세요</b>{soft.map((f) => <button type="button" className="link" key={f.id} onClick={() => f.n && jump(f.n, f.slide!)}>{placeOf(f)}: {FOUND[f.code] ?? f.code}{f.text ? ` ${f.text}` : ''}</button>)}</div>}
        <p className="tip">발표자 메모와 그림의 잘린 부분은 공개되지 않습니다.</p>
        <p className="tip">그림 속 글자는 자동으로 확인하지 못합니다. 모르는 사람이 봐도 되는지 한 장씩 넘겨 보세요.</p>
      </div>
      <div className="foot">
        {p.stale && !p.busy ? (
          <><div className="box warn" role="alert"><b>미리보기를 만든 뒤 발표가 수정되었습니다</b>바뀐 내용을 확인한 뒤 게시할 수 있습니다.</div><button type="button" className="go" data-act="again" onClick={p.onMake}>다시 미리보기</button></>
        ) : twin && !p.busy ? <button type="button" className="go" disabled>위에서 먼저 골라 주세요</button> : problem && !p.busy ? <button type="button" className="go" data-act="again" onClick={p.onMake}>다시 시도</button> : (
          <>
            {others.length > 0 && draft && !nothing && <div className="box others"><b>함께 공개됩니다</b>{others.map((o) => <div key={o.slug ?? o.title}>{o.title} ({o.kind}) {o.slug && <button type="button" className="link" onClick={() => p.onLook(o.slug!)}>보기</button>}</div>)}</div>}
            <button type="button" className="go" data-act="publish" disabled={!draft || !!p.busy || nothing} onClick={() => p.onPublish()}>{nothing ? '바뀐 내용 없음' : now.online ? '업데이트' : '웹에 게시'}</button>
            {!nothing && !(draft?.same && now.waiting) && <details open={advanced} onToggle={(e) => setAdvanced(e.currentTarget.open)}><summary>고급 옵션</summary><p>웹에는 올리지 않고 게시할 내용만 정해 둡니다. 다음에 게시할 때 함께 올라갑니다.</p><button type="button" className="plain" data-act="only" disabled={!draft || !!p.busy} onClick={() => p.onPublish(true)}>이 Mac에만 확정</button></details>}
          </>
        )}
      </div>
    </>
  );
}

// ---------- what happens after the button ----------
const SAFE = '게시할 내용은 이 Mac에 그대로 있습니다.';
type Row = ['done' | 'bad' | 'ask' | 'now' | '', string, string?];
const MARK = { done: '✓', bad: '!', ask: '?', now: '', '': '' };
interface Trouble { title: string; row: Row; body: ReactNode; go: string; act: 'retry' | 'check' | 'archive'; other?: [string, () => void] }
function troubleOf(job: Job, site: Site | null): Trouble {
  const code = job.error?.code ?? '', unchanged = <p className="say">웹사이트는 바뀌지 않았습니다. {SAFE}</p>, plain = { title: '게시하지 못했습니다', go: '다시 시도', act: 'retry' as const };
  if (job.at === 'confirm') return { ...plain, row: ['bad', '이 Mac에 확정하지 못함', code === 'cannot-write' ? '디스크에 쓸 수 없습니다. 남은 공간을 확인해 주세요' : undefined], body: <p className="say">아무것도 바뀌지 않았습니다.</p> };
  if (code === 'offline') return { ...plain, row: ['bad', '웹에 올리지 못함', '인터넷에 연결되어 있지 않거나 GitHub가 응답하지 않습니다'], body: unchanged };
  if (['upload-unknown', 'late', 'stopped'].includes(code)) return { title: '게시되었는지 아직 모릅니다', row: ['ask', '웹에 올리는 도중 연결이 끊김'], body: <p className="say">{SAFE} 먼저 도착했는지 확인하고, 도착하지 않았을 때만 다시 올립니다.</p>, go: '확인하기', act: 'check' };
  if (code === 'online-changed' || code === 'online-unknown') return { title: '다른 곳에서 올린 내용이 있습니다', row: ['bad', '올리지 않고 멈춤'], body: <><p className="say">이 Mac에서 마지막으로 게시한 뒤 웹사이트가 다른 컴퓨터나 GitHub에서 바뀌었습니다. 그 내용을 지우지 않으려고 멈췄습니다.</p><p className="say">{SAFE}</p><p className="say"><b>다른 컴퓨터에서 게시했다면</b> 그곳의 아카이브 폴더를 이 Mac으로 가져와 선택한 뒤 다시 게시해 주세요.</p></>, go: '아카이브 폴더 선택…', act: 'archive', other: ['웹사이트 보기', () => openWeb('site')] };
  if (code === 'server-refused') return { title: 'GitHub가 받지 않았습니다', row: ['bad', '웹에 올리지 못함', '저장소의 규칙이 업로드를 막고 있습니다'], body: <>{unchanged}<p className="say">저장소의 Settings → Rules와 Branches에서 <b>main</b> 브랜치를 막는 규칙을 확인한 뒤 다시 시도해 주세요.</p></>, go: '다시 시도', act: 'retry', ...(site?.github ? { other: ['저장소 설정 열기', () => openWeb('rules')] as [string, () => void] } : {}) };
  if (code === 'no-access') return { ...plain, row: ['bad', '웹에 올리지 못함', 'GitHub에 로그인되어 있지 않거나 이 저장소에 올릴 권한이 없습니다'], body: <>{unchanged}<p className="say">터미널에서 <b className="mono">gh auth login</b>으로 로그인한 뒤 다시 시도해 주세요.</p></>, other: ['로그인 명령 복사', () => void copyText('gh auth login', '명령을 복사했습니다')] };
  if (code === 'no-git') return { ...plain, row: ['bad', '웹에 올리지 못함', 'git이 설치되어 있지 않습니다'], body: <>{unchanged}<p className="say">터미널에서 <b className="mono">xcode-select --install</b>을 실행해 설치한 뒤 다시 시도해 주세요.</p></>, other: ['설치 명령 복사', () => void copyText('xcode-select --install', '명령을 복사했습니다')] };
  if (code === 'not-found') return { ...plain, row: ['bad', '웹에 올리지 못함', '저장소를 찾을 수 없습니다'], body: <>{unchanged}<p className="say">저장소의 이름이 바뀌었거나 지워졌는지 확인해 주세요.</p></> };
  if (code === 'not-this-site') return { ...plain, row: ['bad', '올리지 않고 멈춤', '저장소에 이 아카이브가 아닌 다른 내용이 있습니다'], body: unchanged };
  if (code === 'uploading') return { ...plain, row: ['bad', '웹에 올리지 못함', '다른 곳에서 이 아카이브를 올리는 중입니다'], body: <p className="say">{SAFE} 잠시 뒤 다시 시도해 주세요.</p> };
  return { ...plain, row: ['bad', '웹에 올리지 못함'], body: <p className="say">{SAFE}</p> };
}
function Stage({ job, site, onClose, onRetry, onCheck, onPreview }: { job: Job; site: Site | null; onClose: () => void; onRetry: () => void; onCheck: () => void; onPreview: () => void }) {
  const url = site?.url ? `${site.url}${job.slug}/` : '', confirmed: Row = ['done', '이 Mac에 확정'], web: Row = ['', '웹사이트에 표시'], failed = job.step === 'failed' ? troubleOf(job, site) : null;
  const wording = { confirm: '게시하는 중…', look: '확인하는 중…', upload: '게시하는 중…', web: '게시했습니다', done: job.only ? '이 Mac에 확정했습니다' : '게시했습니다', failed: failed?.title };
  const rows: Row[] = failed ? (job.at === 'confirm' ? [failed.row, ['', '웹에 올리기'], web] : [confirmed, failed.row, web])
    : job.step === 'confirm' ? [['now', '이 Mac에 확정'], ['', '웹에 올리기'], web] : job.step === 'upload' ? [confirmed, ['now', '웹에 올리기'], web] : job.step === 'look' ? [confirmed, ['now', '도착했는지 확인'], web]
      : job.only ? [confirmed, ['', '웹에 올리기'], web] : [confirmed, ['done', '웹에 올림'], job.step === 'done' ? ['done', '웹사이트에 표시됨'] : ['now', '웹사이트에 표시', job.slow ? `아직 이전 내용이 보입니다. ${needsPages(site?.github) ? `이 저장소에서 처음 게시했다면 GitHub의 ${PAGES_ON} 이미 켰다면 더 기다려 주세요.` : '보통은 더 기다리면 해결됩니다.'} 다시 올릴 필요는 없습니다.` : '새 내용이 보이기까지 몇 분 걸릴 수 있습니다. 창을 닫아도 됩니다.']];
  const end = (name: string, className = 'also') => <button type="button" className={className} data-act="end" onClick={onClose}>{name}</button>;
  const pressed = () => { if (failed!.act === 'archive') usePublish.setState({ card: 'archive' }); else if (failed!.act === 'check') onCheck(); else if (job.at === 'confirm') onPreview(); else onRetry(); };
  return (
    <>
      <div className="scroll" role="status" data-step={job.step} data-code={job.error?.code}>
        <h4 className="name" style={{ margin: 0 }}>{wording[job.step]}</h4>
        <ul className="steps">{rows.map(([k, name, sub]) => <li className={k} key={name}><i>{MARK[k]}</i><span>{name}{sub && <small>{sub}</small>}</span></li>)}</ul>
        {failed?.body}
        {failed && job.error?.message && <Tech fault={job.error} />}
        {isBusy(job) && <p className="say" style={{ color: 'var(--muted)' }}>창을 닫고 편집을 계속해도 됩니다.</p>}
        {job.step === 'done' && job.only && <p className="say">아직 아무에게도 공개되지 않았습니다. 다음에 무엇이든 게시하면 함께 올라갑니다.</p>}
        {(job.step === 'web' || (job.step === 'done' && !job.only)) && url && <div className="url"><span>{bare(url)}</span><button type="button" className="plain" data-act="copy" onClick={() => void copyText(url, '게시 링크를 복사했습니다')}>복사</button></div>}
      </div>
      <div className="foot">
        {failed ? <><button type="button" className="go" data-act="retry" onClick={pressed}>{failed.go}</button>{failed.other && <button type="button" className="also" onClick={failed.other[1]}>{failed.other[0]}</button>}<button type="button" className="also" data-act="preview" onClick={onPreview}>미리보기로 돌아가기</button>{end('나중에')}</>
          : job.only && job.step === 'done' ? <><button type="button" className="go" data-act="now" onClick={() => (site?.connected ? onRetry() : usePublish.setState({ card: 'connect' }))}>지금 웹에 게시</button>{end('닫기')}</>
            : job.step === 'done' ? <><button type="button" className="go" data-act="visit" onClick={() => openWeb('page', job.slug)}>웹에서 보기</button>{end('완료')}</>
              : job.step === 'web' ? end('완료', 'go') : end('닫기')}
      </div>
    </>
  );
}
