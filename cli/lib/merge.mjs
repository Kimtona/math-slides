/**
 * The edited deck, with the JSON of the file for everything the edit did not touch. The app fills in and normalizes a deck when
 * it opens one; `before` is that opened deck, so only differences between `before` and `after` are changes of this edit.
 */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function mergeObject(original, before, after, own = {}) {
  const out = {};
  const value = (k) => (own[k] ? own[k]() : same(before[k], after[k]) ? original[k] : after[k]);
  for (const k of new Set([...Object.keys(original), ...Object.keys(after)])) { const v = value(k); if (v !== undefined) out[k] = v; }
  return out;
}
const byId = (list) => new Map(list.map((x) => [x.id, x]));

export function mergeDeck(original, before, after) {
  const files = byId(original.slides), old = byId(before.slides);
  const slide = (s) => {
    const o = files.get(s.id), b = old.get(s.id);
    if (!o || !b) return s;
    if (same(b, s)) return o;
    const fileEls = byId(o.elements), oldEls = byId(b.elements);
    return mergeObject(o, b, s, { elements: () => s.elements.map((e) => { const x = fileEls.get(e.id), y = oldEls.get(e.id); return !x || !y ? e : same(y, e) ? x : mergeObject(x, y, e); }) });
  };
  return mergeObject(original, before, after, { slides: () => after.slides.map(slide) });
}

const picturesOf = (deck) => new Set(deck.slides.flatMap((s) => s.elements.filter((e) => e.type === 'image').map((e) => e.assetId)));
/** Pictures of the file, without those this edit took off the last slide, plus the new ones that are used. */
export function mergeAssets(original, added, originalDeck, deck) {
  const was = picturesOf(originalDeck), is = picturesOf(deck);
  return Object.fromEntries([...Object.entries(original).filter(([id]) => is.has(id) || !was.has(id)), ...Object.entries(added).filter(([id]) => is.has(id) && !Object.hasOwn(original, id))]);
}
