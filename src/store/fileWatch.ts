import { create } from 'zustand';
import type { Asset, Deck } from '../model/types';
import { uid } from '../model/defaults';
import { useStore } from './store';
import { canRead, content, hasPath, look, read, sameStamp, shaOf, write, type Disk, type Stamp } from './fileDisk';
import { keepWork, type Side } from './keptWork';
import { flash, loadedFile, parseProject, projectJson, rememberFile, saveProject, saveWorking } from './persistence';

/**
 * The presentation and its .mslides file can be changed by two sides: here, and by another program (`mslides`, an AI, a sync service,
 * a second MathSlides). Nothing is merged and nothing is replaced silently:
 *   - only the file changed        → a notice offers to load it
 *   - both changed, and one saves  → the user chooses (FileConflict); the side that is not chosen is kept
 * In ordinary work the file is what we last read or wrote, and nothing of this is ever seen.
 */

/** The version of the file this presentation is based on. `file` = its content; `mine` = the same
 * after the app fitted boxes by itself (byItself), which is not the work of the user. */
export interface Known { sha: string; stamp: Stamp; file: string; mine: string }
type Notice = 'changed' | 'broken' | 'missing' | 'locked' | null;
/** Another program holds the lock of the file: which file, the name of its lock, how often in a row, and what the user wanted. */
export interface Locked { name: string; lock: string; times: number; saveAs: boolean }
export interface Conflict { disk: Disk; readable: boolean; mine: boolean }

export const useFileState = create<{ notice: Notice; locked?: Locked; conflict: Conflict | null; /** the window with the kept work */ list: boolean }>(() => ({ notice: null, conflict: null, list: false }));

let known: Known | null = null;
let watched: any = null; // the handle that `known` is about
let seen: Stamp | null = null; // the last look that has been dealt with
let clean: Deck | null = null; // the presentation object that equals the file; later ones are compared by content
let suspect = ''; // a version that could not be read, or 'missing'
let told = false; // that the file is missing
let since = 0; // … first seen then
const PATIENCE = 1000; // other programs may write a file in pieces, or remove it first: only what stays like that is reported
/** True once the same thing has been wrong for a while. */
const lasts = (what: string) => { if (suspect !== what) { suspect = what; since = Date.now(); } return Date.now() - since >= PATIENCE; };
let working = 0; // our own reading and writing: the watcher keeps out
let round = 0; // changes when the file or the presentation is replaced: a look that began before does not count any more

const fingerprint = (deck: Deck) => shaOf(content(deck));
const usedAssets = (deck: Deck) => new Set(deck.slides.flatMap((s) => s.elements.flatMap((e) => (e.type === 'image' ? [e.assetId] : []))));
const sameAssets = (deck: Deck, a: Record<string, Asset>, b: Record<string, Asset>) => [...usedAssets(deck)].every((id) => a[id]?.dataUrl === b[id]?.dataUrl);

/** Is there work here that the file does not have? */
async function hasOwnWork(): Promise<boolean> {
  const { deck } = useStore.getState();
  return !!known && deck !== clean && (await fingerprint(deck)) !== known.mine;
}
/** The file as a presentation, or null when it is not one (any more). */
function parsed(text: string) { try { return parseProject(text); } catch { return null; } }
/** Another program wrote the very content we have (or only touched the file): no reason to say anything. */
function sameAs(deck: Deck, disk: Disk) {
  const theirs = parsed(disk.text), { assets } = useStore.getState();
  return !!theirs && theirs.deck.id === deck.id && content(theirs.deck) === content(deck) && sameAssets(deck, theirs.assets, assets);
}

/** The file was only written in another way or touched: its content is still what we know. */
async function sameAsKnown(disk: Disk) {
  const theirs = parsed(disk.text), { deck, assets } = useStore.getState(), k = known;
  return !!theirs && !!k && theirs.deck.id === deck.id && sameAssets(theirs.deck, theirs.assets, assets) && (await fingerprint(theirs.deck)) === k.file;
}

/** From now on the presentation belongs to this version of this file (null = not known, or no file). Call it after the store has both. */
export async function follow(handle: any, version: { sha: string; stamp: Stamp } | null, saved?: Deck) {
  const mineIs = saved ?? useStore.getState().deck;
  round++;
  watched = handle; clean = mineIs; suspect = ''; seen = version?.stamp ?? null;
  known = version ? { sha: version.sha, stamp: version.stamp, file: '', mine: '' } : null;
  useFileState.setState({ notice: null, conflict: null });
  const k = known;
  if (k) { const f = await fingerprint(mineIs); k.file = f; k.mine ||= f; }
  if (watched === handle && known === k) await rememberFile(handle, useStore.getState().deck.id, k ?? undefined);
}
/** After a restart: what is remembered about the file (nothing, if the version before this one remembered it). */
export async function followRestored(handle: any, was: Known | undefined) {
  round++;
  watched = handle; known = was ?? null; seen = was?.stamp ?? null; suspect = '';
  const { deck } = useStore.getState();
  clean = was && (await fingerprint(deck)) === was.mine ? deck : null;
}

/** Runs something that changes the presentation by itself (measuring, widening a box for its equation): what equaled the file still does. */
export function byItself(change: () => void) {
  const before = useStore.getState().deck;
  change();
  const after = useStore.getState().deck;
  if (before === after || before !== clean || !known) return;
  clean = after;
  const k = known;
  void fingerprint(after).then((mine) => { if (known === k && clean === after) { k.mine = mine; return rememberFile(watched, after.id, k); } });
}

/** Looks whether the file is still the one we know. Cheap while nothing happened: only date and size are read. */
export async function checkFile() {
  const handle = useStore.getState().fileHandle, at = round;
  if (working || !handle || handle !== watched || !known || !canRead(handle) || useFileState.getState().conflict) return;
  const stale = () => working > 0 || round !== at;
  const now = await look(handle);
  if (stale()) return;
  if (now.state === 'missing') {
    if (lasts('missing') && !told) { told = true; useFileState.setState({ notice: 'missing' }); }
    seen = null;
    return;
  }
  told = false;
  if (suspect === 'missing') suspect = '';
  if (now.state === 'unknown') return; // no permission yet (after a restart), or in use: the save will find out
  if (sameStamp(now.stamp, seen ?? undefined)) return;
  const disk = await read(handle);
  if (stale() || disk.state !== 'there') return;
  const { deck } = useStore.getState();
  const still = disk.sha === known.sha || await sameAsKnown(disk);
  if (stale()) return;
  if (still || sameAs(deck, disk)) {
    const now = still ? '' : await fingerprint(deck);
    if (stale()) return;
    if (!still) clean = deck;
    known = { sha: disk.sha, stamp: disk.stamp, file: now || known.file, mine: now || known.mine }; seen = disk.stamp; suspect = '';
    useFileState.setState((s) => (s.notice === 'locked' ? s : { notice: null })); // still not saved
    await rememberFile(handle, deck.id, known);
    return;
  }
  const readable = !!parsed(disk.text);
  if (!readable && !lasts(disk.sha)) return;
  suspect = ''; seen = disk.stamp;
  useFileState.setState({ notice: readable ? 'changed' : 'broken' });
}

const EVERY = 2000;
export function startFileWatch() {
  // New, Open and "Save As" replace the file: what was said about the old one is over.
  useStore.subscribe((s, p) => { if (s.fileHandle !== p.fileHandle && s.fileHandle !== watched) { round++; known = null; watched = null; useFileState.setState({ notice: null, conflict: null }); } });
  // … and so is a save that did not work, when another presentation takes the place.
  useStore.subscribe((s, p) => { if (s.deck.id !== p.deck.id && useFileState.getState().notice === 'locked') useFileState.setState({ notice: null }); });
  const now = () => { if (!document.hidden) void checkFile(); };
  window.addEventListener('focus', now);
  document.addEventListener('visibilitychange', now);
  setInterval(now, EVERY);
  now();
  // A file of the file dialog may be read again after a restart as soon as the user does something here (the app does not ask; a browser would).
  const h = useStore.getState().fileHandle;
  if (window.native && typeof h?.requestPermission === 'function') {
    const events = ['pointerup', 'keydown'] as const;
    const wake = () => { events.forEach((e) => window.removeEventListener(e, wake, true)); if (useStore.getState().fileHandle === h) void Promise.resolve(h.requestPermission({ mode: 'read' })).then(checkFile).catch(() => {}); };
    events.forEach((e) => window.addEventListener(e, wake, true));
  }
}

async function busy<T>(fn: () => Promise<T>): Promise<T> { working++; try { return await fn(); } finally { working--; round++; } }
/** Nothing is replaced unless this worked. False = it did not, and the user has been told; the choice stays open. */
async function keep(deck: Deck, assets: Record<string, Asset>, side: Side, stopped: string): Promise<boolean> {
  try { await keepWork(deck, assets, side); return true; } catch (e) {
    console.warn('the copy cannot be kept', e);
    flash(`${side === 'mine' ? '내 작업을' : '파일의 이전 내용을'} 보관하지 못해 ${stopped} 멈췄습니다. 디스크 공간을 확인해 주세요`, 6000);
    return false;
  }
}
const ask = async (disk: Disk) => useFileState.setState({ conflict: { disk, readable: !!parsed(disk.text), mine: await hasOwnWork() } });

/**
 * Saves into the file that belongs to the presentation. 'done': written, or the user is asked now. 'elsewhere': the file is gone or
 * cannot be written, a place has to be chosen.
 */
export function saveToFile(handle: any): Promise<'done' | 'elsewhere'> {
  return busy(async () => {
    const { deck } = useStore.getState(), text = projectJson();
    if (handle !== watched) { known = null; watched = handle; }
    let expected = known?.sha, kept = false;
    if (!expected) { // the version of the app before this one has not noted which version of the file it had
      const disk = await read(handle);
      if (disk.state === 'there') {
        if (!sameAs(deck, disk)) {
          const old = parsed(disk.text);
          if (!old) { await ask(disk); return 'done'; }
          if (!await keep(old.deck, old.assets, 'file', '저장을')) return 'done';
          kept = true;
        }
        expected = disk.sha;
      } else { missing(disk.state); return 'elsewhere'; }
    }
    let r = await write(handle, text, expected);
    if (r.state === 'changed') { const disk = await read(handle); if (disk.state === 'there' && await sameAsKnown(disk)) r = await write(handle, text, disk.sha); }
    if (r.state === 'written') {
      await follow(handle, r, deck);
      flash(kept ? `저장됨 — ${handle.name}. 파일의 이전 내용은 ∑ 메뉴에 보관했습니다` : `저장됨 — ${handle.name}`, kept ? 4000 : undefined);
      return 'done';
    }
    if (r.state === 'locked') { lockedOut(handle.name, r.lock); return 'done'; }
    if (r.state === 'changed') {
      const disk = await read(handle);
      if (disk.state === 'there') {
        if (sameAs(deck, disk)) { await follow(handle, disk, deck); flash('저장됨 — ' + handle.name); } else await ask(disk);
        return 'done';
      }
      missing(disk.state);
      return 'elsewhere';
    }
    console.warn('the file cannot be saved', r);
    missing(r.state);
    return 'elsewhere';
  });
}
/** Nothing was saved and nothing is lost: says why, and offers to try again or to save elsewhere (FileConflict). */
export function lockedOut(name: string, lock: string, saveAs = false) {
  const { notice, locked } = useFileState.getState();
  useFileState.setState({ notice: 'locked', locked: { name, lock, saveAs, times: notice === 'locked' && locked?.name === name ? locked.times + 1 : 1 } });
}
/** The presentation belongs to a file that is known by a handle without a path (chosen in the dialog of 1.5.0 or before). The user has now
 * shown where a file is: is it that one? If that cannot be found out, a file of the same name counts as it, so that nothing is replaced unasked. */
export async function sameAsHandle(old: any, name: string, sha: string | null | undefined) {
  if (!sha || !canRead(old) || hasPath(old) || String(old.name).normalize().toLowerCase() !== name.normalize().toLowerCase()) return false;
  const disk = await read(old);
  return disk.state !== 'there' || disk.sha === sha;
}
/** The file stays the same and what we know about it, too; only from now on it is known by its path. */
export async function nowKnownAs(handle: any) {
  if (useStore.getState().fileHandle !== watched) known = null;
  watched = handle; round++;
  useStore.setState({ fileHandle: handle });
  await rememberFile(handle, useStore.getState().deck.id, known ?? undefined);
}
const missing = (state: string) => flash(state === 'missing' ? '파일이 삭제되었거나 옮겨졌습니다. 저장할 위치를 골라 주세요' : '파일에 저장할 수 없습니다. 다른 위치를 골라 주세요', 5000);

/** Pictures of the file that have the id of another picture here get an id of their own, so both presentations keep theirs. */
export function apart(deck: Deck, assets: Record<string, Asset>, others: Record<string, Asset>): { deck: Deck; assets: Record<string, Asset> } {
  const clash = Object.keys(assets).filter((id) => others[id] && others[id].dataUrl !== assets[id].dataUrl);
  if (!clash.length) return { deck, assets };
  const to = new Map(clash.map((id) => [id, uid()]));
  return {
    deck: { ...deck, slides: deck.slides.map((s) => ({ ...s, elements: s.elements.map((e) => (e.type === 'image' && to.has(e.assetId) ? { ...e, assetId: to.get(e.assetId)! } : e)) })) },
    assets: Object.fromEntries(Object.values(assets).map((a) => { const id = to.get(a.id) ?? a.id; return [id, { ...a, id }]; })),
  };
}

/**
 * Takes over what is in the file. It is one undo step, the slide stays the current one, and work that the file does not have is also
 * kept as a presentation of its own (∑ menu), where it survives a restart.
 */
export function loadFile(): Promise<void> {
  return busy(async () => {
    const handle = useStore.getState().fileHandle, disk = await read(handle);
    if (disk.state !== 'there') { postpone(); flash('파일을 읽을 수 없습니다', 4000); return; }
    const file = parsed(disk.text);
    if (!file) { useFileState.setState({ notice: 'broken', conflict: null }); flash('파일 내용이 올바르지 않아 불러올 수 없습니다', 4000); return; }
    useStore.getState().stopEditing(); useStore.getState().exitCrop();
    // Kept first, replaced afterwards, and an edit made in between is kept as well: the window closes when all of it is done.
    let own = false;
    for (;;) {
      const before = useStore.getState();
      own = await hasOwnWork();
      if (own && !await keep(before.deck, before.assets, 'mine', '불러오기를')) return;
      if (useStore.getState().deck !== before.deck) continue;
      loadedFile(file, before);
      break;
    }
    await follow(handle, disk);
    await saveWorking().catch((e) => console.warn('autosave', e));
    flash(own ? '파일 내용을 불러왔습니다. 내 작업은 ∑ 메뉴에 보관했습니다' : '파일 내용을 불러왔습니다', own ? 4000 : 1600);
  });
}

/** Saves over the version of the file the user was asked about; that version is kept. */
export function overwriteFile(): Promise<void> {
  return busy(async () => {
    const { conflict } = useFileState.getState(), { fileHandle: handle, deck } = useStore.getState();
    if (!conflict || !handle) return;
    const old = hasPath(handle) ? null : parsed(conflict.disk.text);
    if (!hasPath(handle) && !old) return; // it could not be kept: the window does not offer it
    if (old && !await keep(old.deck, old.assets, 'file', '덮어쓰기를')) return; // before anything is replaced
    const r = await write(handle, projectJson(), conflict.disk.sha, true);
    if (r.state === 'changed') { const disk = await read(handle); if (disk.state === 'there') { await ask(disk); flash('그사이 파일이 또 수정되었습니다. 다시 골라 주세요', 4000); return; } }
    if (r.state === 'locked') { flash('다른 프로그램이 이 파일을 저장하고 있습니다. 아무것도 바꾸지 않았습니다. 잠시 뒤 다시 눌러 주세요', 6000); return; }
    if (r.state === 'unknown') { console.warn('the file cannot be saved', r); flash('파일을 백업하고 저장할 수 없어 덮어쓰기를 멈췄습니다. 디스크 공간과 권한을 확인해 주세요', 6000); return; }
    useFileState.setState({ conflict: null });
    if (r.state !== 'written') { missing(r.state); return; }
    await follow(handle, r, deck);
    flash(r.backup ? `저장됨 — 파일의 이전 내용은 ${r.backup}에 있습니다` : '저장됨 — 파일의 이전 내용은 ∑ 메뉴에 보관했습니다', 5000);
  });
}
export const canOverwrite = (c: Conflict) => c.readable || hasPath(useStore.getState().fileHandle);

/** The notice: load at once, or choose first when there is own work. */
export async function resolveNotice() {
  if (await hasOwnWork()) { const disk = await read(useStore.getState().fileHandle); if (disk.state === 'there') await ask(disk); } else await loadFile();
}
/** Closes the choice without choosing: the notice stays, the file is still another one. */
export const postpone = () => useFileState.setState(({ conflict }) => ({ conflict: null, notice: conflict ? (conflict.readable ? 'changed' : 'broken') : null }));
export function saveMineElsewhere() { postpone(); return saveProject(true); }

/** The file of the current presentation was opened once more. True = nothing else to do. */
export async function openedAgain(handle: any, disk: Disk): Promise<boolean> {
  const current = useStore.getState().fileHandle;
  if (!current || current !== watched || !known) return false;
  const older = hasPath(handle) && !hasPath(current) && await sameAsHandle(current, handle.name, disk.sha);
  const same = older || handle === current || (handle.nativePath ? handle.nativePath === current.nativePath : !current.nativePath && await handle.isSameEntry?.(current).catch(() => false));
  if (!same) return false;
  if (older) await nowKnownAs(handle);
  if (!await hasOwnWork()) { if (disk.sha !== known.sha) await loadFile(); return true; }
  if (disk.sha !== known.sha) await ask(disk);
  else flash('이미 열려 있는 파일입니다. 저장하지 않은 작업을 그대로 두었습니다', 6000, { label: '파일 내용 불러오기', run: () => void loadFile() });
  return true;
}
