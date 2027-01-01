import { create } from 'zustand';
import type { Deck } from '../model/types';
import { flash, projectJson } from './persistence';
import { useStore } from './store';

/**
 * What the app knows about publishing. The work is done by `mslides` (electron/publish.cjs); here is only what the menu and the window show.
 * Nothing of this is written into the presentation.
 */
export type Step = 'confirm' | 'look' | 'upload' | 'web' | 'done' | 'failed';
export interface Fault { code: string; message: string; fix?: string; n?: number; slide?: string; deck?: string }
export interface Job { id: number; kind: 'publish' | 'upload' | 'unpublish' | 'look'; slug: string; title: string; version: string | null; step: Step; at: Step | null; slow: boolean; only: boolean; error: Fault | null }
export interface Finding { level: 'stop' | 'allowed' | 'review'; code: string; id: string; slide?: string; n?: number; message: string; text?: string }
export interface Change { kind: 'added' | 'changed' | 'moved' | 'removed'; slide: string; n: number; title: string }
export interface Waiting { add: string[]; update: string[]; remove: string[] }
export interface Entry { slug: string; deckId?: string; title: string; ownTitle?: boolean; date: string; category: string; tags: string[]; event: string; abstract: string; slides: number; updated: string; review: Finding[] }
export interface Site { failure: { code: string; message: string } | null; dir: string; title: string; url: string; connected: boolean; github: string | null; decks: Entry[]; retired: { slug: string; deckId?: string }[]; version: string; upload: { state: string; failed?: { code: string } }; waiting: Waiting | null; live: string }
export interface Draft { version: string; slug: string; title: string; slides: number; updated: boolean; changes: Change[] | null; same?: boolean; review: Finding[]; blocked: number; waiting: Waiting | null }
export type Answer<T = object> = ({ ok: true } & T) | { ok: false; errors: Fault[] };
export type Card = 'connect' | 'archive' | 'manage' | 'unpublish';

interface PublishState {
  available: boolean; site: Site | null; job: Job | null;
  /** Whether the presentation differs from what is published, for one state of it. */
  compared: { deck: Deck; state: string } | null;
  open: boolean; card: Card | null;
  /** Counts how often a place was connected or chosen: a preview from before does not belong to it. */
  moved: number;
}
export const usePublish = create<PublishState>(() => ({ available: false, site: null, job: null, compared: null, open: false, card: null, moved: 0 }));
export const ask = <T = object>(action: string, input?: object): Promise<Answer<T>> => window.native!.publish!(action, input);
export const isBusy = (job: Job | null) => !!job && !['web', 'done', 'failed'].includes(job.step);

/** What is published of this presentation: nothing, only confirmed on this Mac, or online. `failed`: the last upload of it did not work. */
export function situation(site: Site | null, deckId: string | undefined) {
  const entry = site?.decks.find((d) => !!deckId && d.deckId === deckId) ?? null, w = site?.waiting ?? null, failed = !!site?.failure || !!site && ['failed', 'unknown', 'online-changed', 'online-unknown'].includes(site.upload.state);
  if (!site || !entry) {
    const gone = site?.retired.find((r) => !!deckId && r.deckId === deckId)?.slug;
    return { entry: null, slug: gone, online: false, waiting: false, failed: false, leaving: !!gone && !!w?.remove.includes(gone) };
  }
  const online = !!w && !w.add.includes(entry.slug), waiting = !online || !!w?.update.includes(entry.slug);
  return { entry, slug: entry.slug, online, waiting, failed: waiting && failed, leaving: false };
}

export async function refreshPublish() {
  const r = await ask<{ available: boolean; site: Site | null; job: Job | null }>('overview');
  if (r.ok) usePublish.setState({ available: r.available, site: r.site, job: r.job ?? null });
}
let comparing: Promise<void> | null = null;
/** For the word in the menu. What is not visible to visitors, like speaker notes, is no change. */
export async function comparePublished() {
  await refreshPublish();
  while (comparing) await comparing; // perhaps of the presentation that was open before
  const { deck } = useStore.getState(), { site, compared, job } = usePublish.getState();
  if (compared?.deck === deck || isBusy(job) || !situation(site, deck.id).entry) return;
  comparing = ask<{ state: string }>('status', { text: projectJson() }).then((r) => { usePublish.setState({ compared: { deck, state: r.ok ? r.state : 'unknown' } }); }).finally(() => { comparing = null; });
  await comparing;
}

const short = (s: string) => (s.length > 24 ? `${s.slice(0, 24)}…` : s);
export const copyText = (text: string, said: string) => navigator.clipboard.writeText(text).then(() => flash(said, 2400), () => flash('복사하지 못했습니다', 2400));
export const openWeb = (what: 'page' | 'site' | 'rules' | 'new-repository', slug?: string) => void ask('open', { what, slug });
export const openPublish = () => { document.querySelectorAll('.toast').forEach((t) => t.remove()); /* it would lie over the preview */ useStore.getState().stopEditing(); usePublish.setState({ open: true, card: null }); };
export const faultToast: Record<string, string> = {
  offline: '인터넷이 끊겨 게시하지 못했습니다', 'upload-unknown': '게시되었는지 확인이 필요합니다', 'online-changed': '웹사이트가 다른 곳에서 바뀌어 게시를 멈췄습니다', 'online-unknown': '웹사이트가 다른 곳에서 바뀌어 게시를 멈췄습니다',
  'server-refused': 'GitHub가 받지 않아 게시하지 못했습니다', 'no-access': 'GitHub에 로그인되어 있지 않아 게시하지 못했습니다',
};

let started = false;
/** Once, when the app starts. Without an archive this starts no process. */
export function startPublish() {
  if (started || !window.native?.publish) return;
  started = true;
  window.native.onPublishJob?.((job) => {
    const { job: was, open, card } = usePublish.getState();
    if (was && was.id > job.id) return;
    usePublish.setState({ job });
    if (job.step === 'web' || job.step === 'done' || job.step === 'failed') { usePublish.setState({ compared: null }); void refreshPublish(); }
    if (open || (card === 'unpublish' && job.kind === 'unpublish') || (was?.id === job.id && was.step === job.step)) return; // the window says it
    const name = `‘${short(job.title)}’`;
    if (job.kind === 'unpublish') {
      if (job.step === 'web' || (job.step === 'done' && was?.step !== 'web')) flash(`${name} 게시를 취소했습니다${job.step === 'web' ? '. 웹사이트에서 사라지기까지 몇 분 걸릴 수 있습니다' : ''}`, 5000);
      else if (job.step === 'failed') flash('게시를 취소하지 못했습니다. 아직 공개되어 있습니다', 7000, { label: '보기', run: () => usePublish.setState({ card: 'unpublish' }) });
    } else if (job.step === 'done' && !job.only) flash(`${name} 웹사이트에 표시되었습니다`, 7000, { label: '보기', run: () => openWeb('page', job.slug) });
    else if (job.step === 'failed') flash(faultToast[job.error?.code ?? ''] ?? '게시하지 못했습니다', 7000, { label: '보기', run: openPublish });
  });
  void refreshPublish().then(() => { if (usePublish.getState().site) void ask('resume'); });
}

/** An address from the Latin words of the title. Other titles get a plain one, which can be changed before the first publication. */
export function suggestAddress(title: string, date: string, taken: string[]): string {
  const latin = title.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f'’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), others = /[^\p{Script=Latin}\p{N}\p{P}\p{S}\s\p{M}]/u.test(title);
  const base = latin && (!others || latin.replace(/[^a-z]/g, '').length >= 4) && !/^(ui|r|fonts|assets|index|search|site|t|404)$/.test(latin) ? latin.slice(0, 54).replace(/-[^-]*$/, (rest) => (latin.length > 54 ? '' : rest)) : `slides-${date.slice(0, 7)}`;
  for (let i = 1; ; i++) { const s = i > 1 ? `${base}-${i}` : base; if (!taken.includes(s)) return s; }
}
