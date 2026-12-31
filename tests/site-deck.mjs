/** A deck with every kind of element, and with everything that must not get into a published page: each of those contains "SECRET". */
import { crc32, deflateSync } from 'node:zlib';

const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out; };
/** A PNG: `paint(x, y)` gives [r, g, b]. It carries a comment, as pictures from programs and cameras do. */
export function png(w, h, paint) {
  const raw = Buffer.alloc(h * (1 + 3 * w));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(paint(x, y), y * (1 + 3 * w) + 1 + 3 * x);
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('tEXt', Buffer.from('Comment\0SECRET-png-comment')), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const asset = (id, mime, bytes, width, height) => ({ id, mime, width, height, dataUrl: `data:${mime};base64,${Buffer.from(bytes).toString('base64')}` });
const SVG = `<?xml version="1.0"?><!-- SECRET-svg-comment --><svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="600" height="300" viewBox="0 0 600 300" inkscape:export-filename="SECRET-file" onload="SECRET()">
<title>SECRET-title</title><metadata>SECRET-metadata</metadata><script>SECRET()</script><rect width="600" height="300" fill="#dde6f3"/><a href="https://example.org/SECRET"><circle cx="300" cy="150" r="90" fill="#2f6feb"/></a><path d="M20 280L580 30" stroke="#c2410c" stroke-width="6"/></svg>`;

export const t = (text, ...marks) => ({ type: 'text', text, ...(marks.length ? { marks } : {}) }), p = (...content) => ({ type: 'paragraph', content }), doc = (...content) => ({ type: 'doc', content });
const m = (type, attrs) => ({ type, ...(attrs ? { attrs } : {}) }), li = (...content) => ({ type: 'listItem', content }), math = (latex, attrs) => ({ type: 'mathInline', attrs: { latex, ...attrs } });
const style = (more) => ({ fontSize: 24, color: '#111111', align: 'left', lineHeight: 1.35, fill: null, ...more });
export const text = (id, x, y, w, d, more = {}, own) => ({ id, type: 'text', x, y, w, h: 40, style: style(own), doc: d, ...more });
const slide = (id, elements, more) => ({ id, background: '#ffffff', elements, notes: 'SECRET-notes', ...more });
const cell = (s, more) => ({ doc: doc(p(...(typeof s === 'string' ? [t(s)] : s))), ...more });
const table = (id, x, y, more) => ({ id, type: 'table', x, y, w: 540, h: 160, cols: [240, 150, 150], style: 'minimal', headerRow: true, textStyle: style({ fontSize: 20 }), rows: [[cell('Method'), cell('Error'), cell('Time')], [cell([t('Ours', m('bold'))]), cell('0.12'), cell('3 s')], [cell('Baseline'), cell('0.31'), cell('9 s')]], ...more });

export function testDeck({ id = 'deck-everything', title = 'Every element' } = {}) {
  const slides = [
    slide('s-title', [text('title', 120, 250, 1040, doc(p(t(title, m('bold')))), {}, { fontSize: 64, align: 'center' }), text('sub', 120, 380, 1040, doc(p(t('긴 한글 문장이 어디에서 줄을 바꾸는지는 글꼴의 폭에 따라 달라지기 때문에, 게시된 화면에서도 앱과 똑같은 자리에서 줄이 바뀌어야 합니다.'))), {}, { align: 'center' })], { background: '#f7f3ea' }),
    slide('s-text', [
      text('marks', 80, 60, 700, doc(p(t('bold', m('bold')), t(' '), t('italic', m('italic')), t(' '), t('under', m('underline')), t(' '), t('strike', m('strike')), t(' '), t('mark', m('highlight', { color: '#fff3a3' })), t(' '), t('code()', m('code')), t(' '), t('red 32', m('textStyle', { color: '#c2410c', fontSize: '32px' })), t(' '), t('Pretendard 글꼴', m('textStyle', { fontFamily: 'Pretendard' })), t(' '), t('Serif 명조', m('textStyle', { fontFamily: 'Noto Serif KR' }))), p(), p(t('a line'), { type: 'hardBreak' }, t('and the next')))),
      text('lists', 80, 260, 520, doc({ type: 'bulletList', content: [li(p(t('one with '), math('\\alpha^2 + \\beta'))), li(p(t('two')), { type: 'bulletList', content: [li(p(t('nested item that is long enough to need a second line in this narrow box')))] })] }, { type: 'orderedList', attrs: { start: 3 }, content: [li(p(t('three'))), li(p(t('four')))] }), {}, { paraGap: 0.4 }),
      text('tasks', 660, 260, 520, doc({ type: 'todoItem', attrs: { checked: true }, content: [t('done')] }, { type: 'todoItem', attrs: { checked: false }, content: [t('to do')] }, { type: 'blockquote', content: [p(t('A quotation of someone.'))] }, { type: 'callout', attrs: { icon: '💡' }, content: [p(t('A callout with an icon.'))] })),
    ], { reference: 'Handbook, 2020' }),
    slide('s-blocks', [
      text('theorem', 80, 60, 540, doc({ type: 'academicBlock', attrs: { type: 'theorem', title: 'Pythagoras' }, content: [p(t('For a right triangle '), math('a^2+b^2=c^2'), t('.'))] }, { type: 'academicBlock', attrs: { type: 'example', title: '' }, content: [p(t('3, 4, 5'))] })),
      text('code', 660, 60, 540, doc({ type: 'codeBlock', attrs: { language: 'python' }, content: [t('def f(x):\n    # a comment\n    return x ** 2')] })),
      text('math', 80, 380, 1100, doc({ type: 'mathBlock', attrs: { latex: '\\int_0^1 \\frac{\\sin x}{x}\\,dx = \\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} % SECRET-tex-comment\n' } }, p(math('a+b', { colors: { src: 'a+b', items: [{ i: 0, c: '#ff0000' }] } })))),
    ]),
    slide('s-pictures', [
      { id: 'photo', type: 'image', assetId: 'photo', x: 60, y: 60, w: 360, h: 240, caption: 'Figure 1: the whole picture', borderColor: '#111111' },
      { id: 'cropped', type: 'image', assetId: 'photo', x: 460, y: 60, w: 240, h: 240, crop: { x: 0, y: 0, w: 0.4, h: 0.6 }, radius: 40 },
      { id: 'vector', type: 'image', assetId: 'drawing', x: 740, y: 60, w: 480, h: 240, link: 'https://example.org/figure' },
      { id: 'edge', type: 'image', assetId: 'photo', x: 1100, y: 420, w: 360, h: 240 },
      { id: 'again', type: 'image', assetId: 'photo', x: 60, y: 400, w: 360, h: 240 },
      { id: 'cutvector', type: 'image', assetId: 'drawing', x: 500, y: 420, w: 240, h: 120, crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } },
      { id: 'beside', type: 'image', assetId: 'photo', x: 1400, y: 60, w: 100, h: 100 },
      text('gone', 100, 900, 400, doc(p(t('SECRET-beside-the-slide')))),
      { ...text('notdrawn', 100, 100, 400, doc(p(t('SECRET-cropped-mark')))), cropped: true },
    ]),
    slide('s-shapes', [
      { id: 'rect', type: 'shape', shape: 'rect', x: 80, y: 80, w: 200, h: 120, fill: '#e8f0fe', stroke: '#2f6feb', strokeWidth: 3, radius: 0 },
      { id: 'round', type: 'shape', shape: 'roundRect', x: 320, y: 80, w: 240, h: 120, fill: '#fde8e8', stroke: null, strokeWidth: 0, radius: 24, doc: doc(p(t('text in a shape'))) },
      { id: 'ellipse', type: 'shape', shape: 'ellipse', x: 600, y: 80, w: 200, h: 120, fill: null, stroke: '#111111', strokeWidth: 2, radius: 0, caption: 'An ellipse' },
      { id: 'arrow', type: 'shape', shape: 'blockArrow', x: 840, y: 80, w: 240, h: 120, fill: '#0d9488', stroke: null, strokeWidth: 0, radius: 0 },
      { id: 'line', type: 'line', x: 80, y: 260, w: 400, h: 80, x1: 80, y1: 260, x2: 480, y2: 340, stroke: '#c2410c', strokeWidth: 4, arrowEnd: true, arrowStart: true, dashed: true },
      { id: 'emoji', type: 'emoji', x: 560, y: 250, w: 96, h: 96, emoji: '🧠' },
      table('minimal', 80, 400, { rows: [[cell('Wide', { colSpan: 2 }), cell('', { covered: true }), cell('C', { fill: '#fff3a3' })], [cell('1'), cell('2'), cell('3')]] }), table('grid', 680, 400, { style: 'grid', borderColor: '#2f6feb' }),
    ], { citations: ['arxiv:1706.03762'] }),
    slide('s-links', [text('links', 80, 80, 900, doc(p(t('to the pictures', m('userLink', { href: '#slide-s-pictures' }))), p(t('out', m('userLink', { href: 'https://example.org/page' }))), p(t('dead', m('userLink', { href: '#slide-nowhere' }))), p(t('write to me', m('userLink', { href: 'mailto:someone@example.org' }))))), table('header', 80, 420, { style: 'header' })]),
  ];
  return {
    format: 'mathslides', version: 1, savedBy: 'SECRET-program',
    deck: { version: 1, id, title, slides, themeColor: '#2f6feb', citations: { 'arxiv:1706.03762': { id: 'arxiv:1706.03762', type: 'arxiv', sourceId: '1706.03762', url: 'https://arxiv.org/abs/1706.03762', status: 'ok', title: 'Attention Is All You Need', shortCitation: 'Vaswani et al., 2017', fullCitation: 'SECRET-not-shown' } }, later: 'SECRET-unknown-field' },
    assets: {
      photo: asset('photo', 'image/png', png(300, 200, (x, y) => (x > 150 && y > 130 ? [255, 0, 255] : [x % 256, (y * 2) % 200, ((x >> 4) + (y >> 4)) % 2 ? 60 : 200])), 300, 200),
      drawing: asset('drawing', 'image/svg+xml', SVG, 600, 300), unused: asset('unused', 'image/png', png(4, 4, () => [1, 2, 3]), 4, 4),
    },
  };
}
