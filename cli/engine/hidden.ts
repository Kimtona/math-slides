import type { Slide, SlideElement } from '../../src/model/types';

/** Things a visitor cannot see on the slide but finds in the page: a person has to decide whether that is all right. */
export interface Hidden { code: 'covered-text' | 'covered-picture' | 'invisible-text'; el: string; message: string }

const brush = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
/** r, g, b, a (0–255) of any CSS color. */
function rgba(color: string) { brush.clearRect(0, 0, 1, 1); brush.fillStyle = 'rgba(0,0,0,0)'; brush.fillStyle = color; brush.fillRect(0, 0, 1, 1); return [...brush.getImageData(0, 0, 1, 1).data]; }
const solid = (color?: string | null) => !!color && rgba(color)[3] > 250;
const covers = (e: SlideElement) => (e.type === 'image' ? true : e.type === 'shape' ? solid(e.fill) : e.type === 'text' ? solid(e.style.fill) : false);
const overlap = (a: DOMRect, b: DOMRect) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

export function findHidden(slide: Slide, page: Element): Hidden[] {
  const out: Hidden[] = [], items = slide.elements.filter((e) => !e.cropped).map((e) => ({ e, node: page.querySelector(`[data-el-id="${CSS.escape(e.id)}"]`) })).filter((x) => x.node);
  const boxOf = (n: Element) => (n.querySelector('.tb-content, table, .el-img, .el-img-crop') ?? n).getBoundingClientRect();
  items.forEach(({ e, node }, i) => {
    const text = (node!.textContent ?? '').trim(), box = boxOf(node!), size = box.width * box.height, above = items.slice(i + 1).filter((x) => covers(x.e));
    const cut = (s: string) => (s.length > 40 ? `${s.slice(0, 40)}…` : s);
    if (text && size && above.some((x) => overlap(box, x.node!.getBoundingClientRect()) > size * 0.98)) out.push({ code: 'covered-text', el: e.id, message: `the text “${cut(text)}” lies behind something, but can be read in the page` });
    if (e.type === 'image' && size && above.some((x) => x.e.type !== 'image' && overlap(box, x.node!.getBoundingClientRect()) > size * 0.002)) out.push({ code: 'covered-picture', el: e.id, message: 'a filled box lies on a picture; the picture file still shows what is behind it' });
    if (text && !items.slice(0, i).some((x) => covers(x.e) && overlap(box, x.node!.getBoundingClientRect()) > 0) && !page.querySelector('.theme-decor')) {
      const back = rgba(slide.background), walk = document.createTreeWalker(node!, NodeFilter.SHOW_TEXT);
      for (let t = walk.nextNode(); t; t = walk.nextNode()) {
        if (!t.textContent!.trim() || t.parentElement!.closest('svg')) continue;
        let over = back; // a highlight or a box around the text is its background
        for (let p = t.parentElement; p && p !== page; p = p.parentElement) { const c = rgba(getComputedStyle(p).backgroundColor); if (c[3] > 128) { over = c; break; } }
        const c = rgba(getComputedStyle(t.parentElement!).color), far = Math.max(...[0, 1, 2].map((k) => Math.abs(c[k] - over[k]))) * (c[3] / 255);
        if (far < 12) { out.push({ code: 'invisible-text', el: e.id, message: `the text “${cut(t.textContent!.trim())}” has the color of its background, but can be read in the page` }); break; }
      }
    }
  });
  return out;
}
