import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ShapeElement, TableElement, TextElement } from '../model/types';
import type { Measured, Measurer } from '../model/layout/engine';
import { fontStack, deckFont } from '../model/fonts';
import { shapeTextInset } from '../model/defaults';
import { elementBoxStyle, elementClass, ShapeView } from './ElementView';
import { StaticText } from './StaticText';
import { TableView } from './TableView';

/**
 * Real measurements for the layout engine: the same markup and CSS as a slide, laid out off screen. Rendered to static HTML,
 * because edits (and with them measurements) also happen inside React effects, where a nested React root could not render.
 * Results are cached by font, content, width and style; clear() after fonts finished loading.
 */
export function createDomMeasurer() {
  const host = document.createElement('div');
  host.className = 'slide layout-measure';
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:-100000px;top:0;width:1280px;height:720px;visibility:hidden;overflow:visible;pointer-events:none';
  document.body.appendChild(host);
  const cache = new Map<string, Measured>();

  const forFont = (fontFamily?: string): Measurer => {
    const font = fontStack(deckFont(fontFamily));
    const run = (key: unknown[], node: ReactElement, read: (el: HTMLElement) => Measured): Measured => {
      const k = JSON.stringify([font, ...key]);
      const hit = cache.get(k);
      if (hit) return hit;
      host.style.setProperty('--slide-font', font);
      host.innerHTML = renderToStaticMarkup(node);
      const m = read(host.firstElementChild as HTMLElement);
      host.textContent = '';
      if (cache.size > 3000) cache.clear();
      cache.set(k, m);
      return m;
    };
    return {
      text: (el: TextElement, w: number) => run(['t', w, el.style, el.doc],
        <div className={elementClass(el)} style={elementBoxStyle({ ...el, x: 0, y: 0, w })}><StaticText doc={el.doc} /></div>,
        (d) => {
          const c = d.querySelector('.tb-content') as HTMLElement;
          const widest = Math.max(c.scrollWidth, ...[...c.querySelectorAll('svg')].map((s) => s.getBoundingClientRect().width));
          return { h: d.offsetHeight, tooWide: widest > w + 1 };
        }),
      table: (el: TableElement, w: number) => run(['g', w, el.cols, el.textStyle, el.rows, el.padScale, el.style, el.headerRow],
        <div className={elementClass(el)} style={elementBoxStyle({ ...el, x: 0, y: 0, w })}><TableView el={{ ...el, w }} /></div>,
        (d) => {
          const top = d.getBoundingClientRect().top, trs = [...d.querySelectorAll('tr')].map((r) => r.getBoundingClientRect());
          return { h: d.offsetHeight, tooWide: [...d.querySelectorAll('td')].some((c) => c.scrollWidth > c.clientWidth + 1), rows: [...trs.map((r) => r.top - top), trs[trs.length - 1].bottom - top] };
        }),
      shape: (el: ShapeElement) => {
        const inset = shapeTextInset(el), w = el.w - 2 * inset.x;
        const m = run(['s', w, el.textStyle, el.doc], <div className="el el-shape" style={{ width: el.w, height: el.h }}><ShapeView el={el} /></div>, (d) => {
          const c = d.querySelector('.tb-content') as HTMLElement | null;
          return { h: c?.offsetHeight ?? 0, tooWide: !!c && Math.max(c.scrollWidth, ...[...c.querySelectorAll('svg')].map((s) => s.getBoundingClientRect().width)) > w + 1 };
        });
        return !m.tooWide && m.h <= el.h - 2 * inset.y + 1;
      },
      caption: (text, w, t) => run(['c', w, t.caption, text],
        <div style={{ position: 'absolute', width: w }}><div className="img-caption" style={{ position: 'static', fontSize: t.caption.size }}>{text}</div></div>,
        (d) => ({ h: d.offsetHeight, tooWide: false })).h,
    };
  };
  return { forFont, clear: () => cache.clear(), dispose: () => host.remove() };
}
