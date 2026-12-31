import type { Asset, Deck, ImageElement } from '../../src/model/types';
import { imageRadius } from '../../src/model/imageCrop';
import { linkedSlideId } from '../../src/model/slideLink';
import { freezeLines } from './freeze';
import { findHidden, type Hidden } from './hidden';
import { bakePicture } from './pictures';
import { Problem } from './problem';
import { slideCss } from './slide-css';

export interface PublishedSlide { id: string; title: string; text: string; html: string; links: string[]; hidden: Hidden[] }
export interface Published { title: string; slides: PublishedSlide[]; css: string; fonts: string[]; files: Record<string, string>; removed: { offSlide: number; croppedPictures: number } }

/** Attributes the style sheets of the slides look at. Every other data-* attribute stays here. */
const KEEP = new Set(['data-type', 'data-family', 'data-checked', 'data-table-style', 'data-header', 'data-callout', 'data-academic-block', 'data-todo', 'data-code-size']);

async function base64(b: Blob) { const u = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); }
async function hash(b: Blob) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await b.arrayBuffer()))].slice(0, 12).map((x) => x.toString(16).padStart(2, '0')).join(''); }

/** LaTeX as words to search for: "\mathrm{softmax}(x)" is "softmax(x)". */
const texWords = (tex: string) => tex.replace(/\\(begin|end)\{[^}]*\}(\{[^}]*\})?/g, ' ').replace(/\\(text)?color\{[^}]*\}/g, '').replace(/\\([a-zA-Z]+)\*?/g, (_, name: string) => (/^(alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|phi|varphi|chi|psi|omega|nabla|partial|infty|sin|cos|tan|log|ln|exp|max|min|lim|argmax|argmin|det)$/i.test(name) ? ` ${name} ` : ' ')).replace(/\\./g, ' ').replace(/[{}&^_$]/g, '').replace(/\s+/g, ' ').trim();
/** What a node says, a line for every block. */
function wordsOf(node: Element): string {
  const copy = node.cloneNode(true) as Element;
  copy.querySelectorAll('[role=math]').forEach((m) => m.replaceWith(` ${texWords(m.getAttribute('aria-label') ?? '')} `));
  copy.querySelectorAll('.footer-num').forEach((n) => n.remove());
  copy.querySelectorAll('br').forEach((b) => b.replaceWith('\n'));
  copy.querySelectorAll('p, pre, td, li, .todo, .ablock-head, .img-caption, .el, .footer-ref').forEach((b) => b.append('\n'));
  return (copy.textContent ?? '').replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n[\n ]*/g, '\n').trim();
}

/** The mounted deck (see mount() in main.tsx) as parts of a web page that hold nothing but what the slides show. */
export async function publish(deck: Deck, assets: Record<string, Asset>): Promise<Published> {
  const files: Record<string, string> = {}, done = new Map<string, Promise<string>>(), removed = { offSlide: 0, croppedPictures: 0 };
  const number = new Map(deck.slides.map((s, i) => [s.id, i + 1])), slides: PublishedSlide[] = [], sheets: HTMLElement[] = [];
  const picture = (e: ImageElement) => {
    const key = JSON.stringify([e.assetId, e.crop, e.x, e.y, e.w, e.h]);
    if (!done.has(key)) done.set(key, (async () => { const { data, type } = await bakePicture(e, assets[e.assetId]), name = `${await hash(data)}.${type}`; files[name] ??= await base64(data); return name; })());
    return done.get(key)!;
  };
  const hidden = deck.slides.map((s) => findHidden(s, document.getElementById(`slide-${s.id}`)!));
  freezeLines();

  for (const [i, slide] of deck.slides.entries()) {
    const page = document.getElementById(`slide-${slide.id}`)!, edge = page.getBoundingClientRect(), sheet = document.createElement('div');
    const at = (root: Element, id: string) => root.querySelector(`[data-el-id="${CSS.escape(id)}"]`);
    sheet.className = 'sheet';
    sheet.append(page.querySelector('.slide')!.cloneNode(true));
    let titleNode: Element | null = null;
    const titleId = (slide.elements.find((e) => e.type === 'text' && e.slot?.area === 'title') ?? slide.elements.filter((e) => e.type === 'text' && at(page, e.id)?.textContent?.trim()).sort((a, b) => a.y - b.y)[0])?.id;
    for (const e of slide.elements) {
      const live = at(page, e.id), node = at(sheet, e.id);
      if (!live || !node) continue;
      const parts = [live, ...live.querySelectorAll('.img-caption, .line-svg, .tb-content')].map((n) => n.getBoundingClientRect());
      if (parts.every((b) => b.right <= edge.left || b.left >= edge.right || b.bottom <= edge.top || b.top >= edge.bottom)) { node.remove(); removed.offSlide++; continue; }
      if (e.id === titleId) titleNode = node;
      if (e.type !== 'image') continue;
      if (!assets[e.assetId]) throw Object.assign(new Problem('missing-image', 'a picture is missing in the file', 'Put the picture in again, or delete the empty frame.'), { slide: slide.id, el: e.id });
      const img = document.createElement('img');
      img.className = 'el-img'; img.src = `../assets/${await picture(e).catch(() => { throw Object.assign(new Problem('bad-picture', 'a picture cannot be read', 'Put the picture in again, as PNG or JPEG.'), { slide: slide.id, el: e.id }); })}`; img.alt = e.caption?.trim() ?? ''; img.loading = i < 2 ? 'eager' : 'lazy'; img.decoding = 'sync';
      if (imageRadius(e)) img.style.borderRadius = `${imageRadius(e)}px`;
      if (e.crop) removed.croppedPictures++;
      node.querySelector('.el-img-crop, img.el-img')!.replaceWith(img);
    }
    const links: string[] = [];
    sheet.querySelectorAll('a[href]').forEach((a) => {
      const href = a.getAttribute('href')!, target = linkedSlideId(href);
      if (target !== null && number.has(target)) a.setAttribute('href', `#${number.get(target)}`);
      else if (target === null && /^(https?|mailto):/i.test(href)) { links.push(href); a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener noreferrer'); }
      else if (target === null && href) { links.push(href); a.replaceWith(...a.childNodes); } else a.replaceWith(...a.childNodes);
    });
    sheet.querySelectorAll('.math-empty').forEach((m) => m.remove());
    sheet.querySelectorAll('[data-latex]').forEach((m) => {
      m.setAttribute('role', 'math');
      m.setAttribute('aria-label', m.getAttribute('data-latex')!.replace(/(^|[^\\])%.*$/gm, '$1').trim()); // without the comments
      m.querySelectorAll('svg').forEach((g) => g.setAttribute('aria-hidden', 'true'));
    });
    for (const x of sheet.querySelectorAll('*')) for (const a of [...x.attributes]) if ((a.name.startsWith('data-') && !KEEP.has(a.name)) || a.name === 'draggable' || a.name === 'title') x.removeAttribute(a.name);
    const comments = document.createTreeWalker(sheet, NodeFilter.SHOW_COMMENT), drop: Node[] = [];
    while (comments.nextNode()) drop.push(comments.currentNode);
    drop.forEach((c) => (c as Comment).remove());
    const text = wordsOf(sheet);
    const words = titleNode ? wordsOf(titleNode) : '', named = slide.elements.some((e) => e.id === titleId && e.slot?.area === 'title');
    const title = (named ? words : words.split('\n')[0]).replace(/\s+/g, ' ').slice(0, 120); // without a title: the first line of the topmost text
    slides.push({ id: slide.id, title, text, html: '', links, hidden: hidden[i] });
    sheets.push(sheet);
  }
  const { css, fonts } = slideCss(sheets, document.querySelector('.print-page')!);
  slides.forEach((s, i) => { s.html = sheets[i].outerHTML; });
  return { title: deck.title, slides, css, fonts, files, removed };
}
