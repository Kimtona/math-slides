/**
 * Line breaks and block heights become part of a published page, so a browser with slightly different text widths (Safari) shows the
 * same lines as the app. Runs on the mounted print DOM, which is thrown away afterwards. The break itself is drawn by `.bk::after`
 * (FROZEN_CSS): it is on the screen, but not in copied text or in the browser's search.
 */
export const FROZEN_CSS = '.sheet .bk{white-space:pre-wrap}@supports (font:-apple-system-body){.sheet .bk::after{content:"\\a"}}';

const BLOCKS = ['.el p', '.todo-text', '.img-caption', '.footer-ref', '.ablock-head', '.el li'].map((s) => `#print-root ${s}`).join(',');
interface Break { node: Node; at: number }
const px = (n: number) => `${Math.round(n * 100) / 100}px`;

/** Where the browser begins a new line inside a block. */
function breaksOf(block: HTMLElement): Break[] {
  const found: Break[] = [], range = document.createRange();
  let last: DOMRect | null = null;
  const place = (box: DOMRect | undefined, node: Node, at: number) => {
    if (!box || (!box.width && !box.height)) return;
    if (last && box.left < last.right - 1 && box.bottom > last.bottom - 1 && box.top > last.top) found.push({ node, at });
    last = box;
  };
  const text = (t: Text) => {
    for (let i = 0; i < t.length;) {
      const size = t.data.codePointAt(i)! > 0xffff ? 2 : 1;
      if (t.data[i] === '\n') last = null;
      else if (!/\s/.test(t.data[i])) {
        range.setStart(t, i); range.setEnd(t, i + size);
        place([...range.getClientRects()].filter((r) => r.width > 0.01).pop(), t, i);
      }
      i += size;
    }
  };
  const walk = (n: Node) => {
    for (const c of [...n.childNodes]) {
      if (c instanceof Text) text(c);
      else if (!(c instanceof Element)) continue;
      else if (c.tagName === 'BR') last = null;
      else if (c.matches('.math-inline')) place((c.querySelector('svg') ?? c).getBoundingClientRect(), c, 0);
      else walk(c);
    }
  };
  walk(block);
  return found;
}

function insertBreak({ node, at }: Break) {
  const mark = document.createElement('span');
  mark.className = 'bk';
  /** The space before the break moves into it: visible nowhere, still there when the text is copied. */
  const takeSpace = (t: Text) => { const kept = t.data.replace(/ +$/, ''); if (kept !== t.data) { t.data = kept; mark.textContent = ' '; } };
  let next: ChildNode;
  if (node instanceof Text) { next = node.splitText(at); takeSpace(node); } else { next = node as Element; if (node.previousSibling instanceof Text) takeSpace(node.previousSibling); }
  if (!mark.textContent) mark.append(document.createElement('wbr'));
  next.before(mark);
}

export function freezeLines() {
  const blocks = [...document.querySelectorAll<HTMLElement>(BLOCKS)].filter((b) => b.tagName === 'LI' || !b.querySelector('p'))
    .map((b) => ({ b, breaks: b.tagName === 'LI' ? [] : breaksOf(b), height: b.getBoundingClientRect().height }));
  // A large bullet pushes a nested list down in Chromium but not in Safari: such lists get the place they have here.
  const nested = [...document.querySelectorAll<HTMLElement>('#print-root .el li > *')].map((list) => {
    const item = list.parentElement!, a = list.getBoundingClientRect(), o = item.getBoundingClientRect();
    return { list, item, x: a.left - o.left, y: a.top - o.top, w: a.width, gap: a.top - (list.previousElementSibling?.getBoundingClientRect().bottom ?? o.top) };
  });
  const moved = new Set(nested.filter((n) => n.gap > 1).map((n) => n.item));
  for (const n of nested.filter((x) => moved.has(x.item))) {
    n.item.style.position = 'relative';
    Object.assign(n.list.style, { position: 'absolute', top: px(n.y), left: px(n.x), width: px(n.w), margin: '0', boxSizing: 'border-box' });
  }
  for (const { b, breaks, height } of blocks) {
    breaks.reverse().forEach(insertBreak); // from the end: the places before stay valid
    if (!b.matches('.footer-ref, .img-caption')) b.style.height = px(height);
    if (b.tagName !== 'LI') b.style.whiteSpace = 'pre';
  }
}
