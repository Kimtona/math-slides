import { get, set, del, keys } from 'idb-keyval';
import type { Asset, Deck } from '../model/types';
import { initialDeck, uid } from '../model/defaults';
import { newPresentation } from '../model/layout/slides';
import { plainText } from '../editor/docUtils';
import { useStore } from './store';
import { layoutDeck } from './layout';
import { canRead, diskOf, hasPath, write, type Disk, type NativeFile } from './fileDisk';
import { openedFrom, readKept, wasSaved } from './keptWork';
import { apart, follow, followRestored, lockedOut, nowKnownAs, openedAgain, sameAsHandle, saveToFile, type Known } from './fileWatch';

// Autosave: the deck JSON and each image asset are stored separately in IndexedDB,
// so typing doesn't re-serialize megabytes of image data.
const DECK_KEY = 'deck:v1';
const assetKey = (id: string) => `asset:${id}`;

export function saveAsset(a: Asset) {
  set(assetKey(a.id), a).catch((e) => console.error('asset save failed', e));
}

function referencedAssetIds(deck: Deck) {
  const ids = new Set<string>();
  deck.slides.forEach((s) => s.elements.forEach((e) => e.type === 'image' && ids.add(e.assetId)));
  return ids;
}

const FILE_KEY = 'file:v1';

function isValidDeck(d: unknown): d is Deck {
  const x = d as Deck | undefined;
  return !!x && Array.isArray(x.slides) && x.slides.length > 0 && x.slides.every((sl) => !!sl && typeof sl.id === 'string' && Array.isArray(sl.elements));
}

async function loadAssetsFor(deck: Deck): Promise<Record<string, Asset>> {
  const assets: Record<string, Asset> = {};
  await Promise.all([...referencedAssetIds(deck)].map(async (id) => {
    const a = (await get(assetKey(id))) as Asset | undefined;
    if (a) assets[id] = a;
  }));
  return assets;
}

/**
 * App/renderer startup restores the working presentation from the internal autosave slot — same
 * Deck.id, nothing archived, no new Untitled presentation. Only when there is nothing valid to restore
 * does the fresh deck (created with the store) become the working presentation. The explicit .mslides
 * association (a persisted file handle) is restored when it belongs to the same Deck.id.
 * An unreadable autosave record is kept under a separate key, never discarded.
 */
export async function startSession() {
  try {
    const last = await get(DECK_KEY);
    if (isValidDeck(last)) {
      const deck: Deck = last.id ? last : { ...last, id: uid() };
      useStore.getState().loadDeck(deck, await loadAssetsFor(deck));
      const assoc = (await get(FILE_KEY)) as { handle?: any; nativePath?: string; name?: string; deckId?: string; known?: Known } | undefined;
      if (assoc && assoc.deckId === deck.id) {
        if (assoc.handle) useStore.setState({ fileHandle: assoc.handle });
        else if (assoc.nativePath && window.native?.writeFile) useStore.setState({ fileHandle: nativeFileHandle(assoc.nativePath, assoc.name ?? 'presentation.mslides') });
        await followRestored(useStore.getState().fileHandle, assoc.known);
      }
      return;
    }
    if (last !== undefined) await set(`deck:unreadable:${Date.now()}`, last);
    // Nothing to restore: start a fresh deck now that config.txt is loaded (the store's own initial deck predates it).
    useStore.getState().loadDeck(newPresentation(), {});
    await set(DECK_KEY, useStore.getState().deck);
  } catch (e) {
    console.error('startup restore failed', e);
  }
}

/** A .mslides file known by its path (opened by the OS or chosen in the dialogs of the app). Read and written through the main process: fileDisk.ts. */
export const nativeFileHandle = (path: string, name: string) => ({ kind: 'native', name, nativePath: path });

/** Remember which .mslides file the current presentation belongs to (a File System Access handle, or an OS path). */
export async function rememberFile(handle: any, deckId: string | undefined, known?: Known) {
  try {
    if (!handle || !deckId) return void (await del(FILE_KEY));
    if (handle.nativePath) return void (await set(FILE_KEY, { nativePath: handle.nativePath, name: handle.name, deckId, known }));
    await set(FILE_KEY, { handle, name: handle.name, deckId, known });
  } catch (e) {
    // Not every handle can be stored (e.g. non-native stand-ins); the in-memory association still works.
    console.warn('file handle not persisted', e);
    await del(FILE_KEY).catch(() => {});
  }
}

/** Immediate internal save of the working deck (crash safety at lifecycle switches). */
export const saveWorking = () => set(DECK_KEY, useStore.getState().deck);

let timer: number | undefined;
export function startAutosave() {
  useStore.subscribe((s, prev) => {
    if (s.deck === prev.deck) return;
    if (s.saveState !== 'dirty') useStore.setState({ saveState: 'dirty' });
    clearTimeout(timer);
    timer = window.setTimeout(async () => {
      useStore.setState({ saveState: 'saving' });
      const { deck } = useStore.getState();
      await set(DECK_KEY, deck);
      // Edited while it was being written: that edit has its own timer, and is not saved before that one is done.
      if (useStore.getState().deck === deck) useStore.setState({ saveState: 'saved' });
    }, 500);
  });
  // A reload/quit right after an edit must not lose it to the debounce.
  window.addEventListener('pagehide', () => { clearTimeout(timer); void saveWorking(); });
  // Garbage-collect assets no longer referenced by the deck (or by undo history) once per session.
  setTimeout(async () => {
    const st = useStore.getState();
    const used = referencedAssetIds(st.deck);
    [...st.past, ...st.future].forEach((d) => referencedAssetIds(d).forEach((i) => used.add(i)));
    [...(await loadRecovery()), ...(await legacyArchive())].forEach((a) => referencedAssetIds(a.deck).forEach((i) => used.add(i)));
    for (const k of await keys()) {
      const key = String(k);
      if (key.startsWith('asset:') && !used.has(key.slice(6))) await del(key);
    }
  }, 60_000);
}

// ---------- project files (.mslides) ----------

interface ProjectFile {
  format: 'mathslides';
  version: 1;
  deck: Deck;
  assets: Record<string, Asset>;
}

const FILE_TYPES = [{ description: 'MathSlides presentation', accept: { 'application/json': ['.mslides'] } }];

export function projectJson(deckId?: string): string {
  const { assets } = useStore.getState();
  const deck = deckId ? { ...useStore.getState().deck, id: deckId } : useStore.getState().deck;
  const used = referencedAssetIds(deck);
  const file: ProjectFile = {
    format: 'mathslides', version: 1, deck,
    assets: Object.fromEntries(Object.entries(assets).filter(([id]) => used.has(id))),
  };
  return JSON.stringify(file);
}

/** Default export/save file name from the project title, made valid on macOS and Windows. */
export function safeName(title: string): string {
  const name = title
    .replace(/\s*:\s*/g, ' - ')          // "RLHF: From PPO" → "RLHF - From PPO"
    .replace(/[\\/]+/g, '-')
    .replace(/[*?"<>|\u0000-\u001f]+/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '')      // no leading/trailing dots or spaces
    .slice(0, 180);
  return name || 'presentation';
}

/** Save a Blob: native "Save As" dialog when available, otherwise a download. */
export async function saveBlob(blob: Blob, suggestedName: string, types?: any[]): Promise<boolean> {
  const w = window as any;
  if (w.showSaveFilePicker) {
    try {
      const h = await w.showSaveFilePicker({ suggestedName, types });
      const ws = await h.createWritable();
      await ws.write(blob);
      await ws.close();
      return true;
    } catch (e: any) {
      if (e?.name === 'AbortError') return false;
      console.warn('showSaveFilePicker failed, falling back to download', e);
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = suggestedName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  return true;
}

/** Write permission of a (possibly restored) handle; stand-ins without the permission API count as granted. */
async function ensureWritable(handle: any) {
  if (typeof handle.queryPermission !== 'function') return;
  let p = await handle.queryPermission({ mode: 'readwrite' });
  if (p !== 'granted' && typeof handle.requestPermission === 'function') p = await handle.requestPermission({ mode: 'readwrite' });
  if (p !== 'granted') throw new Error('write permission ' + p);
}

/** Give the current presentation a new identity (Save As): live deck, undo snapshots and the working slot. */
function adoptIdentity(newId: string) {
  useStore.setState((s) => ({
    deck: { ...s.deck, id: newId },
    past: s.past.map((d) => ({ ...d, id: newId })),
    future: s.future.map((d) => ({ ...d, id: newId })),
    gestureBase: s.gestureBase ? { ...s.gestureBase, id: newId } : null,
  }));
}

/**
 * Save writes the current .mslides file (picker only when there is none, or it can't be written);
 * Save As always asks for a file and makes the result an independent presentation with a NEW Deck.id
 * (the original file is not touched). Autosave never writes these files.
 */
let saving: Promise<void> | null = null, choosing = false, again: boolean | null = null;
export function saveProject(saveAs = false): Promise<void> {
  // One save at a time. Asked for while one runs: once more afterwards, because there may be newer edits (not while a place is being chosen).
  if (saving) { if (!choosing) again = saveAs || !!again; return saving; }
  saving = (async () => {
    try { for (let as: boolean | null = saveAs; as !== null; as = again) { again = null; await saveNow(as); } } finally { saving = null; again = null; }
  })();
  return saving;
}

/** No save is running. */
export const idle = () => !saving;

async function saveNow(saveAs: boolean) {
  const st = useStore.getState();
  const w = window as any, native = window.native?.chooseSave ? window.native : null;
  // Without its path a file cannot be locked. Versions up to 1.5.0 knew files of the file dialog like that: the place is asked for once.
  const pathless = !!native && !!st.fileHandle && !hasPath(st.fileHandle);
  if (st.fileHandle && !saveAs && !pathless) {
    try {
      await ensureWritable(st.fileHandle);
      if (canRead(st.fileHandle)) { if (await saveToFile(st.fileHandle) === 'done') return; }
      else {
        const ws = await st.fileHandle.createWritable();
        await ws.write(new Blob([projectJson()], { type: 'application/json' }));
        await ws.close();
        flash('저장됨 — ' + st.fileHandle.name);
        return;
      }
    } catch (e) {
      console.warn('write to handle failed, asking for a file', e);
    }
  }
  if (native) return saveByDialog(saveAs, pathless);
  const newId = saveAs ? uid() : undefined;
  const text = projectJson(newId), saved = useStore.getState().deck, blob = new Blob([text], { type: 'application/json' });
  if (w.showSaveFilePicker) {
    choosing = true;
    try {
      const h = await w.showSaveFilePicker({ suggestedName: safeName(st.deck.title) + '.mslides', types: FILE_TYPES });
      const ws = await h.createWritable();
      await ws.write(blob);
      await ws.close();
      await belongsTo(h, canRead(h) ? await diskOf(await h.getFile()).catch(() => null) : null, saved, newId);
      return;
    } catch (e: any) {
      if (e?.name === 'AbortError') return;
    } finally { choosing = false; }
  }
  await saveBlob(blob, safeName(st.deck.title) + '.mslides');
}

/** `saved` has just been written to a place that the user chose: from now on the presentation belongs to that file. */
async function belongsTo(handle: any, version: Pick<Disk, 'sha' | 'stamp'> | null, saved: Deck, newId?: string) {
  await wasSaved(saved, useStore.getState().assets, handle.name).catch((e) => console.warn('kept work', e));
  const unedited = useStore.getState().deck === saved;
  if (newId) adoptIdentity(newId);
  useStore.setState({ fileHandle: handle });
  await follow(handle, version, unedited ? useStore.getState().deck : saved);
  await saveWorking();
  flash('저장됨 — ' + handle.name);
}

/** The app: asks for a place and saves there under the same rules as into the open file (lock, and only the version that was seen is replaced). */
async function saveByDialog(saveAs: boolean, pathless: boolean) {
  const st = useStore.getState();
  if (pathless && !saveAs) flash('이 파일을 안전하게 저장하려면 위치를 한 번 확인해야 합니다. 같은 파일을 골라 주세요', 6000);
  choosing = true;
  try {
    const place = await window.native!.chooseSave!(pathless && !saveAs ? st.fileHandle.name : safeName(st.deck.title) + '.mslides', st.fileHandle?.nativePath);
    if (!place) return;
    if (place.error) { console.warn('cannot save there', place); flash('이 위치에는 저장할 수 없습니다. 다른 위치나 이름을 골라 주세요', 5000); return; }
    const handle = nativeFileHandle(place.path, place.name);
    // The file of this presentation, whatever way it was chosen: an ordinary save, with everything that protects it.
    if (place.same) { await saveToFile(st.fileHandle); return; }
    if (pathless && await sameAsHandle(st.fileHandle, place.name, place.sha)) { await nowKnownAs(handle); await saveToFile(handle); return; }
    const newId = saveAs ? uid() : undefined, saved = useStore.getState().deck;
    const r = await write(handle, projectJson(newId), place.sha ?? null);
    if (r.state === 'written') await belongsTo(handle, r, saved, newId);
    else if (r.state === 'locked') lockedOut(place.name, r.lock, saveAs);
    else {
      console.warn('the file cannot be saved', r);
      flash(r.state === 'changed' ? '그사이 다른 프로그램이 그 파일을 바꿔 저장하지 않았습니다. 다시 저장해 주세요' : '그 위치에 저장하지 못했습니다. 디스크 공간과 권한을 확인하거나 다른 위치를 골라 주세요', 6000);
    }
  } finally { choosing = false; }
}

export async function openProject() {
  if (window.native?.chooseOpen) {
    const file = await window.native.chooseOpen();
    if (file) await openNativeFile(file);
    return;
  }
  const w = window as any;
  let file: File | null = null;
  let handle: any = null;
  if (w.showOpenFilePicker) {
    try {
      [handle] = await w.showOpenFilePicker({ types: FILE_TYPES });
      file = await handle.getFile();
    } catch (e: any) {
      if (e?.name === 'AbortError') return;
    }
  }
  if (!file) {
    file = await new Promise<File | null>((res) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.mslides,application/json';
      input.onchange = () => res(input.files?.[0] ?? null);
      input.click();
    });
  }
  if (!file) return;
  try {
    const disk = await diskOf(file);
    await openFromText(disk.text, handle, disk);
  } catch (e) {
    alert('파일을 열 수 없습니다: ' + (e as Error).message);
  }
}

/**
 * The one Open path (in-app 열기… and files opened by the OS): validates the file, keeps meaningful current work in the recovery slot,
 * keeps the file's Deck.id, and makes the file the current one. Throws on an invalid file (nothing is changed then).
 */
export async function openFromText(text: string, handle: any, disk?: Disk) {
  const file = parseProject(text);
  if (handle && disk && await openedAgain(handle, disk)) return;
  // Never replace meaningful unsaved work silently: it goes to the recovery slot first (same-id entries are updated).
  await displaceCurrent();
  const { deck, assets } = apart(file.deck, file.assets, useStore.getState().assets);
  Object.values(assets).forEach(saveAsset);
  useStore.getState().loadDeck(deck, assets);
  useStore.setState({ fileHandle: handle });
  await follow(handle, disk ?? null);
  await saveWorking();
}
/** The presentation in the text of a .mslides file. Throws when it is not one. */
export function parseProject(text: string): { deck: Deck; assets: Record<string, Asset> } {
  const data = JSON.parse(text) as ProjectFile;
  if (data?.format !== 'mathslides' || !isValidDeck(data.deck)) throw new Error('not a MathSlides file');
  return { deck: data.deck.id ? data.deck : { ...data.deck, id: uid() }, assets: data.assets ?? {} }; // keep the file's identity
}
/** Puts the new content of the same file in the place of the presentation, as one step that can be undone. */
export function loadedFile(file: { deck: Deck; assets: Record<string, Asset> }, before: ReturnType<typeof useStore.getState>) {
  const { deck, assets } = apart(file.deck, file.assets, before.assets), at = before.deck.slides.findIndex((s) => s.id === before.currentSlideId);
  Object.values(assets).forEach(saveAsset);
  useStore.getState().loadDeck(deck, { ...before.assets, ...assets });
  const { slides } = useStore.getState().deck;
  useStore.setState({
    past: [...before.past, before.deck].map((d) => (d.id === deck.id ? d : { ...d, id: deck.id })).slice(-200),
    currentSlideId: (slides.find((s) => s.id === before.currentSlideId) ?? slides[Math.min(at, slides.length - 1)] ?? slides[0]).id,
  });
}

/** A request from the OS (see electron/main.cjs): same lifecycle as 열기…, errors become a toast. Requests are handled one at a time. */
let nativeOpenChain: Promise<void> = Promise.resolve();
export function openNativeFile(file: NativeFile) {
  nativeOpenChain = nativeOpenChain.then(async () => {
    try {
      if (file.error || typeof file.text !== 'string' || !file.path) throw new Error(file.error ?? 'unreadable file');
      await openFromText(file.text, nativeFileHandle(file.path, file.name ?? 'presentation.mslides'), file.sha && file.stamp ? { text: file.text, sha: file.sha, stamp: file.stamp } : undefined);
    } catch (e) {
      flash(`${file.name ?? '파일'}을(를) 열 수 없습니다: ${(e as Error).message}`);
    }
  });
  return nativeOpenChain;
}

/** Start listening for OS open requests and process those queued before the renderer was ready. */
export async function startNativeOpen() {
  const n = window.native;
  if (!n?.openReady || !n.onOpenFile) return;
  n.onOpenFile((f) => void openNativeFile(f));
  for (const f of await n.openReady()) await openNativeFile(f);
}

// ---------- displaced work (recovery) ----------
// Autosave (deck:v1) is the only record of the working presentation. When New / Open / an OS-opened file is about
// to replace meaningful work, that deck is first copied into a small recovery stack (IndexedDB, images stay in the
// asset store). The stack is bounded, newest first, one entry per Deck.id, and is not a document list: the ∑ menu
// offers at most "직전 작업 복구", which swaps the newest entry with the current work.
// The former unbounded "previous presentations" archive (archive:v1) is no longer written or shown; its records are
// left untouched in storage (and their images kept) until they can be exported or removed with the user's consent.

const RECOVERY_KEY = 'recovery:v1';
const LEGACY_ARCHIVE_KEY = 'archive:v1';
export const RECOVERY_LIMIT = 3;

export interface RecoveredPresentation {
  savedAt: number;
  deck: Deck;
}

/** Valid recovery entries only: malformed data is ignored (and never overwritten by a read). */
export async function loadRecovery(): Promise<RecoveredPresentation[]> {
  try {
    const v = await get(RECOVERY_KEY);
    return Array.isArray(v) ? v.filter((r): r is RecoveredPresentation => !!r && typeof r.savedAt === 'number' && isValidDeck(r.deck)) : [];
  } catch {
    return [];
  }
}

async function legacyArchive(): Promise<{ deck: Deck }[]> {
  try {
    const v = await get(LEGACY_ARCHIVE_KEY);
    return Array.isArray(v) ? v.filter((r) => !!r && isValidDeck(r.deck)) : [];
  } catch {
    return [];
  }
}

/**
 * Comparable form of a deck: everything that is real user state (title, theme, slides, backgrounds,
 * notes, references, citations, sections, element data), without ids, measured text heights and the
 * exact TipTap JSON of text (compared as plain text).
 */
function normalized(d: Deck): string {
  const some = <T extends object | undefined>(v: T) => (v && (Array.isArray(v) ? v.length : Object.keys(v).length) ? v : undefined);
  return JSON.stringify({
    title: d.title, themeColor: d.themeColor, fontFamily: d.fontFamily, design: d.design, sections: some(d.sections), citations: some(d.citations),
    slides: d.slides.map((s) => ({
      background: s.background, notes: s.notes, reference: s.reference || '', kind: s.kind, layout: s.layout, citations: some(s.citations),
      elements: s.elements.map((e) => (e.type === 'text' ? { ...e, id: undefined, h: undefined, doc: plainText(e.doc) } : { ...e, id: undefined })),
    })),
  });
}
/** A presentation equal to a brand-new default one (untouched) isn't worth archiving. */
export function isPristine(deck: Deck): boolean {
  // Not cached: a new deck follows the current config.txt defaults. `initialDeck` = the first slide of versions without layouts.
  const now = normalized(deck), fresh = newPresentation(), { cover: _, ...earlier } = fresh.slides[0].layout!;
  // 1.4.0 started with a title slide of two areas.
  if (now === normalized(layoutDeck(null, { ...fresh, slides: [{ ...fresh.slides[0], layout: earlier }] }, {}, { all: true }))) return true;
  return now === normalized(layoutDeck(null, fresh, {}, { all: true })) || now === normalized(initialDeck());
}

/** The open presentation is one nobody has worked on yet: it may start over with other defaults (Settings). */
export const isUntouched = () => { const { deck, fileHandle, editingId } = useStore.getState(); return !fileHandle && !editingId && isPristine(deck); };
export const startOver = () => useStore.getState().loadDeck(newPresentation(), {});

/**
 * Put a presentation at the front of the recovery stack. Its entry is replaced if it is already there (same deck id),
 * untouched template decks are skipped, and the stack never holds more than RECOVERY_LIMIT entries.
 */
async function recoverDeck(deck: Deck, limit = RECOVERY_LIMIT) {
  if (isPristine(deck)) return;
  const d: Deck = deck.id ? deck : { ...deck, id: crypto.randomUUID() };
  const rest = (await loadRecovery()).filter((a) => a.deck.id !== d.id);
  await set(RECOVERY_KEY, [{ savedAt: Date.now(), deck: d }, ...rest].slice(0, limit));
}

async function displaceCurrent(limit = RECOVERY_LIMIT) {
  const st = useStore.getState();
  st.stopEditing();
  st.exitCrop();
  // Make sure the displaced deck's images are persisted (they normally already are).
  referencedAssetIds(st.deck).forEach((id) => st.assets[id] && saveAsset(st.assets[id]));
  await recoverDeck(useStore.getState().deck, limit);
}

/** Create a genuinely fresh presentation: one Title Slide, default title, empty history. */
export async function newProject() {
  await displaceCurrent();
  useStore.getState().loadDeck(newPresentation(), {}); // fresh unique Deck.id, no file association
  useStore.setState({ fileHandle: null });
  await rememberFile(null, undefined);
  await saveWorking();
}

/** Bring back the most recently displaced work; the current work takes its place in the stack (nothing is lost). */
export async function restoreRecovered() {
  const entry = (await loadRecovery())[0];
  if (!entry) return;
  // Both decks are in the stack (one slot over the limit) until the swap has completed, so a crash cannot lose either.
  await displaceCurrent(RECOVERY_LIMIT + 1);
  useStore.getState().loadDeck(entry.deck, await loadAssetsFor(entry.deck));
  useStore.setState({ fileHandle: null });
  await rememberFile(null, undefined);
  await saveWorking();
  await set(RECOVERY_KEY, (await loadRecovery()).filter((a) => a.deck.id !== entry.deck.id).slice(0, RECOVERY_LIMIT));
}

/**
 * Opens a kept side of a conflict (keptWork.ts) as a presentation of its own without a file. The copy itself stays where it is. A new
 * Deck.id each time: two openings of the same copy must not take each other's place.
 */
export async function openKept(sha: string) {
  try {
    const kept = await readKept(sha);
    if (!kept || !isValidDeck(kept.deck)) throw new Error('the copy cannot be read');
    await displaceCurrent();
    // Another picture may have the same id here, in the recovery slot or in an older presentation: that one keeps it.
    const stored = await loadAssetsFor(kept.deck), { deck, assets } = apart({ ...kept.deck, id: uid() }, kept.assets, { ...stored, ...useStore.getState().assets });
    await openedFrom(deck.id!, sha).catch((e) => console.warn('kept work', e));
    Object.values(assets).forEach(saveAsset);
    useStore.getState().loadDeck(deck, assets);
    useStore.setState({ fileHandle: null });
    await rememberFile(null, undefined);
    await saveWorking();
  } catch (e) {
    console.warn('kept work', e);
    flash('보관한 내용을 열지 못했습니다. 보관한 내용은 그대로 있습니다', 4000);
  }
}

// ---------- tiny toast ----------
/** `action` = a button in the message; it closes the message. */
export function flash(msg: string, ms = 1600, action?: { label: string; run: () => void }) {
  document.querySelectorAll('.toast').forEach((t) => t.remove()); // one at a time: they share a place
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  if (action) {
    el.classList.add('asking');
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = action.label;
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => { el.remove(); action.run(); };
    el.append(b);
  }
  document.body.appendChild(el);
  setTimeout(() => el.classList.add('out'), ms);
  setTimeout(() => el.remove(), ms + 500);
}
