/** Opacity of highlight, text, box and border colors: palette, undo, storage, presenter, PDF and PPTX.
 * Real Electron window on a disposable profile. Run: node tests/color-opacity.mjs (needs a graphical session). With MATHSLIDES_TEST_OUTPUT the PDF, PPTX and screenshots are kept.
 */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createServer as netServer } from 'node:net';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import { testElectronEnv } from './electron-env.mjs';
import JSZip from 'jszip';
import { makeTempDir } from './tmp-utils.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const profile = makeTempDir('mathslides-opacity-');
const probe = netServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const debugPort = probe.address().port;
await new Promise((r) => probe.close(r));
const server = await createServer({ root, configLoader: 'runner', cacheDir: path.join(profile, 'vite'), server: { host: '127.0.0.1', port: 5223, strictPort: true } });
await server.listen();
const wrapper = path.join(profile, 'main.cjs');
await writeFile(wrapper, `const { app, dialog } = require('electron'); app.setPath('userData', ${JSON.stringify(profile)}); dialog.showSaveDialog = async () => ({ canceled: false, filePath: ${JSON.stringify(path.join(profile, 'out.pdf'))} }); require(${JSON.stringify(path.join(root, 'electron/main.cjs'))});\n`);

let electron, socket, id = 0;
const pending = new Map();
const pause = (ms = 150) => new Promise((r) => setTimeout(r, ms));
async function until(fn, message, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) { try { const v = await fn(); if (v) return v; } catch {} await pause(100); }
  throw new Error(message);
}
const send = (method, params = {}) => new Promise((resolve, reject) => { const key = ++id; pending.set(key, { resolve, reject }); socket.send(JSON.stringify({ id: key, method, params })); });
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function launch() {
  electron = spawn(require('electron'), [wrapper, `--remote-debugging-port=${debugPort}`], { cwd: root, env: testElectronEnv({ ELECTRON_DEV_URL: 'http://127.0.0.1:5223' }), stdio: ['ignore', 'pipe', 'pipe'] });
  electron.stderr.on('data', () => {});
  const target = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find((t) => t.type === 'page'), 'debug target');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => socket.addEventListener('open', r, { once: true }));
  socket.addEventListener('message', (e) => { const d = JSON.parse(e.data); const p = pending.get(d.id); if (p) { pending.delete(d.id); d.error ? p.reject(Error(d.error.message)) : p.resolve(d.result); } });
  await send('Runtime.enable');
  await until(() => evaluate(`!!document.querySelector('.propsbar')`), 'app mount');
  await evaluate(`(async () => {
    window.store = (await import('/src/store/store.ts')).useStore; window.active = (await import('/src/editor/active.ts')).getActiveEditor;
    window.defaults = await import('/src/model/defaults.ts'); window.colors = await import('/src/model/colors.ts'); window.prefs = await import('/src/store/userPrefs.ts'); window.textFormat = await import('/src/ui/textFormat.ts');
    window.testFiles = {};
    window.showSaveFilePicker = async ({suggestedName}) => ({name:suggestedName,createWritable:async()=>({write:async(blob)=>{testFiles[suggestedName]=[...new Uint8Array(await blob.arrayBuffer())]},close:async()=>{}})});
  })()`);
}
async function quit() { socket?.close(); if (electron?.exitCode === null) { electron.kill('SIGTERM'); await new Promise((r) => electron.once('exit', r)); } }
const click = async (sel) => {
  const r = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw Error('Missing ' + ${JSON.stringify(sel)}); const r = e.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...r });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...r }); await pause(200);
};


const shotDir = process.env.MATHSLIDES_TEST_OUTPUT;
const shot = async (name) => { if (shotDir) await writeFile(path.join(shotDir, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
const run = (code) => evaluate(code).then(() => pause(200));
const cur = () => evaluate(`store.getState().deck.slides.find((s) => s.id === store.getState().currentSlideId)`);
const el = async (id) => (await cur()).elements.find((e) => e.id === id);
const past = () => evaluate('store.getState().past.length');
const settled = () => until(() => evaluate("store.getState().saveState === 'saved'"), 'autosave settled');
const TEXT = '.propsbar button[title^="글자 색 (Text Color)"]', HILITE = '.propsbar button[title^="강조 (Highlight)"]', FILL = '.propsbar button[title^="채우기 (Fill)"]', BORDER = '.propsbar button[title^="테두리 (Border)"]';
const BOX_FILL = '.propsbar button[title^="상자 배경"]', BOX_BORDER = '.propsbar button[title^="상자 테두리"]';
const SLIDER = '.palette-opacity input[type=range]', FIELD = '.palette-opacity .num';
const open = async (btn) => { await click(btn); await until(() => evaluate(`!!document.querySelector('.text-palette')`), 'palette ' + btn); };
const close = async () => { await evaluate(`document.querySelector('.text-palette') && window.dispatchEvent(new Event('resize'))`); await pause(100); };
const shown = () => evaluate(`document.querySelector('${FIELD}').value`);
const pick = (label) => click(`.text-palette .text-swatch[aria-label="${label}"]`);
const byLabel = (text) => evaluate(`[...document.querySelectorAll('.text-palette .palette-other')].find((b) => b.textContent.includes('${text}')).click()`).then(() => pause());
/** A real mouse drag of the slider, slow enough (> 500 ms) that an editor would split it into several undo steps; `during` runs before the button is released. */
async function slide(to, during) {
  const g = await evaluate(`(() => { const e = document.querySelector('${SLIDER}'), r = e.getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, w: r.width, v: Number(e.value) }; })()`);
  const at = (v) => g.x + 8 + (g.w - 16) * v / 100, mouse = (type, v) => send('Input.dispatchMouseEvent', { type, x: at(v), y: g.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  await mouse('mousePressed', g.v);
  for (let k = 1; k <= 7; k++) { await mouse('mouseMoved', g.v + (to - g.v) * k / 7); await pause(100); }
  await during?.();
  await mouse('mouseReleased', to); await pause(150);
}
async function typeOpacity(v) {
  await evaluate(`(() => { const t = document.querySelector('${FIELD}'); t.focus(); t.select(); })()`); await send('Input.insertText', { text: String(v) });
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter' }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter' }); await pause(200);
}
const op = (c) => evaluate(`colors.opacityOf(${JSON.stringify(c)})`);
const near = async (c, v, why) => assert.ok(Math.abs((await op(c)) - v) <= 2, `${why}: ${c} is not about ${v}%`);
const inEditor = (code) => run(`(() => { const e = active(); ${code} })()`);
const undoKey = (shift) => send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'z', code: 'KeyZ', modifiers: 4 + (shift ? 8 : 0), windowsVirtualKeyCode: 90 }).then(() => pause(200));
const runs = (doc) => { const out = []; const walk = (n) => { if (n.type === 'text' || n.type === 'mathInline') out.push([n.text ?? '$' + n.attrs.latex, ...['textStyle', 'highlight'].map((k) => n.marks?.find((m) => m.type === k)?.attrs.color ?? null)]); n.content?.forEach(walk); }; walk(doc); return out; };

try {
  await launch();
  // --- model ---
  assert.deepEqual(await evaluate(`(() => { const c = colors; return [
    Array.from({ length: 101 }, (_, p) => c.opacityOf(c.withOpacity('#1F77B4', p))).every((v, p) => v === p),
    c.withOpacity('#1F77B4', 50), c.withOpacity('#1F77B480', 100), c.withOpacity('#1f77b4', 100), c.withOpacity('rgba(31, 119, 180, 0.5)', 0), c.opacityOf('rgb(1, 2, 3)'), c.opaque('#1F77B400'),
    c.parseColor('#1f77b4ff'), c.parseColor('#12345'), c.normalizeTextColor('rgba(31, 119, 180, 0.502)'), c.normalizeTextColor('Red'), c.parseHex('#1F77B480') ]; })()`),
  [true, '#1F77B480', '#1F77B4', '#1f77b4', '#1F77B400', 100, '#1F77B4', '#1F77B4', null, '#1F77B480', 'red', null]);
  console.log('PASS color + opacity in one string; opaque colors are written as before');

  await run(`store.getState().addSlide()`);
  await run(`(() => { const st = store.getState(), s = st.deck.slides.find((x) => x.id === st.currentSlideId); st.setLayout('blank'); st.updateElements([], () => {}); })()`);
  await run(`(() => { const d = defaults, st = store.getState(); st.addElements([
    { ...d.newShape('roundRect', 60, 330, 300, 160), id: 'shape', fill: '#3B82F6', stroke: '#DC2626', strokeWidth: 12 },
    { ...d.newText(60, 80, { w: 620, doc: d.textDoc('Alpha beta gamma delta') }), id: 'text' }]); })()`);

  // --- fill and border of a shape: every value, live on the slide, one undo step per drag ---
  await run(`store.getState().select(['shape'])`);
  for (const [btn, key, svg, color] of [[FILL, 'fill', 'fill', '#3B82F6'], [BORDER, 'stroke', 'stroke', '#DC2626']]) {
    await open(btn);
    assert.equal(await shown(), '100', 'colors saved before are opaque');
    assert.deepEqual(await evaluate(`(() => { const all = [...document.querySelector('.text-palette').children].map((e) => e.className); const i = all.indexOf('palette-opacity'); return [all[i - 1], all[i + 1]]; })()`), ['my-colors', 'palette-other'], 'between the colors and None / Other Colors');
    const p = await past();
    await slide(40, async () => {
      await shot('palette-' + key);
      await near((await el('shape'))[key], 40, 'live'); assert.equal(await past(), p, 'no undo step while dragging');
      assert.equal(await evaluate(`document.querySelector('.slide.editable [data-el-id=shape] .shape-svg rect').getAttribute('${svg}')`), (await el('shape'))[key], 'drawn while dragging');
    });
    assert.equal(await past(), p + 1, 'one drag = one undo step'); assert.ok((await el('shape'))[key].startsWith(color));
    const faded = (await el('shape'))[key];
    await undoKey(); assert.equal((await el('shape'))[key], color, '⌘Z with the palette still open'); await undoKey(true); assert.equal((await el('shape'))[key], faded, 'redo');
    for (const v of [0, 25, 50, 75, 100]) { await typeOpacity(v); const c = (await el('shape'))[key]; assert.equal(await op(c), v); assert.equal(c.slice(0, 7), color); assert.equal(await shown(), String(v)); }
    assert.equal((await el('shape'))[key], color, '100% is stored like any opaque color');
    await typeOpacity(250); assert.equal(await shown(), '100', 'limited to 100');
    await typeOpacity(30); await pick('Standard Green'); // closes, like before
    assert.equal(await evaluate(`!!document.querySelector('.text-palette')`), false);
    assert.equal(await op((await el('shape'))[key]), 30, 'another color keeps the opacity'); assert.ok((await el('shape'))[key].startsWith('#16A34A'));
    await open(btn); assert.equal(await shown(), '30', 'and can be edited again');
    assert.equal(await evaluate(`[...document.querySelectorAll('.text-swatch.selected')].some((e) => e.getAttribute('aria-label') === 'Standard Green')`), true, 'its color stays marked');
    await typeOpacity(0); assert.notEqual((await el('shape'))[key], null, '0% is not "no color"');
    assert.equal(await evaluate(`!!document.querySelector('${btn} .swatch.none')`), false, 'and looks different in the toolbar');
    await byLabel(btn === FILL ? 'None' : '없음'); assert.equal((await el('shape'))[key], null, 'None removes the color');
    // No color yet: the opacity is set first and used by the next color.
    await open(btn); const q = await past(); await typeOpacity(60); assert.equal(await past(), q, 'nothing to change yet'); await pick('Standard Blue'); assert.equal((await el('shape'))[key], '#2563EB99');
  }
  console.log('PASS shape fill and border: 0–100%, live, one undo step per drag, color and opacity independent, 0% ≠ None');

  // --- background and border of a text box; text and highlight of whole boxes ---
  await run(`store.getState().select(['text'])`);
  await open(BOX_FILL); await pick('Standard Yellow'); await open(BOX_FILL); await slide(50); await near((await el('text')).style.fill, 50, 'box background'); await close();
  await open(BOX_BORDER); await pick('Standard Red'); await open(BOX_BORDER); await typeOpacity(25); assert.equal((await el('text')).borderColor, '#DC262640'); await close();
  await run(`store.getState().updateElements(['text'], (e) => { e.doc = { type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text: 'Alpha ' }, { type: 'text', text: 'beta ', marks: [{ type: 'textStyle', attrs: { color: '#DC2626' } }] }, { type: 'text', text: 'gamma ', marks: [{ type: 'highlight', attrs: { color: '#FACC15' } }, { type: 'bold' }] },
    { type: 'text', text: 'delta ', marks: [{ type: 'highlight', attrs: { color: '#A3E635' } }] }, { type: 'text', text: 'red ', marks: [{ type: 'textStyle', attrs: { color: 'red' } }] },
    { type: 'mathInline', attrs: { latex: 'x+y', colors: { src: 'x+y', items: [{ i: 0, c: '#2563EB' }] } } }] }] }; })`);
  let p = await past();
  await open(HILITE); assert.equal(await shown(), '100'); await slide(35); assert.equal(await past(), p + 1);
  let r = runs((await el('text')).doc); assert.equal(r[0][2], null, 'text without highlight gets none'); assert.ok(r[2][2].startsWith('#FACC15') && r[3][2].startsWith('#A3E635'), 'every highlight keeps its color'); await near(r[2][2], 35, 'highlight'); assert.equal(await op(r[3][2]), await op(r[2][2]));
  await close(); p = await past();
  await open(TEXT); await slide(60); assert.equal(await past(), p + 1);
  const t = await el('text'); r = runs(t.doc); await near(t.style.color, 60, 'box color'); assert.ok(r[1][1].startsWith('#DC2626') && r[4][1].startsWith('#FF0000')); await near(r[1][1], 60, 'run color'); await near(r[4][1], 60, 'a named color from pasted text');
  assert.ok(JSON.stringify(t.doc).includes('"c":"#2563EB') && !JSON.stringify(t.doc).includes('"c":"#2563EB"'), 'colored equation symbols too'); assert.ok(r[2][2].startsWith('#FACC15'), 'the highlight is separate');
  await close(); await run(`store.getState().undo(); store.getState().undo()`); assert.deepEqual(runs((await el('text')).doc)[2].slice(1), [null, '#FACC15']); assert.equal(await op((await el('text')).style.color), 100);
  console.log('PASS text box background and border; text and highlights of a whole box, each run keeps its color');

  // --- while editing: a selected range, one step of the editor undo per drag, the palette stays usable ---
  await run(`store.getState().updateElements(['text'], (e) => { e.doc = defaults.textDoc('Alpha beta gamma delta'); })`);
  await run(`store.getState().startEditing('text')`);
  const sel = (a, b) => inEditor(`e.commands.setTextSelection({ from: ${a}, to: ${b} })`);
  const doc = () => evaluate('active().getJSON()');
  await sel(1, 6); await open(HILITE); await pick('Standard Yellow'); await sel(12, 17); await open(HILITE); await pick('Standard Pink');
  await sel(1, 23); await open(HILITE); const before = await doc();
  await slide(45, async () => near(runs(await doc())[0][2], 45, 'live in the editor'));
  const after = await doc(); assert.deepEqual(runs(after).map((x) => x[0]), ['Alpha', ' beta ', 'gamma', ' delta']); assert.ok(runs(after)[2][2].startsWith('#EC4899')); assert.equal(runs(after)[1][2], null);
  assert.equal(await evaluate(`document.activeElement.classList.contains('ProseMirror')`), true, 'the text has the focus again');
  await undoKey(); assert.deepEqual(await doc(), before, 'one ⌘Z undoes the whole drag'); await undoKey(true); assert.deepEqual(await doc(), after, 'redo');
  await slide(70); await pick('Standard Cyan'); assert.deepEqual(runs(await doc()).map((x) => x[2].slice(0, 7)), ['#06B6D4'], 'then a color for the same selection'); await near(runs(await doc())[0][2], 70, 'with the opacity just set');
  await sel(3, 3); await open(HILITE); await typeOpacity(20); assert.equal(await op(runs(await doc())[0][2]), 20, 'caret in a highlighted passage'); await byLabel('None'); await sel(1, 23); await open(HILITE); await byLabel('None'); assert.equal(runs(await doc())[0][2], null);
  // Text color of a range; a range without a color of its own shows the box color, which becomes its own.
  await sel(1, 6); await open(TEXT); await typeOpacity(50); r = runs(await doc()); assert.deepEqual([r[0][0], r[0][1]?.slice(7), r[1][1]], ['Alpha', '80', null]);
  await open(TEXT).catch(() => {}); await close(); await sel(1, 23); await open(TEXT); assert.equal(await shown(), '', 'mixed'); await close();
  // Copy and paste goes through HTML, where the browser writes rgba().
  await sel(1, 6); await inEditor(`e.commands.insertContentAt(23, e.view.dom.querySelector('span[style*=color]').outerHTML)`);
  await inEditor(`const s = [...e.view.dom.querySelectorAll('span[style*=color]')]; if (s.length < 2) throw Error('not pasted')`); assert.equal(await op(runs(await doc()).at(-1)[1]), 50);
  await run(`store.getState().stopEditing()`);
  console.log('PASS ranges while editing: live, one undo step per drag, focus returns, mixed values, caret, HTML round trip');

  // --- symbols of an equation ---
  await run(`(() => { const st = store.getState(); st.addElements([{ ...defaults.newText(700, 80, { w: 400, doc: { type: 'doc', content: [{ type: 'mathBlock', attrs: { latex: 'a+b' } }] } }), id: 'math' }]); st.startEditing('math'); })()`);
  await inEditor(`e.commands.setNodeSelection(0)`); await run(`store.getState().setMathLeafSel({ pos: 0, leaves: [1] })`); await open(TEXT); assert.equal(await shown(), '100', 'a symbol without a color of its own');
  await typeOpacity(30); assert.deepEqual((await el('math')).doc.content[0].attrs.colors.items, [{ i: 1, c: '#0000004D' }]); await close();
  await run(`store.getState().setMathLeafSel({ pos: 0, leaves: [0, 1] })`); await open(TEXT); assert.equal(await shown(), '', 'mixed'); await pick('Standard Red');
  await run(`store.getState().setMathLeafSel({ pos: 0, leaves: [0] })`); await open(TEXT); await slide(50); await close();
  const items = (await el('math')).doc.content[0].attrs.colors.items; assert.equal(items.length, 2); await near(items[0].c, 50, 'picked symbol'); assert.equal(items[1].c, '#DC2626');
  assert.ok(await evaluate(`!!document.querySelector('.ProseMirror g[fill="${items[0].c}"]')`), 'drawn'); await run(`store.getState().stopEditing()`);
  console.log('PASS equation symbols');

  // --- a ### line keeps the color of the design when its box is faded ---
  await run(`(() => { const st = store.getState(); st.addElements([{ ...defaults.newText(700, 200, { w: 400, doc: { type: 'doc', content: [{ type: 'paragraph', attrs: { fontSize: 25, heading: { level: 3, weight: 700 } }, content: [{ type: 'text', text: 'Heading' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'Body' }] }] } }), id: 'head' }]); st.select(['head']); })()`);
  const look = (n) => evaluate(`(() => { const s = [...document.querySelectorAll('.slide.editable [data-el-id=head] p')][${n}], w = document.createTreeWalker(s, 4).nextNode(); return colors.parseColor(getComputedStyle(w.parentElement).color); })()`);
  const heading = await look(0); await open(TEXT); await typeOpacity(50); await close();
  assert.equal(await look(0), heading + '80'); assert.equal(await op(await look(1)), 50);
  console.log('PASS headings keep their color');

  // --- My Colors ---
  await run(`store.getState().select(['shape'])`); await open(FILL); await typeOpacity(40); await byLabel('Other Colors');
  const hex = (v) => evaluate(`(() => { const t = document.querySelector('.custom-color input[aria-label="HEX color"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(t, '${v}'); t.dispatchEvent(new Event('input', { bubbles: true })); })()`).then(() => pause());
  await hex('#7C3AED'); await click('.custom-color .save-color'); await typeOpacity(100); await hex('#F97316'); await click('.custom-color .save-color');
  assert.deepEqual(await evaluate('prefs.getSavedColors()'), ['#F97316', '#7C3AED66'], 'saved with its opacity; an opaque one as before'); await typeOpacity(70);
  await click('.my-colors .text-swatch:nth-child(2)'); assert.equal((await el('shape')).fill, '#7C3AED66', 'a translucent saved color brings its opacity');
  await open(FILL); assert.equal(await evaluate(`document.querySelector('.my-colors .selected')?.title`), 'My Color (#7C3AED 40%)'); await click('.my-colors .text-swatch:nth-child(1)'); assert.equal((await el('shape')).fill, '#F9731666', 'an opaque one is a color like the others: the opacity stays');
  await run(`store.getState().select([])`); await open('.propsbar button[title^="슬라이드 배경"]'); assert.equal(await evaluate(`!!document.querySelector('.palette-opacity')`), false, 'no opacity for the slide background');
  await click('.my-colors .text-swatch:nth-child(2)'); assert.equal((await cur()).background, '#7C3AED', 'where opacity does not apply a saved color is the plain color'); await run('store.getState().undo()');
  console.log('PASS My Colors');

  // --- a deck without opacity is untouched; saved, reopened, restarted ---
  const old = await evaluate(`(() => { const s = JSON.parse(JSON.stringify(store.getState().deck)); return JSON.stringify(s); })()`); await settled();
  await quit(); await launch();
  assert.equal(await evaluate('JSON.stringify(store.getState().deck)'), old, 'everything survives a restart'); assert.deepEqual(await evaluate('prefs.getSavedColors()'), ['#F97316', '#7C3AED66']);
  console.log('PASS autosave and restart');

  // --- thumbnail, presenter, PDF pages, PPTX ---
  await run(`(() => { const st = store.getState(); st.commit((d) => { d.slides = d.slides.filter((s) => s.elements.some((e) => e.id === 'shape')); const s = d.slides[0];
    s.elements = [
      { ...defaults.newShape('rect', 0, 0, 640, 720), id: 'back', fill: '#1F77B4', stroke: null },
      ...[100, 75, 50, 25, 0].flatMap((v, i) => { const c = (h) => colors.withOpacity(h, v), y = 20 + i * 100; return [
        { ...defaults.newText(480, y, { w: 330, doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Highlight ' + v + ' across', marks: [{ type: 'highlight', attrs: { color: c('#FACC15') } }] }] }] } }), id: 'h' + v },
        { ...defaults.newText(500, y + 48, { w: 330, doc: defaults.textDoc('Text color ' + v) }), id: 't' + v },
        { ...defaults.newShape('roundRect', 840, y, 180, 84), id: 's' + v, fill: c('#16A34A'), stroke: c('#DC2626'), strokeWidth: 10, doc: defaults.textDoc('S' + v) },
        { ...defaults.newText(1050, y, { w: 200, doc: defaults.textDoc('Box ' + v) }), id: 'b' + v, borderColor: c('#9333EA') }]; }),
      { ...defaults.newText(300, 540, { w: 700, doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Inline ' }, { type: 'mathInline', attrs: { latex: 'E=mc^2', colors: { src: 'E=mc^2', items: [{ i: 0, c: '#DC2626' }] } } }, { type: 'text', text: ' code', marks: [{ type: 'code' }] }] }, { type: 'mathBlock', attrs: { latex: '\\\\left(\\\\begin{matrix}a\\\\\\\\b\\\\\\\\c\\\\end{matrix}\\\\right)=\\\\sqrt{x}' } }] } }), id: 'eq' }];
    for (const v of [100, 75, 50, 25, 0]) { s.elements.find((e) => e.id === 't' + v).style.color = colors.withOpacity('#DC2626', v); s.elements.find((e) => e.id === 'b' + v).style.fill = colors.withOpacity('#F97316', v); }
    s.elements.find((e) => e.id === 'eq').style.color = '#00000080'; }); st.select([]); })()`); await pause(400);
  const seen = (rootSel) => evaluate(`(() => { const root = document.querySelector(${JSON.stringify(rootSel)}), q = (id, s) => root.querySelector('[data-el-id=' + id + ']' + s), css = getComputedStyle; return [100, 75, 50, 25, 0].map((v) => [css(q('h' + v, ' mark')).backgroundColor, css(q('t' + v, ' p')).color, css(q('s' + v, ' rect')).fill, css(q('s' + v, ' rect')).stroke, css(q('b' + v, '')).backgroundColor, css(q('b' + v, '')).outlineColor].map(colors.opacityOf).join()); })()`);
  const want = [100, 75, 50, 25, 0].map((v) => Array(6).fill(v).join()), sid = (await cur()).id;
  assert.deepEqual(await seen('.slide.editable'), want); assert.deepEqual(await seen(`.thumb-inner [data-slide-id="${sid}"]`), want, 'thumbnail'); await shot('editor');
  await run(`store.setState({ presenting: true })`); await pause(400); assert.deepEqual(await seen(`.presenter [data-slide-id="${sid}"]`), want, 'presenter'); await shot('presenter'); await run(`store.setState({ presenting: false })`);
  await run(`store.setState({ exportMode: 'print' })`); await pause(400); assert.deepEqual(await seen(`#print-root [data-slide-id="${sid}"]`), want, 'printed page'); await run(`store.setState({ exportMode: null })`);
  await evaluate(`import('/src/export/run.ts').then((m) => m.exportPdf())`); const pdf = await readFile(path.join(profile, 'out.pdf')); if (shotDir) await writeFile(path.join(shotDir, 'opacity.pdf'), pdf);
  assert.ok(/\/ca \.?0?\.5/.test(pdf.toString('latin1')) || pdf.includes('/ca '), 'PDF with real transparency');
  await run(`import('/src/export/run.ts').then((m) => m.exportPptx())`); await until(() => evaluate('Object.keys(testFiles).length'), 'pptx', 40000);
  const bytes = Buffer.from(await evaluate('Object.values(testFiles)[0]')); if (shotDir) await writeFile(path.join(shotDir, 'opacity.pptx'), bytes);
  const zip = await JSZip.loadAsync(bytes), xml = await zip.file('ppt/slides/slide1.xml').async('string');
  assert.ok(!xml.includes(';highlight='), 'no internal markers left');
  const alphas = (hexColor, wrap) => [...xml.matchAll(new RegExp(`<a:${wrap}><a:srgbClr val="${hexColor}"(?:/>|><a:alpha val="(\\d+)"/>)`, 'g'))].map((m) => (m[1] === undefined ? 100 : m[1] / 1000));
  assert.deepEqual(alphas('FACC15', 'highlight'), [100, 75, 50, 25, 0], 'highlight'); assert.deepEqual(alphas('16A34A', 'solidFill'), [100, 75, 50, 25, 0], 'shape fill');
  assert.deepEqual([...new Set(alphas('F97316', 'solidFill'))], [100, 75, 50, 25, 0], 'box background'); assert.deepEqual([...new Set(alphas('9333EA', 'solidFill'))], [100, 75, 50, 25, 0], 'box border'); assert.deepEqual([...new Set(alphas('DC2626', 'solidFill'))].sort((a, b) => b - a), [100, 75, 50, 25, 0], 'text and shape border');
  const svgs = await Promise.all(Object.keys(zip.files).filter((f) => f.endsWith('.svg')).map((f) => zip.file(f).async('string')));
  assert.equal(svgs.length, 2); for (const s of svgs) assert.ok(/fill="#000000" fill-opacity="0.5"/.test(s) && !/#[\da-fA-F]{8}"/.test(s), 'equation'); assert.ok(svgs.some((s) => /fill="#DC2626" fill-opacity="1"/.test(s)), 'a symbol with its own color keeps its own opacity');
  console.log('PASS thumbnail, presenter, PDF and PPTX show the same opacity');
  console.log('color-opacity: ok');
} finally { await quit(); await server.close(); }
