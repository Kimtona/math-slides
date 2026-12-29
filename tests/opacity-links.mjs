/** Opacity together with links and title slides: the features of 1.5.0 on the same objects.
 * Real Electron window on a disposable profile. Run: node tests/opacity-links.mjs (needs a graphical session). With MATHSLIDES_TEST_OUTPUT the PDF, PPTX and screenshots are kept.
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
const profile = makeTempDir('mathslides-opacity-links-');
const probe = netServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const debugPort = probe.address().port;
await new Promise((r) => probe.close(r));
const server = await createServer({ root, configLoader: 'runner', cacheDir: path.join(profile, 'vite'), server: { host: '127.0.0.1', port: 5225, strictPort: true } });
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
  electron = spawn(require('electron'), [wrapper, `--remote-debugging-port=${debugPort}`], { cwd: root, env: testElectronEnv({ ELECTRON_DEV_URL: 'http://127.0.0.1:5225' }), stdio: ['ignore', 'pipe', 'pipe'] });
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
async function typeOpacity(v) {
  await evaluate(`(() => { const t = document.querySelector('${FIELD}'); t.focus(); t.select(); })()`); await send('Input.insertText', { text: String(v) });
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter' }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter' }); await pause(200);
}
const op = (c) => evaluate(`colors.opacityOf(${JSON.stringify(c)})`);
const near = async (c, v, why) => assert.ok(Math.abs((await op(c)) - v) <= 2, `${why}: ${c} is not about ${v}%`);

const key = async (k, code = k, extra = {}) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, ...extra }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, ...extra }); await pause(200); };
const cmd = (k, extra = 0) => key(k, 'Key' + k.toUpperCase(), { modifiers: (process.platform === 'darwin' ? 4 : 2) + extra, windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0) });
const range = (a, b) => run(`active().commands.setTextSelection({ from: ${a}, to: ${b} }); active().view.focus()`);
const button = (label) => evaluate(`[...document.querySelectorAll('.link-popover button')].find((b) => b.textContent.startsWith('${label}')).click()`).then(() => pause());
const webLink = async (url) => { await cmd('k'); await send('Input.insertText', { text: url }); await key('Enter', 'Enter', { windowsVirtualKeyCode: 13, text: '\r' }); };
const mark = (n, name) => n.marks?.find((m) => m.type === name)?.attrs;
const nodes = async () => (await evaluate('active().getJSON()')).content[0].content.map((n) => ({ text: n.text, color: mark(n, 'textStyle')?.color ?? null, highlight: mark(n, 'highlight')?.color ?? null, link: mark(n, 'userLink')?.href ?? null }));
const boxes = async () => Object.fromEntries((await cur()).elements.map((e) => [e.slot.area, [e.x, e.y, e.w, e.h]]));
const area = async (a) => (await cur()).elements.find((e) => e.slot?.area === a);
const css = (root, id) => evaluate(`(() => { const p = document.querySelector('${root} [data-el-id="${id}"] p'); return colors.parseColor(getComputedStyle(p).color); })()`);

try {
  await launch();
  await run(`(async () => { const st = store.getState(), d = defaults, { saveAsset } = await import('/src/store/persistence.ts');
    const c = document.createElement('canvas'); c.width = 400; c.height = 200; c.getContext('2d').fillStyle = '#7aa7e8'; c.getContext('2d').fillRect(0, 0, 400, 200);
    st.addAsset({ id: 'asset', mime: 'image/png', dataUrl: c.toDataURL('image/png'), width: 400, height: 200 }); saveAsset(store.getState().assets.asset);
    const slide = (id, ...elements) => ({ id, background: '#FFFFFF', notes: '', elements });
    st.commit((x) => { x.slides = [slide('one', { ...d.newText(100, 60, { w: 900, doc: d.textDoc('faded linked plain') }), id: 'txt' }, { id: 'pic', type: 'image', assetId: 'asset', x: 500, y: 300, w: 400, h: 200, radius: 20, borderColor: '#DC2626' }), slide('two', { ...d.newText(100, 60, { doc: d.textDoc('Two') }), id: 't2' })]; });
    st.goToSlide('one'); st.startEditing('txt'); })()`); await until(() => evaluate('!!active()'), 'editor');

  // --- a color with opacity, then a link on it ---
  await range(1, 6); await open(TEXT); await typeOpacity(50); await pick('Standard Red'); await open(HILITE); await typeOpacity(40); await pick('Standard Yellow');
  assert.deepEqual((await nodes())[0], { text: 'faded', color: '#DC262680', highlight: '#FACC1566', link: null });
  await range(1, 6); await webLink('example.com');
  assert.deepEqual((await nodes())[0], { text: 'faded', color: '#DC262680', highlight: '#FACC1566', link: 'https://example.com' }, 'the link changes neither color nor opacity');
  await cmd('z'); assert.equal((await nodes())[0].link, null, 'undo takes the link only'); assert.equal((await nodes())[0].color, '#DC262680'); await cmd('z', 8); assert.equal((await nodes())[0].link, 'https://example.com');
  // --- a link, then opacity: it keeps its blue and its target ---
  await range(7, 13); await cmd('k'); await button('슬라이드'); await button('2'); assert.equal((await nodes())[2].link, '#slide-two');
  await range(7, 13); await open(TEXT); await typeOpacity(60); await close();
  assert.deepEqual((await nodes())[2], { text: 'linked', color: '#1A62D699', highlight: null, link: '#slide-two' });
  await cmd('z'); assert.deepEqual((await nodes())[2], { text: 'linked', color: null, highlight: null, link: '#slide-two' }, 'one undo takes the opacity only'); await cmd('z', 8);
  // --- removing a link leaves the look ---
  await range(3, 3); await cmd('k'); await button('제거'); assert.deepEqual((await nodes())[0], { text: 'faded', color: '#DC262680', highlight: '#FACC1566', link: null }); await cmd('z');
  await run('store.getState().stopEditing()');
  await run(`store.getState().select(['pic'])`); await cmd('k'); await button('슬라이드'); await button('2'); await open(BOX_BORDER); await typeOpacity(50); await close();
  assert.deepEqual([(await el('pic')).link, (await el('pic')).borderColor], ['#slide-two', '#DC262680'], 'a picture: link and border opacity');
  const inner = (root) => evaluate(`(() => { const at = (t) => { const w = document.createTreeWalker(document.querySelector('${root} [data-el-id="txt"]'), 4); for (let n; (n = w.nextNode());) if (n.data === t) return [colors.parseColor(getComputedStyle(n.parentElement).color), n.parentElement.closest('a')?.getAttribute('href')]; }; return [at('faded'), at('linked')]; })()`);
  // --- the underline has the color and opacity of its text; a link without a color keeps the blue one ---
  await run(`(() => { const st = store.getState(), url = 'https://example.com', run = (text, color, ...more) => ({ type: 'text', text, marks: [{ type: 'userLink', attrs: { href: url } }, ...more, ...(color ? [{ type: 'textStyle', attrs: { color } }] : [])] });
    st.commit((x) => { const s = x.slides[0]; s.elements.push({ ...defaults.newText(100, 560, { w: 900, doc: { type: 'doc', content: [{ type: 'paragraph', content: [run('site '), run('green', '#16A34A'), run(' and '), run('violet', '#9333EA40'), run('under', '#EA580C', { type: 'underline' })] }] } }), id: 'mix' }); }); st.select([]); })()`);
  const lines = (root, id) => evaluate(`(() => { const box = document.querySelector('${root} [data-el-id="${id}"]'), w = document.createTreeWalker(box, 4), out = {}; for (let n; (n = w.nextNode());) { if (!n.data.trim() || !n.parentElement.closest('a')) continue;
    const drawn = []; for (let e = n.parentElement; e !== box; e = e.parentElement) if (getComputedStyle(e).textDecorationLine.includes('underline')) drawn.push(colors.parseColor(getComputedStyle(e).textDecorationColor)); out[n.data.trim()] = drawn.join(); } return out; })()`);
  const LINES = { txt: { faded: '#DC262680', linked: '#1A62D699' }, mix: { site: '#1A62D6', green: '#16A34A', and: '#1A62D6', violet: '#9333EA40', under: '#EA580C' } };
  const underlined = async (root, id, where) => assert.deepEqual(await lines(root, id), LINES[id], `${where}: exactly one underline, in the color of the text`);
  for (const id of ['txt', 'mix']) {
    await underlined('.slide.editable', id, 'editor'); await underlined('.thumb-inner', id, 'thumbnail');
    await run(`store.getState().startEditing('${id}')`); await until(() => evaluate('!!active()'), 'editor'); await underlined('.slide.editable', id, 'while editing'); await run('store.getState().stopEditing(); store.getState().select([])');
  }
  const spot = await evaluate(`(() => { const r = document.querySelector('.slide.editable [data-el-id="txt"] a').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...spot }); await pause(); await underlined('.slide.editable', 'txt', 'under the mouse'); await shot('underline');
  const want = [['#DC262680', 'https://example.com'], ['#1A62D699', '#slide-two']];
  assert.deepEqual(await inner('.slide.editable'), want); assert.deepEqual(await inner('.thumb-inner'), want, 'thumbnail');
  await run(`store.getState().select([]); store.setState({ presenting: true })`); await pause(300); assert.deepEqual(await inner('.presenter'), want, 'presenter'); for (const id of ['txt', 'mix']) await underlined('.presenter', id, 'presenter');
  await click('.presenter a[href="#slide-two"].user-link'); assert.equal(await evaluate(`document.querySelector('.presenter-count').textContent`), '2 / 2', 'the translucent link works'); await run(`store.setState({ presenting: false }); store.getState().goToSlide('two')`);
  console.log('PASS opacity and links on the same text, in either order; a linked picture with a translucent border');

  // --- title slides: color and opacity of all four texts, places unchanged ---
  const TEXTS = { eyebrow: 'Conference 2026', title: 'A title for the talk', meta: 'Its subtitle', details: 'Speaker, University' };
  const addCover = (preset) => run(`(async () => { const { newLayoutSlide } = await import('/src/model/layout/slides.ts'), st = store.getState(); st.addSlide(undefined, newLayoutSlide('${preset}'));
    st.addElements(Object.entries(${JSON.stringify(TEXTS)}).map(([a, t]) => ({ ...defaults.newText(0, 0, { doc: defaults.textDoc(t) }), slot: { area: a, order: 0 } }))); st.select([]); })()`);
  for (const preset of ['title', 'title-left']) {
    await addCover(preset); assert.equal((await cur()).layout.cover, 'full'); assert.equal((await cur()).elements.length, 4);
    const places = await boxes(), other = (await area('meta')).style.color;
    for (const [a, label, base, v] of [['eyebrow', 'Standard Blue', '#2563EB', 50], ['title', 'Standard Purple', '#9333EA', 75], ['details', 'Standard Green', '#16A34A', 25]]) {
      const id = (await area(a)).id, p = await past(); await run(`store.getState().select(['${id}'])`);
      await open(TEXT); await typeOpacity(v); await pick(label); assert.equal(await past(), p + 2, 'opacity and color: one step each');
      const c = (await area(a)).style.color; assert.ok(c.startsWith(base)); assert.equal(await op(c), v); assert.equal(await css('.slide.editable', id), c, a + ' is drawn so');
    }
    assert.deepEqual(await boxes(), places, 'no text moved'); assert.equal((await area('meta')).style.color, other, 'the subtitle keeps the design');
    const id = (await area('details')).id; await run(`store.getState().select(['${id}'])`); await open(HILITE); await typeOpacity(30); await pick('Standard Yellow'); await open(BOX_FILL); await typeOpacity(20); await pick('Standard Cyan');
    assert.equal((await area('details')).style.fill, '#06B6D433'); assert.deepEqual(await boxes(), places);
    const before = await cur(); await run(`store.getState().setLayout('${preset === 'title' ? 'title-left' : 'title'}')`);
    for (const a of ['eyebrow', 'title', 'details']) assert.equal((await area(a)).style.color, before.elements.find((e) => e.slot.area === a).style.color, 'kept in the other title layout: ' + a);
    await run('store.getState().undo()'); assert.deepEqual((await cur()).elements, before.elements); await shot('cover-' + preset);
  }
  // A title on the band of a theme color is shown in the readable color: fading it keeps that color.
  await addCover('title'); await run(`store.getState().commit((d) => { d.themeColor = '#1E3A8A'; })`);
  const title = (await area('title')).id, seen = await css('.slide.editable', title); await run(`store.getState().select(['${title}'])`); await open(TEXT); await typeOpacity(80); await close();
  assert.equal(await css('.slide.editable', title), await evaluate(`colors.withOpacity('${seen}', 80)`)); await run('store.getState().undo(); store.getState().undo()');
  // A title slide saved by 1.4.0 stays one with two areas.
  await run(`(() => { const st = store.getState(); st.commit((d) => { const s = d.slides.find((x) => x.id === st.currentSlideId); delete s.layout.cover; s.elements = s.elements.filter((e) => ['title', 'meta'].includes(e.slot.area)); }); })()`);
  const old = await boxes(); await run(`store.getState().select(['${title}'])`); await open(TEXT); await typeOpacity(50); await close();
  assert.equal(await op((await area('title')).style.color), 50); assert.equal((await cur()).layout.cover, undefined); assert.deepEqual(await boxes(), old);
  console.log('PASS title slides: color, opacity, highlight and background of each text; nothing moves; earlier title slides stay as they are');

  // --- exports, after a restart ---
  await settled(); const saved = await evaluate('JSON.stringify(store.getState().deck)'); await quit(); await launch(); assert.equal(await evaluate('JSON.stringify(store.getState().deck)'), saved, 'everything survives a restart');
  await run(`import('/src/export/run.ts').then((m) => m.exportPdf())`); const pdf = await readFile(path.join(profile, 'out.pdf')), text = pdf.toString('latin1'); if (shotDir) await writeFile(path.join(shotDir, 'links-opacity.pdf'), pdf);
  assert.equal((text.match(/\/Subtype\s*\/Link/g) ?? []).length, 8, 'PDF: seven runs and a picture'); assert.ok(text.includes('/ca '));
  await run(`import('/src/export/run.ts').then((m) => m.exportPptx())`); await until(() => evaluate('Object.keys(testFiles).length'), 'pptx', 40000);
  const bytes = Buffer.from(await evaluate('Object.values(testFiles)[0]')); if (shotDir) await writeFile(path.join(shotDir, 'links-opacity.pptx'), bytes);
  const zip = await JSZip.loadAsync(bytes), xml = await zip.file('ppt/slides/slide1.xml').async('string'), rels = await zip.file('ppt/slides/_rels/slide1.xml.rels').async('string');
  const runOf = (t) => xml.match(new RegExp(`<a:r>(?:(?!</a:r>)[\\s\\S])*<a:t>${t}</a:t>`))[0], to = (r) => rels.match(new RegExp(`<Relationship [^>]*Id="${r.match(/hlinkClick r:id="(rId\d+)"/)[1]}"[^>]*>`))[0];
  const alpha = (r, wrap) => r.match(new RegExp(`<a:${wrap}><a:srgbClr val="(\\w+)"><a:alpha val="(\\d+)"/>`))?.slice(1).join();
  assert.equal(alpha(runOf('faded'), 'solidFill'), 'DC2626,50000'); assert.equal(alpha(runOf('faded'), 'highlight'), 'FACC15,40000'); assert.match(to(runOf('faded')), /https:\/\/example\.com/);
  assert.equal(alpha(runOf('linked'), 'solidFill'), '1A62D6,60000'); assert.match(to(runOf('linked')), /slide2\.xml/); assert.ok(!xml.includes(';highlight='));
  for (const t of ['faded', 'linked', 'green', 'violet', 'under']) { const r = runOf(t); assert.match(r, /u="sng"/, 'PPTX underlines ' + t); assert.ok(!r.includes('<a:uFill'), 'in the color of the text'); }
  assert.equal(alpha(runOf('violet'), 'solidFill'), '9333EA,25000');
  assert.match(xml.match(/<p:pic>[\s\S]*?<\/p:pic>/)[0], /hlinksldjump[\s\S]*prst="roundRect"/, 'picture: link and rounded corners'); assert.ok(/name="Instance Border"[\s\S]*?DC2626"><a:alpha val="50000"/.test(xml), 'and its border');
  const cover = await zip.file('ppt/slides/slide3.xml').async('string'); for (const [c, v] of [['2563EB', 50], ['9333EA', 75], ['16A34A', 25], ['06B6D4', 20]]) assert.ok(cover.includes(`<a:srgbClr val="${c}"><a:alpha val="${v * 1000}"/>`), 'title slide ' + c);
  console.log('PASS PDF and PPTX: links and opacity together'); console.log('opacity-links: ok');
} finally { await quit(); await server.close(); }
