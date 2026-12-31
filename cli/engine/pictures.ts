import { cropOf, isCropped } from '../../src/model/imageCrop';
import { SLIDE_H, SLIDE_W, type Asset, type ImageElement } from '../../src/model/types';

/** Everything in an SVG that is not drawing: scripts, comments, editor data, links. Null when it cannot stay an SVG. */
export function cleanSvg(source: string): string | null {
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml'), root = doc.documentElement;
  if (root.localName !== 'svg' || doc.querySelector('parsererror')) return null;
  let ok = true;
  const attributes = (e: Element) => {
    for (const a of [...e.attributes]) {
      const foreign = /^(data-|inkscape:|sodipodi:|xmlns:(inkscape|sodipodi|rdf|cc|dc)$)/.test(a.name);
      if (/^on/i.test(a.name) || foreign || (/href$/i.test(a.name) && !/^(#|data:image\/)/.test(a.value.trim()))) e.removeAttribute(a.name);
      else if (/url\(\s*["']?(?!["']?#)/i.test(a.value)) ok = false;
    }
  };
  const walk = (n: Node) => {
    for (const c of [...n.childNodes]) {
      if (c.nodeType === Node.COMMENT_NODE || c.nodeType === Node.PROCESSING_INSTRUCTION_NODE) c.remove();
      if (!(c instanceof Element)) continue;
      if (['script', 'foreignObject', 'metadata', 'title', 'desc', 'handler', 'iframe'].includes(c.localName) || /sodipodi|inkscape/.test(c.namespaceURI ?? '')) { c.remove(); continue; }
      if (c.localName === 'a') { const g = doc.createElementNS(root.namespaceURI, 'g'); g.append(...c.childNodes); c.replaceWith(g); walk(g); continue; }
      // A photo inside may carry its own data (place, camera), a style sheet may load something: such a picture is painted instead.
      if (c.localName === 'image' || (c.localName === 'style' && /@import|url\(/i.test(c.textContent ?? ''))) ok = false;
      attributes(c); walk(c);
    }
  };
  attributes(root); walk(root);
  return ok ? new XMLSerializer().serializeToString(root) : null;
}

const blob = (c: HTMLCanvasElement, quality: number) => new Promise<Blob>((r) => { c.toBlob((b) => r(b!), 'image/webp', quality); });
async function load(src: string) { const img = new Image(); img.src = src; await img.decode(); return img; }

/**
 * The picture as a visitor may have it: only the part inside its frame and on the slide, at most twice as large as it is shown, painted
 * anew, so nothing else of the original file is left.
 */
export async function bakePicture(e: ImageElement, a: Asset): Promise<{ data: Blob; type: 'svg' | 'webp' }> {
  const vector = a.mime.includes('svg'), out = e.x < -0.5 || e.y < -0.5 || e.x + e.w > SLIDE_W + 0.5 || e.y + e.h > SLIDE_H + 0.5;
  if (vector && !isCropped(e.crop) && !out) {
    const svg = cleanSvg(await (await fetch(a.dataUrl)).text());
    if (svg) return { data: new Blob([svg]), type: 'svg' };
  }
  const img = await load(a.dataUrl), c = cropOf(e), W = vector ? a.width : img.naturalWidth, H = vector ? a.height : img.naturalHeight;
  const sw = W * c.w, sh = H * c.h, k = Math.min(vector ? 4 : 1, (2 * e.w) / sw), canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * k)); canvas.height = Math.max(1, Math.round(sh * k));
  const g = canvas.getContext('2d')!, sx = canvas.width / e.w, sy = canvas.height / e.h;
  g.imageSmoothingQuality = 'high';
  if (out) { g.beginPath(); g.rect(-e.x * sx, -e.y * sy, SLIDE_W * sx, SLIDE_H * sy); g.clip(); }
  g.drawImage(img, c.x * W, c.y * H, sw, sh, 0, 0, canvas.width, canvas.height);
  const [lossy, exact] = await Promise.all([blob(canvas, 0.85), blob(canvas, 1)]);
  return { data: exact.size <= lossy.size ? exact : lossy, type: 'webp' };
}
