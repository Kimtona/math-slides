import { readFileSync } from 'node:fs';
import { engine, page } from './engine.mjs';
import { sha } from './files.mjs';
import { recordFrom, recordOf } from './site.mjs';

/**
 * Has a deck changed since it was published? Only what visitors would see counts.
 * 1. `deckKey`: the deck without what is never published (speaker notes, its id). The same key: nothing has changed. This needs no window.
 * 2. Another key can still give the same pages (a measured height, an element beside the slide, a hidden part of a picture). Then the deck
 *    is drawn and compared with the slides in the archive.
 */
const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x);
export function deckKey({ deck, assets = {} }) {
  const { id: _id, slides, ...rest } = deck, text = JSON.stringify(slides);
  const used = Object.keys(assets).filter((a) => text.includes(JSON.stringify(a))).sort();
  return sha(JSON.stringify(sorted({ ...rest, slides: slides.map(({ notes: _notes, ...s }) => s), assets: used.map((a) => [a, sha(JSON.stringify(sorted(assets[a])))]) })));
}
/** Which engine drew the slides: a newer one may draw the same deck differently. */
export const engineKey = () => sha(readFileSync(page())).slice(0, 10);
export const contentOf = (data) => ({ deck: deckKey(data), engine: engineKey() });

const clean = (t) => t.replace(/\s+/g, ' ').trim();
/** current | changed | unknown (drawn by another version of mslides, which alone may explain the difference) */
export async function compareDeck(dir, entry, source) {
  const { data, path: file } = source;
  if (entry.content?.deck === deckKey(data)) return 'current';
  if (!entry.ownTitle && (clean(data.deck.title) || entry.slug) !== entry.title) return 'changed';
  const now = recordFrom(await engine('publish', { file, srgb: true })), old = recordOf(dir, entry.slug);
  if (JSON.stringify(now) === JSON.stringify(old)) return 'current';
  return entry.content?.engine === engineKey() ? 'changed' : 'unknown';
}
