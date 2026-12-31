import { createStore, get, promisifyRequest, set } from 'idb-keyval';
import type { Asset, Deck } from '../model/types';
import { content, shaOf } from './fileDisk';

/**
 * What was not chosen when a presentation and its file had both changed. It may be the only copy, so the app never removes one: no limit
 * of number or age, only the user deletes (∑ menu → KeptWork). Not the same as `recovery:v1` ("직전 작업 복구"), which stays short.
 *
 * It has a database of its own with its own pictures: nothing here can take a picture from another presentation, or lose one to it (or
 * to an older version of the app that does not know about these copies). Equal content and equal pictures are stored once.
 *   work:<sha of the content>    Work
 *   image:<sha of the data>      Asset
 *   saved:<sha of the content>   Saved: it was opened and then saved as a .mslides file
 *   opened:<Deck.id>             the sha of the copy this presentation was opened from
 */
export type Side = 'mine' | 'file';
export interface Work { sha: string; savedAt: number; side: Side; deck: Deck; bytes: number; images: Record<string, { sha: string; bytes: number }> }
interface Saved { name: string; same: boolean }
export interface KeptItem { sha: string; savedAt: number; side: Side; title: string; slides: number; saved?: Saved }

const db = createStore('mathslides-kept', 'kept');
const all = <T>(s: IDBObjectStore, kind: string) => promisifyRequest<T[]>(s.getAll(IDBKeyRange.bound(`${kind}:`, `${kind};`)));

/** The pictures of a presentation by content, and the name of the whole: ids of pictures and of the presentation do not count. */
async function named(deck: Deck, assets: Record<string, Asset>) {
  const images: Work['images'] = {};
  for (const s of deck.slides) for (const e of s.elements) {
    if (e.type !== 'image' || images[e.assetId]) continue;
    const a = assets[e.assetId];
    if (a) images[e.assetId] = { sha: await shaOf(a.dataUrl), bytes: a.dataUrl.length };
  }
  const byContent = { ...deck, slides: deck.slides.map((s) => ({ ...s, elements: s.elements.map((e) => (e.type === 'image' ? { ...e, assetId: images[e.assetId]?.sha ?? '' } : e)) })) };
  return { images, sha: await shaOf(content(byContent)) };
}

/** Resolves when the whole copy is on the disk. Rejects when it is not (no space): then nothing of it is stored. */
export async function keepWork(deck: Deck, assets: Record<string, Asset>, side: Side): Promise<void> {
  const { images, sha } = await named(deck, assets), bytes = new Blob([JSON.stringify(deck)]).size;
  await db('readwrite', (s) => {
    for (const [id, { sha: image }] of Object.entries(images)) s.put(assets[id], `image:${image}`);
    s.put({ sha, savedAt: Date.now(), side, deck, bytes, images } satisfies Work, `work:${sha}`); // the same once more: only the date changes
    return promisifyRequest(s.transaction);
  });
}

/** Newest first, with the space all of them take together (a shared picture counts once). */
export async function listKept(): Promise<{ items: KeptItem[]; bytes: number }> {
  const { works, saved } = await db('readonly', async (s) => {
    const works = await all<Work>(s, 'work');
    return { works, saved: await Promise.all(works.map((w) => promisifyRequest<Saved | undefined>(s.get(`saved:${w.sha}`)))) };
  });
  const images = new Map(works.flatMap((w) => Object.values(w.images).map((i) => [i.sha, i.bytes])));
  return {
    items: works.map((w, i) => ({ sha: w.sha, savedAt: w.savedAt, side: w.side, title: w.deck.title, slides: w.deck.slides.length, saved: saved[i] })).sort((a, b) => b.savedAt - a.savedAt),
    bytes: works.reduce((n, w) => n + w.bytes, 0) + [...images.values()].reduce((n, b) => n + b, 0),
  };
}
export const hasKept = async () => (await db('readonly', (s) => promisifyRequest(s.count(IDBKeyRange.bound('work:', 'work;'))))) > 0;

export async function readKept(sha: string): Promise<{ deck: Deck; assets: Record<string, Asset> } | null> {
  return db('readonly', async (s) => {
    const work = await promisifyRequest<Work | undefined>(s.get(`work:${sha}`));
    if (!work) return null;
    const found = await Promise.all(Object.entries(work.images).map(async ([id, i]) => [id, await promisifyRequest<Asset | undefined>(s.get(`image:${i.sha}`))] as const));
    return { deck: work.deck, assets: Object.fromEntries(found.flatMap(([id, a]) => (a ? [[id, { ...a, id }]] : []))) };
  });
}

/** Only the user asks for this. Pictures go with the last copy that uses them. */
export async function deleteKept(sha: string): Promise<void> {
  await db('readwrite', async (s) => {
    const works = await all<Work>(s, 'work'), gone = works.find((w) => w.sha === sha);
    if (!gone) return;
    const used = new Set(works.filter((w) => w !== gone).flatMap((w) => Object.values(w.images).map((i) => i.sha)));
    s.delete(`work:${sha}`);
    s.delete(`saved:${sha}`);
    for (const k of await promisifyRequest(s.getAllKeys(IDBKeyRange.bound('opened:', 'opened;')))) if (await promisifyRequest(s.get(k)) === sha) s.delete(k);
    for (const i of Object.values(gone.images)) if (!used.has(i.sha)) s.delete(`image:${i.sha}`);
    await promisifyRequest(s.transaction);
  });
}

export const openedFrom = (deckId: string, sha: string) => set(`opened:${deckId}`, sha, db);
/** The presentation is in a .mslides file now. If it was opened from a copy, the list says so; the copy stays until the user deletes it. */
export async function wasSaved(deck: Deck, assets: Record<string, Asset>, name: string): Promise<void> {
  const sha = deck.id && await get<string>(`opened:${deck.id}`, db);
  if (!sha) return;
  const same = (await named(deck, assets)).sha === sha;
  await db('readwrite', async (s) => {
    if (await promisifyRequest(s.count(`work:${sha}`))) s.put({ name, same } satisfies Saved, `saved:${sha}`);
    s.delete(`opened:${deck.id}`);
    await promisifyRequest(s.transaction);
  });
}
