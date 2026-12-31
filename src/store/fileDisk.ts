/**
 * The .mslides file of the presentation, seen from outside. Two kinds of handles behave alike here: a file the OS asked us to open
 * (a path, through electron/main.cjs) and one from the file dialog (a File System Access handle, which has no path).
 * Every version of a file is known by the sha of its bytes; a save says which version it may replace.
 */
import type { Deck } from '../model/types';

export interface Stamp { mtime: number; size: number }
/** A .mslides file handed over by the main process. */
export interface NativeFile { path?: string; name?: string; text?: string; sha?: string; stamp?: Stamp; error?: string }
/** What the user chose in the save dialog of the app. `sha`: the version that is there and may be replaced, null = no file yet. */
export interface SavePlace { path: string; name: string; sha?: string | null; stamp?: Stamp; same?: boolean; error?: string }
export interface Disk { text: string; sha: string; stamp: Stamp }
type Lost = { state: 'missing' } | { state: 'unknown'; error: string };
export type Look = { state: 'there'; stamp: Stamp } | Lost;
export type Read = ({ state: 'there' } & Disk) | Lost;
export type Written = { state: 'written'; sha: string; stamp: Stamp; backup?: string } | { state: 'changed' } | { state: 'locked'; lock: string } | Lost;

export const sameStamp = (a: Stamp | undefined, b: Stamp | undefined) => !!a && !!b && a.mtime === b.mtime && a.size === b.size;
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const shaOf = async (data: BufferSource | string) => hex(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? new TextEncoder().encode(data) : data));

/** What the user made. Not the measured heights: they follow from the rest, and showing a slide may correct them. */
export const content = (deck: Deck) => JSON.stringify({ ...deck, id: undefined, slides: deck.slides.map((s) => ({ ...s, elements: s.elements.map((e) => (e.type === 'text' || e.type === 'table' ? { ...e, h: 0 } : e)) })) });

/** Can the file behind this handle be read again? (Not the stand-ins of browsers without the API.) */
export const canRead = (h: any): boolean => !!h && (h.nativePath ? !!window.native?.readFile : typeof h.getFile === 'function');
/** Files opened by the OS have a folder we may write to: the old version can stay beside the new one. */
export const hasPath = (h: any): boolean => !!h?.nativePath;

const lost = (e: any): Lost => (e?.name === 'NotFoundError' ? { state: 'missing' } : { state: 'unknown', error: String(e?.message ?? e) });
const lostNative = (r: { missing?: boolean; error?: string } | undefined): Lost => (r?.missing ? { state: 'missing' } : { state: 'unknown', error: r?.error ?? 'the file cannot be read' });

export async function look(h: any): Promise<Look> {
  try {
    if (h.nativePath) { const r = await window.native!.statFile!(h.nativePath); return r.ok ? { state: 'there', stamp: r.stamp! } : lostNative(r); }
    const f: File = await h.getFile();
    return { state: 'there', stamp: { mtime: f.lastModified, size: f.size } };
  } catch (e) { return lost(e); }
}

export async function diskOf(file: File): Promise<Disk> {
  const bytes = await file.arrayBuffer();
  return { text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes), sha: await shaOf(bytes), stamp: { mtime: file.lastModified, size: file.size } };
}

export async function read(h: any): Promise<Read> {
  try {
    if (h.nativePath) { const r = await window.native!.readFile!(h.nativePath); return r.ok ? { state: 'there', text: r.text!, sha: r.sha!, stamp: r.stamp! } : lostNative(r); }
    return { state: 'there', ...await diskOf(await h.getFile()) };
  } catch (e) { return lost(e); }
}

/** Replaces the version `expected` of the file and no other (null: makes the file, only with a path). `backup`: keep that version beside it (only with a path). */
export async function write(h: any, text: string, expected: string | null, backup = false): Promise<Written> {
  try {
    if (h.nativePath) {
      const r = await window.native!.writeFile!(h.nativePath, text, { expected, backup });
      return r.ok ? { state: 'written', sha: r.sha!, stamp: r.stamp!, backup: r.backup } : r.changed ? { state: 'changed' } : r.locked ? { state: 'locked', lock: r.locked } : lostNative(r);
    }
    const now = await read(h);
    if (now.state !== 'there') return now;
    if (now.sha !== expected) return { state: 'changed' };
    const ws = await h.createWritable(); // writes beside the file; close() puts it into place
    try { await ws.write(new Blob([text], { type: 'application/json' })); } catch (e) { await ws.abort?.().catch(() => {}); throw e; }
    const last = await read(h);
    if (last.state !== 'there' || last.sha !== expected) { await ws.abort?.().catch(() => {}); return last.state === 'there' ? { state: 'changed' } : last; }
    await ws.close();
    const st = await look(h);
    return { state: 'written', sha: await shaOf(text), stamp: st.state === 'there' ? st.stamp : { mtime: 0, size: 0 } };
  } catch (e) { return lost(e); }
}
