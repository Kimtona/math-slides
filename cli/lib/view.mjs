import { baseOf } from './files.mjs';
import { docToMd } from './markdown.mjs';

/** Decks as a reader of text sees them: what `outline` and `show` print. */
const GENERATED = ['subtitle-current', 'subtitle-next', 'references-title', 'references-list'];

const plain = (n) => {
  if (n.type === 'text') return n.text;
  if (n.type === 'hardBreak') return ' ';
  if (n.type.startsWith('math')) return `$${n.attrs?.latex ?? ''}$`;
  return (n.content ?? []).map(plain).filter(Boolean).join(['doc', 'bulletList', 'orderedList', 'listItem'].includes(n.type) ? ' / ' : '');
};
function titleOf(s) {
  const texts = s.elements.filter((e) => e.type === 'text' && e.doc && plain(e.doc).trim());
  const title = texts.find((e) => e.slot?.area === 'title') ?? [...texts].sort((a, b) => b.style.fontSize - a.style.fontSize || a.y - b.y)[0];
  const t = title ? plain(title.doc).replace(/\s+/g, ' ').trim() : '';
  return t.length > 90 ? `${t.slice(0, 89)}…` : t;
}
export const outline = (deck) => ({
  title: deck.title, design: deck.design?.base ?? 'classic',
  slides: deck.slides.map((s, i) => ({ n: i + 1, id: s.id, layout: s.layout?.preset ?? 'free', ...(s.kind ? { kind: s.kind } : {}), title: titleOf(s) })),
});

const textOf = (doc, options) => { const { md, why } = docToMd(doc, options); return md !== undefined ? { md } : { doc, whyNoMarkdown: why }; };
function viewElement(e, full) {
  const v = { id: e.id, type: e.type, ...(e.slot ? { area: e.slot.area } : e.type === 'line' ? { from: [e.x1, e.y1], to: [e.x2, e.y2] } : { box: [e.x, e.y, e.w, e.h].map(Math.round) }) };
  if (GENERATED.includes(e.role)) v.generated = true;
  if (e.type === 'shape') v.shape = e.shape;
  if (e.type === 'emoji') v.emoji = e.emoji;
  if (e.doc) Object.assign(v, textOf(e.doc));
  if (e.type === 'text' && !e.slot) v.size = e.style.fontSize;
  if (e.type === 'table') { v.header = e.headerRow; v.rows = e.rows.map((r) => r.map((c) => (c.covered ? null : (({ md, doc }) => md ?? doc)(textOf(c.doc, { cell: true }))))); }
  if (e.type === 'image') Object.assign(v, { image: e.assetId, ...(e.crop ? { crop: e.crop } : {}), ...(e.link ? { link: e.link } : {}) });
  if (e.caption) v.caption = e.caption;
  if (e.anchor) v.follows = e.anchor.to;
  if (full) { const { doc: _doc, rows: _rows, ...rest } = e; v.stored = rest; }
  return v;
}
export const viewSlide = (deck, s, full = false) => ({
  slide: s.id, n: deck.slides.indexOf(s) + 1, base: baseOf(s), layout: s.layout?.preset ?? 'free',
  ...(s.layout?.density === 'compact' ? { compact: true } : {}), ...(s.layout?.ratios ? { ratios: s.layout.ratios } : {}), ...(s.kind ? { kind: s.kind } : {}),
  ...(s.notes ? { notes: s.notes } : {}), ...(s.citations?.length ? { citations: s.citations } : {}),
  elements: s.elements.map((e) => viewElement(e, full)),
});
