/** Layouts in the editor: empty areas, typing, held elements, free placement, crop, commands, overflow, theme, older decks, restart, export.
 * Real Electron window on a disposable profile. Run: node tests/layout-ui.mjs (needs a graphical session).
 */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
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
const profile = makeTempDir('mathslides-layout-ui-');
const probe = netServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const debugPort = probe.address().port;
await new Promise((r) => probe.close(r));
const server = await createServer({ root, configLoader: 'runner', cacheDir: path.join(profile, 'vite'), server: { host: '127.0.0.1', port: 5207, strictPort: true } });
await server.listen();
const wrapper = path.join(profile, 'main.cjs');
await writeFile(wrapper, `const { app } = require('electron'); app.setPath('userData', ${JSON.stringify(profile)}); require(${JSON.stringify(path.join(root, 'electron/main.cjs'))});\n`);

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
  electron = spawn(require('electron'), [wrapper, `--remote-debugging-port=${debugPort}`], { cwd: root, env: testElectronEnv({ ELECTRON_DEV_URL: 'http://127.0.0.1:5207' }), stdio: ['ignore', 'pipe', 'pipe'] });
  electron.stderr.on('data', () => {});
  const target = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find((t) => t.type === 'page'), 'debug target');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => socket.addEventListener('open', r, { once: true }));
  socket.addEventListener('message', (e) => { const d = JSON.parse(e.data); const p = pending.get(d.id); if (p) { pending.delete(d.id); d.error ? p.reject(Error(d.error.message)) : p.resolve(d.result); } });
  await send('Runtime.enable');
  await until(() => evaluate(`!!document.querySelector('.propsbar')`), 'app mount');
  await evaluate(`(async () => {
    window.store = (await import('/src/store/store.ts')).useStore; window.active = (await import('/src/editor/active.ts')).getActiveEditor;
    window.defaults = await import('/src/model/defaults.ts'); window.insert = await import('/src/canvas/insert.ts');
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

const cur = () => evaluate(`store.getState().deck.slides.find((s) => s.id === store.getState().currentSlideId)`);
const inArea = async (a) => (await cur()).elements.find((e) => e.slot?.area === a);
const type = async (text) => { await send('Input.insertText', { text }); await pause(120); };
const key = async (k, code = k, extra = {}) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, ...extra }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, ...extra }); await pause(180); };
const esc = () => key('Escape');
const run = (code) => evaluate(code).then(() => pause(200));
const hints = () => evaluate(`[...document.querySelectorAll('.area-hint')].map((h) => h.dataset.area)`);
const settled = () => until(() => evaluate("store.getState().saveState === 'saved'"), 'autosave settled');
const drag = async (sel, dx, dy) => {
  const r = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x + 12, y: r.y + 12 }; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...r });
  for (const k of [0.3, 0.7, 1]) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x: r.x + dx * k, y: r.y + dy * k });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: r.x + dx, y: r.y + dy }); await pause(200);
};
const shotDir = process.env.MATHSLIDES_TEST_OUTPUT;
const shot = async (name) => { if (shotDir) await writeFile(path.join(shotDir, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
const elSel = (id) => `.slide.editable [data-el-id="${id}"]`;
/** Stored boxes equal what is on screen: the engine's measurement and the live editor agree. */
const matches = async (why) => assert.deepEqual(await evaluate(`store.getState().deck.slides.find((s) => s.id === store.getState().currentSlideId).elements.filter((e) => e.slot && e.type !== 'image').map((e) => [e.id, Math.abs(document.querySelector('.slide.editable [data-el-id="' + e.id + '"]').offsetHeight - e.h) <= 1]).filter((x) => !x[1])`), [], 'stored height = rendered height: ' + why);

try {
  await launch();
  // --- a new presentation starts in the standard design; empty areas are editor-only ---
  assert.equal((await cur()).layout.preset, 'title');
  assert.equal((await inArea('title')).style.fontSize, 64);
  assert.deepEqual(await hints(), ['eyebrow', 'meta', 'details']);
  assert.equal(await evaluate(`document.querySelectorAll('.thumb .area-hint').length`), 0, 'no hints in thumbnails');
  await shot('01-new-deck');

  // --- content slide: click an area, type; a second title line pushes the body down ---
  await run(`store.getState().addSlide()`);
  assert.deepEqual([(await cur()).elements.length, await hints()], [0, ['title', 'body']]);
  await shot('02-empty-content');
  await click('.area-hint[data-area="body"]'); await type('첫 번째 내용'); await matches('typing the body');
  const b0 = await inArea('body'); assert.equal(b0.style.fontSize, 25); await esc();
  await click('.area-hint[data-area="title"]'); await type('제목'); const y1 = (await inArea('body')).y;
  assert.equal(y1, b0.y, 'the body starts at the same height with and without a title');
  await type(' 아주 긴 제목이라 두 줄로 넘어가야 하는 제목입니다 그래서 본문이 자동으로 아래로 내려가야 합니다'); await matches('long title');
  const y2 = (await inArea('body')).y; assert.ok(y2 > y1 + 30, `body moved down ${y1} → ${y2}`);
  await esc(); await shot('03-two-line-title');
  await run(`store.getState().undo()`);
  assert.equal((await cur()).elements.length, 1, 'typing a title is one undo step'); assert.equal((await inArea('body')).y, y1);
  await run(`store.getState().redo()`); assert.equal((await inArea('body')).y, y2);
  // Lists and equations: engine and editor agree while editing and after.
  const rich = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '문단' }, { type: 'mathInline', attrs: { latex: '\\frac{a}{b}' } }] },
    { type: 'bulletList', content: ['하나', '둘'].map((t, i) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }, ...(i ? [] : [{ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '하위' }] }] }] }])] })) },
    { type: 'callout', attrs: { icon: '💡' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'note' }] }] }, { type: 'mathBlock', attrs: { latex: 'x^2' } }, { type: 'paragraph' }] };
  const bodyId = (await inArea('body')).id;
  await run(`store.getState().updateElements(['${bodyId}'], (e) => { e.doc = ${JSON.stringify(rich)}; })`); await matches('rich body');
  await run(`store.getState().startEditing('${bodyId}')`); await matches('rich body, editing'); await esc();

  // --- an area emptied again returns to its hint; opening one without typing leaves no trace ---
  const past = await evaluate('store.getState().past.length');
  await run(`store.getState().addSlide()`); await click('.area-hint[data-area="body"]'); await esc();
  assert.equal((await cur()).elements.length, 0); assert.equal(await evaluate('store.getState().past.length'), past + 1);
  await run(`store.getState().undo()`);
  await run(`store.getState().goToSlide(store.getState().deck.slides[1].id)`);

  // --- held elements do not move; a size set by hand stays; resetting returns to the design ---
  const before = await inArea('body');
  await run(`store.getState().select(['${bodyId}'])`);
  assert.equal(await evaluate(`document.querySelectorAll('.overlay .handle').length`), 0, 'no resize handles');
  await drag(elSel(bodyId), 20, 30);
  const after = await inArea('body'); assert.deepEqual([after.x, after.y], [before.x, before.y], 'dropped in its own area: nothing changes (layout-drag.mjs covers moving)');
  assert.match(await evaluate(`document.querySelector('.toast')?.textContent ?? ''`), /자유 배치/);
  await run(`store.getState().select(['${bodyId}'])`); await key('ArrowRight'); assert.equal((await inArea('body')).x, before.x);
  await evaluate(`import('/src/ui/textFormat.ts').then((m) => m.setTextStyle({ fontSize: 30 }))`); await pause(200);
  assert.deepEqual([(await inArea('body')).style.fontSize, (await inArea('body')).styleOverrides], [30, ['fontSize']]);
  await run(`store.getState().resetStyle(['${bodyId}'])`); assert.equal((await inArea('body')).style.fontSize, 25);

  // --- free placement and back ---
  await run(`store.getState().setFree(['${bodyId}'], true)`);
  assert.equal(await inArea('body'), undefined); assert.ok((await hints()).includes('body'));
  await drag(elSel(bodyId), 90, 40);
  const moved = (await cur()).elements.find((e) => e.id === bodyId); assert.ok(moved.x > before.x + 20, 'moves freely again');
  await run(`store.getState().setFree(['${bodyId}'], false)`);
  const back = await inArea('body'); assert.deepEqual([back.id, back.x, back.y], [bodyId, before.x, before.y]);

  // --- pictures: fill the area, caption room, crop re-fits, copies are free ---
  await run(`(() => { const st = store.getState(); st.setLayout('image-right'); const c = document.createElement('canvas'); c.width = 800; c.height = 400; const g = c.getContext('2d'); g.fillStyle = '#1F4E8C'; g.fillRect(0, 0, 800, 400);
    st.addAsset({ id: 'pic', mime: 'image/png', dataUrl: c.toDataURL(), width: 800, height: 400 });
    st.addElements([{ id: 'pic1', type: 'image', assetId: 'pic', x: 0, y: 0, w: 400, h: 200, caption: '그림 1', slot: { area: 'media', order: 0 } }]); })()`);
  const pic = await inArea('media'); assert.ok(pic.w > 500 && Math.abs(pic.w / pic.h - 2) < 0.02, JSON.stringify(pic));
  await run(`store.getState().select([])`); await shot('04-image-right');
  await run(`store.getState().enterCrop('pic1')`);
  await run(`store.getState().updateElements(['pic1'], (e) => { e.crop = { x: 0, y: 0, w: 0.5, h: 1 }; e.w = Math.round(e.w / 2); }, true)`);
  const during = await inArea('media'); assert.deepEqual([during.x, during.y], [pic.x, pic.y], 'a picture being cropped keeps its place');
  await run(`store.getState().exitCrop()`);
  const cropped = await inArea('media'); assert.ok(Math.abs(cropped.w / cropped.h - 1) < 0.02 && cropped.w > during.w, 'fitted again after cropping');
  await run(`store.getState().undo()`); assert.equal((await inArea('media')).crop, undefined, 'crop + fit is one undo step');
  await run(`store.getState().select(['pic1']); insert.duplicateSelection()`);
  assert.equal((await cur()).elements.filter((e) => e.type === 'image' && e.slot).length, 1); await run(`store.getState().undo()`);

  // --- commands: content first, then layouts ---
  await run(`store.getState().addSlide()`); await click('.area-hint[data-area="body"]'); await type('/image');
  const names = await evaluate(`[...document.querySelectorAll('.slash-item .slash-name')].map((e) => e.textContent)`);
  assert.equal(names[0], 'Image'); assert.ok(names.length === 3, names.join());
  assert.equal(await evaluate(`document.querySelectorAll('[data-group="layout"]').length`), 1); await shot('05-slash');
  await run('active().commands.clearContent()'); await type('/two-col'); await key('Enter');
  assert.equal((await cur()).layout.preset, 'two-column'); assert.equal((await cur()).elements.length, 0, 'the command leaves no text behind');
  await shot('06-two-column');
  // "/" outside a text box opens the chooser
  await evaluate(`store.setState({ focusArea: 'canvas' })`); await key('/', 'Slash');
  assert.ok(await evaluate(`!!document.querySelector('.layout-picker')`)); await shot('07-picker');
  await key('ArrowRight'); await key('Enter');
  assert.equal(await evaluate(`!!document.querySelector('.layout-picker')`), false); assert.equal((await cur()).layout.preset, 'three-column');

  // --- overflow is shown, never stored ---
  await run(`store.getState().setLayout('content')`);
  await run(`store.getState().addElements([{ ...defaults.newText(0, 0, { doc: defaults.textDoc(...Array(20).fill('줄')) }), slot: { area: 'body', order: 0 } }])`);
  assert.equal(await evaluate(`document.querySelectorAll('[data-overflow="body"]').length`), 1); assert.equal(await evaluate(`document.querySelectorAll('.thumb-over').length`), 1);
  assert.equal((await inArea('body')).style.fontSize, 25, 'body text is never shrunk');
  assert.ok(!JSON.stringify(await cur()).includes('overflow')); await shot('08-overflow');

  // --- theme: the header band follows a two-line title ---
  await run(`store.getState().goToSlide(store.getState().deck.slides[1].id); store.getState().commit((d) => { d.themeColor = '#1E3A8A'; })`);
  const band = await evaluate(`document.querySelector('.slide.editable [data-theme-part="Theme Header Band"]').offsetHeight`), t = await inArea('title');
  assert.ok(band >= t.y + t.h && band < (await inArea('body')).y, `band ${band}`);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('${elSel(t.id)}')).color`), 'rgb(255, 255, 255)'); await shot('09-theme');
  await run(`store.getState().undo()`);

  // --- special slides ---
  await run(`store.getState().addTocSlide()`); assert.equal((await cur()).layout.preset, 'toc'); await matches('toc');
  await run(`store.getState().addThanksSlide()`); assert.equal((await cur()).layout.preset, 'finish');

  // --- printing shows no hints; restart keeps everything ---
  await run(`store.setState({ exportMode: 'print' })`);
  assert.equal(await evaluate(`document.querySelectorAll('#print-root .area-hint, #print-root .overflow-mark').length`), 0);
  assert.equal(await evaluate(`document.querySelectorAll('#print-root .print-page').length`), await evaluate('store.getState().deck.slides.length'));
  await run(`store.setState({ exportMode: null })`);
  await settled(); await pause(300);
  const saved = await evaluate('store.getState().deck'); await quit(); await launch();
  assert.deepEqual(await evaluate('store.getState().deck'), saved, 'restart: identical deck');

  // --- an older deck: opening and editing it leaves its slides alone; new slides use its sizes ---
  await run(`(() => { const d = defaults.initialDeck(); d.slides.push(defaults.newContentSlide()); store.getState().loadDeck(d, {}); store.getState().goToSlide(d.slides[1].id); })()`);
  assert.equal(await evaluate(`store.getState().deck.design === undefined`), true); assert.deepEqual(await hints(), []);
  const oldEl = (await cur()).elements[1]; await drag(elSel(oldEl.id), 60, 30);
  assert.notEqual((await cur()).elements[1].x, oldEl.x, 'free elements move as before');
  await run(`store.getState().addSlide()`); await click('.area-hint[data-area="title"]'); await type('T'); await esc(); await click('.area-hint[data-area="body"]'); await type('B'); await esc();
  assert.deepEqual([(await inArea('title')).style.fontSize, (await inArea('body')).style.fontSize], [50, 30]);
  assert.ok(!(await evaluate(`store.getState().deck.slides[1]`)).layout);
  // Converting an old slide is one undo step.
  await run(`store.getState().goToSlide(store.getState().deck.slides[1].id)`); const plain = await cur();
  await run(`store.getState().updateElements([${JSON.stringify(plain.elements[1].id)}], (e) => { e.doc = defaults.textDoc('real content'); })`); const real = await cur();
  await run(`store.getState().setLayout('two-column')`); assert.equal((await inArea('a')).id, plain.elements[1].id);
  await run(`store.getState().undo()`); assert.deepEqual(await cur(), real);
  console.log('layout-ui: ok');
} finally { await quit(); await server.close(); }
