import { readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { engine, page } from './engine.mjs';
import { sha } from './files.mjs';
import { writeWhole } from './private.mjs';
import { recordFrom, recordOf } from './site.mjs';
import { tempDir } from './temp.mjs';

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
/**
 * The slides of a deck as web pages, with a picture of each. `folder`: keeps the last drawing there, for the next command that needs the same
 * deck drawn by the same engine (the app gives one: words for the library can then be changed without drawing the slides again).
 */
export async function drawDeck(source, folder) {
  const file = folder && path.join(folder, `drawn-${sha(source.sha + engineKey()).slice(0, 20)}.json`);
  if (file) try { const { thumbs, ...result } = JSON.parse(readFileSync(file, 'utf8')); return { result, thumbs: thumbs.map((b) => Buffer.from(b, 'base64')) }; } catch { /* not there */ }
  const temp = tempDir('mslides');
  try {
    const shots = source.data.deck.slides.map((s, i) => ({ n: i + 1, slide: s.id, out: path.join(temp.dir, `${i + 1}.webp`), format: 'webp', scale: i ? 0.375 : 0.75 }));
    const result = await engine('publish', { file: source.path, shots, srgb: true }), thumbs = shots.map((s) => readFileSync(s.out));
    if (file) {
      for (const f of readdirSync(folder)) if (f.startsWith('drawn-')) rmSync(path.join(folder, f), { force: true });
      writeWhole(file, JSON.stringify({ ...result, thumbs: thumbs.map((b) => b.toString('base64')) }));
    }
    return { result, thumbs };
  } finally { temp.remove(); }
}

/** current | changed | unknown (drawn by another version of mslides, which alone may explain the difference) */
export async function compareDeck(dir, entry, source, folder) {
  const { data } = source;
  if (entry.content?.deck === deckKey(data)) return 'current';
  if (!entry.ownTitle && (clean(data.deck.title) || entry.slug) !== entry.title) return 'changed';
  const now = recordFrom((await drawDeck(source, folder)).result), old = recordOf(dir, entry.slug);
  if (JSON.stringify(now) === JSON.stringify(old)) return 'current';
  return entry.content?.engine === engineKey() ? 'changed' : 'unknown';
}
