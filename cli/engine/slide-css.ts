import { FROZEN_CSS } from './freeze';

/** Properties a slide takes over from the page around it. They are written down, so the page of the archive cannot change them. */
const INHERITED = ['color', 'font-family', 'font-size', 'font-style', 'font-weight', 'line-height', 'letter-spacing', 'word-spacing', 'text-align', 'text-indent', 'text-transform', 'white-space', 'word-break', 'overflow-wrap', 'tab-size', 'direction', '-webkit-font-smoothing'];
const STATE = /:(hover|focus|focus-visible|focus-within|active|disabled|checked)\b|::(placeholder|selection|-webkit-[\w-]+)/;
const parts = (selector: string) => selector.split(/,(?![^(]*\))/).map((s) => s.trim());

/**
 * The rules of the app's style sheets that these slides use, each limited to `.sheet`. Together with the slides they are all a page needs
 * to look like the app, whatever later versions of the app or of the archive look like, and they reach nothing outside a slide.
 */
export function slideCss(sheets: HTMLElement[], page: HTMLElement): { css: string; fonts: string[] } {
  const used = (selector: string) => { const plain = selector.replace(/::?(before|after|marker|first-letter|first-line)\b/g, '') || '*'; return sheets.some((s) => s.querySelector(plain)); };
  const around = getComputedStyle(page), rules: string[] = [], faces: { family: string; text: string }[] = [], variables: string[] = [];
  for (const sheet of document.styleSheets) for (const r of sheet.cssRules) {
    if (r instanceof CSSFontFaceRule) faces.push({ family: r.style.getPropertyValue('font-family').replace(/["']/g, ''), text: r.cssText });
    if (!(r instanceof CSSStyleRule)) continue; // @media print and the like belong to the app
    if (r.selectorText === ':root') { variables.push(r.style.cssText); continue; }
    const match = parts(r.selectorText).filter((s) => !/^(html|body|#root)\b/.test(s) && !STATE.test(s) && used(s));
    if (match.length) rules.push(`${match.map((s) => (s === '*' ? '.sheet,.sheet *' : `.sheet ${s}`)).join(',')}{${r.style.cssText}}`);
  }
  const html = sheets.map((s) => s.outerHTML).join(''), fonts = new Set<string>();
  const kept = faces.filter((f) => html.includes(f.family) || rules.some((r) => r.includes(f.family))).map((f) => f.text
    .replace(/local\([^)]*\),?\s*/g, '').replace(/font-display:\s*\w+/, 'font-display: swap')
    .replace(/url\(["']?[^"')]*?([\w.-]+\.woff2)["']?\)/g, (_, name: string) => { fonts.add(name); return `url("../../fonts/${name}")`; }));
  const base = `.sheet{all:initial;display:block;position:absolute;left:0;top:0;width:1280px;height:720px;overflow:hidden;color-scheme:light;-webkit-text-size-adjust:none;text-size-adjust:none;${INHERITED.map((p) => `${p}:${around.getPropertyValue(p)}`).join(';')};${variables.join(' ')}}`;
  // In the app a slide in a preview does not react to the pointer. In the archive its links and pictures do.
  return { css: [...kept, base, ...rules, FROZEN_CSS, '.sheet a[href]{pointer-events:auto;cursor:pointer}.sheet .el-img{pointer-events:auto;user-select:auto;-webkit-user-select:auto}'].join('\n'), fonts: [...fonts].sort() };
}
