import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { ReactElement } from 'react';
import type { TableElement, TextElement } from '../model/types';
import type { Measured, Measurer } from '../model/layout/engine';
import { slideFontVars } from '../model/fonts';
import { elementBoxStyle, elementClass } from './ElementView';
import { StaticText } from './StaticText';
import { TableView } from './TableView';

/**
 * Real measurements for the layout engine: the same markup and CSS as a slide, rendered off screen. Results are cached by
 * content, width and style. Fonts must be loaded first (document.fonts.ready); call dispose() when done.
 */
export function createDomMeasurer(fontFamily?: string): Measurer & { dispose: () => void } {
  const host = document.createElement('div');
  host.className = 'slide';
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:-100000px;top:0;width:1280px;height:720px;visibility:hidden;overflow:visible';
  for (const [k, v] of Object.entries(slideFontVars(fontFamily))) host.style.setProperty(k, v);
  document.body.appendChild(host);
  const root = createRoot(host);
  const cache = new Map<string, Measured>();

  const run = (key: string, node: ReactElement, read: (el: HTMLElement) => Measured): Measured => {
    const hit = cache.get(key);
    if (hit) return hit;
    flushSync(() => root.render(node));
    const m = read(host.firstElementChild as HTMLElement);
    cache.set(key, m);
    return m;
  };

  return {
    text: (el: TextElement, w: number) => run(JSON.stringify(['t', w, el.style, el.doc]),
      <div key={Math.random()} className={elementClass(el)} style={elementBoxStyle({ ...el, x: 0, y: 0, w })}><StaticText doc={el.doc} /></div>,
      (d) => {
        const c = d.querySelector('.tb-content') as HTMLElement;
        const widest = Math.max(c.scrollWidth, ...[...c.querySelectorAll('svg')].map((s) => s.getBoundingClientRect().width));
        return { h: d.offsetHeight, tooWide: widest > w + 1 };
      }),
    table: (el: TableElement, w: number) => run(JSON.stringify(['g', w, el.cols, el.textStyle, el.rows, el.padScale, el.style, el.headerRow]),
      <div key={Math.random()} className={elementClass(el)} style={elementBoxStyle({ ...el, x: 0, y: 0, w })}><TableView el={{ ...el, w }} /></div>,
      (d) => ({ h: d.offsetHeight, tooWide: [...d.querySelectorAll('td')].some((c) => c.scrollWidth > c.clientWidth + 1) })),
    caption: (text, w, t) => run(JSON.stringify(['c', w, t.caption, text]),
      <div key={Math.random()} style={{ position: 'absolute', width: w }}><div className="img-caption" style={{ position: 'static', fontSize: t.caption.size }}>{text}</div></div>,
      (d) => ({ h: d.offsetHeight, tooWide: false })).h,
    dispose: () => { root.unmount(); host.remove(); },
  };
}
