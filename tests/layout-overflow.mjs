/** Content that does not fit (compact view, splitting a slide, text in shapes) and what happens to linked marks when a picture is cropped or deleted.
 * Real Electron window on a disposable profile. Run: node tests/layout-overflow.mjs (needs a graphical session).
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
const profile = makeTempDir('mathslides-layout-overflow-');
const probe = netServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const debugPort = probe.address().port;
await new Promise((r) => probe.close(r));
const server = await createServer({ root, configLoader: 'runner', cacheDir: path.join(profile, 'vite'), server: { host: '127.0.0.1', port: 5213, strictPort: true } });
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
  electron = spawn(require('electron'), [wrapper, `--remote-debugging-port=${debugPort}`], { cwd: root, env: testElectronEnv({ ELECTRON_DEV_URL: 'http://127.0.0.1:5213' }), stdio: ['ignore', 'pipe', 'pipe'] });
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

const mouse = (type, p, modifiers = 0) => send('Input.dispatchMouseEvent', { type, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, modifiers, ...p });
const count = (sel) => evaluate(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
const past = () => evaluate('store.getState().past.length');
const byId = async (id) => (await cur()).elements.find((e) => e.id === id);
const toast = () => evaluate(`[...document.querySelectorAll('.toast')].at(-1)?.textContent ?? ''`);
const T = (area, ...lines) => `{ ...defaults.newText(0, 0, { doc: defaults.textDoc(${lines.map((l) => JSON.stringify(l)).join()}) }), slot: { area: '${area}', order: 0 } }`;
const lines = (n, t = '내용') => Array.from({ length: n }, (_, i) => `${t} ${i + 1}`);
const slide = (preset, ...els) => run(`(() => { const st = store.getState(); st.addSlide(); st.setLayout('${preset}'); st.addElements([${els.join()}]); st.select([]); })()`);

try {
  await launch();
  // --- a little too much: compact solves it ---
  await slide('content', T('title', '실험 조건'), T('body', ...lines(15)));
  assert.equal(await count('.overflow-bar'), 1); assert.equal(await evaluate(`document.querySelector('.overflow-bar .best').dataset.relief`), 'compact');
  await shot('40-overflow-bar');
  await click('[data-relief="compact"]');
  assert.deepEqual([(await cur()).layout.density, (await inArea('body')).style.fontSize, await count('.overflow-bar'), await count('.thumb-over')], ['compact', 21, 0, 0]); await matches('compact'); await shot('41-compact');
  await click('.propsbar button[title^="촘촘하게 보는"]'); assert.deepEqual([(await cur()).layout.density, (await inArea('body')).style.fontSize], [undefined, 24], 'one click back to the normal size');

  // --- far too much: split; one undo; saved ---
  await run(`store.getState().updateElements([store.getState().deck.slides.at(-1).elements.find((e) => e.slot.area === 'body').id], (e) => { e.doc = defaults.textDoc(${lines(40).map((l) => JSON.stringify(l)).join()}); })`);
  assert.equal(await evaluate(`document.querySelector('.overflow-bar .best').dataset.relief`), 'split'); await shot('42-too-long');
  const before = await evaluate('store.getState().deck'), p0 = await past(), here = (await cur()).id;
  await click('[data-relief="split"]'); await pause(200);
  const after = await evaluate('store.getState().deck'), added = after.slides.length - before.slides.length;
  assert.ok(added >= 2, `${added} new slides`); assert.match(await toast(), new RegExp(`${added + 1}장`)); assert.equal((await cur()).id, here, 'stays on the slide');
  assert.deepEqual([await count('.overflow-bar'), await count('.thumb-over'), await past()], [0, 0, p0 + 1]); await shot('43-split');
  await key('PageDown'); await matches('continued slide'); await shot('44-continued');
  await run('store.getState().undo()'); assert.deepEqual(await evaluate('store.getState().deck'), before, 'one undo restores the slide');
  await run('store.getState().redo()'); assert.deepEqual(await evaluate('store.getState().deck'), after);
  // While typing, too: the text being written is part of it.
  await slide('content', T('title', 'Notes'), T('body', ...lines(18, 'line')));
  const bid = (await inArea('body')).id; await run(`store.getState().startEditing('${bid}', 'end')`); await type(' typed at the end'); await click('[data-relief="split"]');
  assert.equal(await evaluate('store.getState().editingId'), null); assert.ok((await evaluate(`JSON.stringify(store.getState().deck.slides)`)).includes('typed at the end'));

  // --- code layout: click, type code; compare has a line for the conclusion ---
  await run(`store.getState().addSlide(); store.getState().setLayout('code')`); assert.deepEqual(await hints(), ['title', 'lead', 'code', 'body']); await shot('45-code-empty');
  await click('.area-hint[data-area="code"]'); await type('x = 1'); assert.equal(await evaluate(`active().isActive('codeBlock')`), true); await matches('code'); await esc();
  assert.equal((await inArea('code')).doc.content[0].type, 'codeBlock');
  await run(`store.getState().addSlide(); store.getState().setLayout('compare')`); assert.ok((await hints()).includes('body')); assert.equal(await evaluate(`document.querySelector('.area-hint[data-area="body"]').textContent`), '결론'); await shot('46-compare-empty');

  // --- text in a shape ---
  await run(`store.getState().addSlide(); store.getState().addElements([{ ...defaults.newShape('roundRect', 700, 300, 220, 110), id: 'sh' }]); store.getState().startEditing('sh')`);
  await type('짧은 글'); assert.equal((await byId('sh')).textStyle?.fontSize ?? 25, 25);
  await type(' 이 조금씩 길어지면 도형 안에 맞게 작아진다'); const small = (await byId('sh')).textStyle.fontSize; assert.ok(small >= 16 && small < 25, `fitted ${small}`);
  assert.ok(await evaluate(`(() => { const t = document.querySelector('.slide.editable [data-el-id="sh"] .shape-text'), c = t.querySelector('.tb-content'); return c.offsetHeight <= t.clientHeight - 24 + 1; })()`), 'really fits on screen'); await esc();
  await shot('47-shape-fit');
  await run(`store.getState().updateElements(['sh'], (e) => { e.w = 500; e.h = 200; })`); assert.equal((await byId('sh')).textStyle.fontSize, 25, 'grows back with the shape');
  await run(`store.getState().updateElements(['sh'], (e) => { e.w = 120; e.h = 60; })`); assert.equal((await byId('sh')).textStyle.fontSize, 16); assert.equal(await count('[data-overflow-shape="sh"]'), 1); await shot('48-shape-too-small');
  await run(`store.getState().startEditing('sh')`); await evaluate(`import('/src/ui/textFormat.ts').then((m) => m.setTextStyle({ fontSize: 30 }))`); await pause(200); await esc();
  assert.deepEqual([(await byId('sh')).textStyle.fontSize, (await byId('sh')).autoFit], [30, undefined], 'a size set by hand is kept');

  // --- crop hides a mark, widening brings it back; it is reachable from the picture ---
  await run(`(() => { const c = document.createElement('canvas'); c.width = 1000; c.height = 500; const g = c.getContext('2d'); g.fillStyle = '#DCE6F3'; g.fillRect(0, 0, 1000, 500); g.fillStyle = '#1F4E8C'; for (let i = 0; i < 8; i++) g.fillRect(60 + i * 115, 440 - i * 45, 70, 20 + i * 45);
    store.getState().addAsset({ id: 'pic', mime: 'image/png', dataUrl: c.toDataURL(), width: 1000, height: 500 }); })()`);
  await slide('figure', T('title', '학습 곡선'), T('body', '마지막 구간에서 오른다'), `{ id: 'i1', type: 'image', assetId: 'pic', x: 0, y: 0, w: 1000, h: 500, caption: '그림 1', slot: { area: 'media', order: 0 } }`);
  const pic = await byId('i1');
  await run(`(() => { const st = store.getState(), b = (id, f) => ({ ...defaults.newShape('rect', ${pic.x} + ${pic.w} * f, ${pic.y} + 60, 90, 80), id, stroke: '#D92D20', strokeWidth: 3 }); st.addElements([b('left', 0.1), b('right', 0.8)]); st.link(['left', 'right'], 'i1'); st.select([]); })()`);
  const right0 = await byId('right');
  const crop = (w) => run(`(() => { const st = store.getState(); st.enterCrop('i1'); const e = store.getState().deck.slides.find((s) => s.id === store.getState().currentSlideId).elements.find((x) => x.id === 'i1'), full = e.w / (e.crop?.w ?? 1); st.updateElements(['i1'], (x) => { x.w = full * ${w}; ${w === 1 ? 'delete x.crop' : `x.crop = { x: 0, y: 0, w: ${w}, h: 1 }`}; }, true); })()`);
  await crop(0.5); assert.equal(await count(elSel('right') + '.cropped-off'), 1, 'still visible, dimmed, while cropping'); await shot('49-cropping');
  await key('Enter'); assert.equal(await count(elSel('right')), 0); assert.equal(await count('.thumb [data-el-id="right"]'), 0); assert.equal(await count(elSel('left')), 1); assert.match(await toast(), /표시 1개를 숨겼습니다/);
  await run(`store.setState({ focusArea: 'canvas' })`); await key('a', 'KeyA', { modifiers: 4 }); assert.ok(!(await evaluate('store.getState().selection')).includes('right'), 'select all skips it');
  await run(`store.getState().select(['i1'])`); assert.equal(await count('[data-cropped-marks="1"]'), 1); await click('[data-cropped-marks]'); await shot('50-cropped-marks');
  await click('[data-cropped="show"]'); assert.deepEqual([(await byId('right')).cropped, (await byId('right')).anchor], [undefined, undefined]); assert.equal(await count(elSel('right')), 1);
  await run('store.getState().undo()'); assert.equal((await byId('right')).cropped, true);
  await crop(1); await key('Enter'); const back = await byId('right'); assert.deepEqual([back.cropped, back.anchor.to], [undefined, 'i1']); assert.ok(Math.abs(back.x - right0.x) <= 2 && Math.abs(back.w - right0.w) <= 2, 'back at its place');

  // --- the target is deleted: the marks stay, and one click removes them in the same undo step ---
  const full = await evaluate('store.getState().deck'), p1 = await past();
  await run(`store.getState().select(['i1'])`); await key('Backspace');
  assert.deepEqual([!!(await byId('i1')), !!(await byId('left')), !!(await byId('left')).anchor], [false, true, false]); assert.match(await toast(), /표시 2개가 따로 남았습니다/); await shot('51-target-deleted');
  await click('.toast button'); assert.deepEqual([!!(await byId('left')), !!(await byId('right')), await past(), await count('.toast.asking')], [false, false, p1 + 1, 0]);
  await run('store.getState().undo()'); assert.deepEqual(await evaluate('store.getState().deck'), full, 'one undo brings the picture and its marks back');

  // --- restart keeps everything ---
  await settled(); await pause(300); const saved = await evaluate('store.getState().deck'); await quit(); await launch();
  assert.deepEqual(await evaluate('store.getState().deck'), saved, 'restart: identical deck');
  console.log('layout-overflow: ok');
} finally { await quit(); await server.close(); }
