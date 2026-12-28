/** Object anchoring: marks linked to pictures, tables and text follow them through moves, crops, layouts, copies, undo, restart.
 * Real Electron window on a disposable profile. Run: node tests/layout-anchor.mjs (needs a graphical session).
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
import { makeTempDir } from './tmp-utils.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const profile = makeTempDir('mathslides-layout-anchor-');
const probe = netServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const debugPort = probe.address().port;
await new Promise((r) => probe.close(r));
const server = await createServer({ root, configLoader: 'runner', cacheDir: path.join(profile, 'vite'), server: { host: '127.0.0.1', port: 5209, strictPort: true } });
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
  electron = spawn(require('electron'), [wrapper, `--remote-debugging-port=${debugPort}`], { cwd: root, env: testElectronEnv({ ELECTRON_DEV_URL: 'http://127.0.0.1:5209' }), stdio: ['ignore', 'pipe', 'pipe'] });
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
/** Client position of a point on the slide. */
const at = (x, y) => evaluate(`(() => { const r = document.querySelector('.slide.editable').getBoundingClientRect(), k = r.width / 1280; return { x: r.x + ${x} * k, y: r.y + ${y} * k }; })()`);
const byId = async (id) => (await cur()).elements.find((e) => e.id === id);
const mid = (e) => [e.x + (e.type === 'line' ? e.w / 2 : Math.min(e.w / 2, 40)), e.y + e.h / 2]; // a line is only hit on the line itself
/** Drags an element from its middle to a slide position; `before` runs before the release. */
async function move(id, x, y, { modifiers = 0, before } = {}) {
  const a = await at(...mid(await byId(id))), b = await at(x, y);
  await mouse('mousePressed', a, modifiers);
  for (const k of [0.2, 0.6, 1]) await mouse('mouseMoved', { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }, modifiers);
  await pause(60);
  await before?.();
  await mouse('mouseReleased', b, modifiers); await pause(220);
}
const mark = () => evaluate(`document.querySelector('.drop-mark')?.dataset.drop ?? null`);
const past = () => evaluate('store.getState().past.length');
/** Area and rank in it of every placed element. */
const areasOf = async () => { const els = (await cur()).elements.filter((e) => e.slot); return Object.fromEntries(els.map((e) => [e.id, e.slot.area + els.filter((o) => o.slot.area === e.slot.area && o.slot.order < e.slot.order).length])); };
const text = (id, area, order, ...lines) => `{ ...defaults.newText(0, 0, { doc: defaults.textDoc(${lines.map((l) => JSON.stringify(l)).join()}) }), id: '${id}', slot: { area: '${area}', order: ${order} } }`;
/** A new slide with this layout and these elements. */
const slide = (preset, ...els) => run(`(() => { const st = store.getState(); st.addSlide(); st.setLayout('${preset}'); st.addElements([${els.join()}]); st.select([]); })()`);
const file = (name, w, h, color) => `new Promise((r) => { const c = document.createElement('canvas'); c.width = ${w}; c.height = ${h}; const g = c.getContext('2d'); g.fillStyle = '${color}'; g.fillRect(0, 0, ${w}, ${h}); c.toBlob((b) => r(new File([b], '${name}.png', { type: 'image/png' }))); })`;
const paste = (...files) => run(`Promise.all([${files.join()}]).then((fs) => { const dt = new DataTransfer(); fs.forEach((f) => dt.items.add(f)); (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })`).then(() => pause(350));
/** Files dragged over the canvas and dropped; returns whether an area was marked. */
const dropFile = async (f, x, y, meta = false) => {
  const p = await at(x, y);
  const marked = await evaluate(`${f}.then(async (f) => { const dt = new DataTransfer(); dt.items.add(f); const vp = document.querySelector('.canvas-viewport');
    const fire = (t) => vp.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: ${p.x}, clientY: ${p.y}, metaKey: ${meta} }));
    fire('dragover'); await new Promise((r) => setTimeout(r, 80)); const m = !!document.querySelector('.drop-mark.area'); fire('drop'); return m; })`);
  await pause(400); return marked;
};
const images = async () => (await cur()).elements.filter((e) => e.type === 'image');
const META = 4;

/** Where an element's corners (or line ends) are on the whole original picture, 0..1. */
const onPicture = async (id, picId) => { const e = await byId(id), p = await byId(picId), c = p.crop ?? { x: 0, y: 0, w: 1, h: 1 }, W = p.w / c.w, H = p.h / c.h, X = p.x - c.x * W, Y = p.y - c.y * H;
  return (e.type === 'line' ? [e.x1, e.y1, e.x2, e.y2] : [e.x, e.y, e.x + e.w, e.y + e.h]).map((v, i) => (i % 2 ? (v - Y) / H : (v - X) / W)); };
const near = (a, b, why, tol = 0.006) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= tol), `${why}: ${a.map((v) => v.toFixed(3))} vs ${b.map((v) => v.toFixed(3))}`);
const add = (code) => run(`store.getState().addElements([${code}])`).then(async () => (await cur()).elements.at(-1).id);
const box = (x, y, w, h) => add(`{ ...defaults.newShape('rect', ${x}, ${y}), w: ${w}, h: ${h}, stroke: '#D92D20', strokeWidth: 3 }`);
const to = async (id) => (await byId(id)).anchor?.to;
const button = (label) => evaluate(`(() => { const b = [...document.querySelectorAll('.propsbar button')].find((x) => x.textContent.trim() === '${label}'); if (b) b.click(); return !!b; })()`).then(async (r) => { await pause(200); return r; });
const has = (label) => evaluate(`[...document.querySelectorAll('.propsbar button')].some((x) => x.textContent.trim() === '${label}')`);
const sel = (...ids) => run(`store.getState().select(${JSON.stringify(ids)})`);

try {
  await launch();
  // --- automatic link: only when the user drops a mark completely on a picture of the layout ---
  await slide('image-right', text('t', 'title', 0, '학습 곡선'), text('b', 'body', 0, '첫째 설명', '둘째 설명'));
  await paste(file('plot', 1200, 800, '#DCE6F5')); const pic = (await images())[0].id; const p0 = await byId(pic);
  const b1 = await box(p0.x + 100, p0.y + 60, 120, 80);
  assert.equal(await to(b1), undefined, 'putting an element on the slide never links it by itself');
  let n = await past();
  await move(b1, p0.x + 200, p0.y + 150, { before: async () => { assert.equal(await evaluate(`document.querySelector('.link-outline.preview')?.dataset.linkTarget`), pic); await shot('20-link-preview'); } });
  assert.equal(await to(b1), pic); assert.equal(await past(), n + 1, 'move + link is one undo step');
  await run('store.getState().undo()'); assert.equal(await to(b1), undefined); await run('store.getState().redo()'); assert.equal(await to(b1), pic);
  const ar = await add(`defaults.newLine(${p0.x + 40}, ${p0.y + 260}, ${p0.x + 180}, ${p0.y + 200}, true)`);
  await move(ar, p0.x + 160, p0.y + 250); assert.equal(await to(ar), pic, 'arrow');
  // Half outside, with ⌘, or behind the picture: no link.
  const out = await box(p0.x + 300, p0.y + 60, 100, 60); await move(out, p0.x - 10, p0.y + 330); assert.equal(await to(out), undefined, 'partly outside');
  await move(out, p0.x + 330, p0.y + 330, { modifiers: META }); assert.equal(await to(out), undefined, '⌘');
  await run(`store.getState().select(['${out}']); store.getState().reorderSelection('back')`); await move(out, p0.x + 60, p0.y + p0.h + 20); assert.equal(await to(out), undefined);
  await run(`store.getState().select(['${out}']); store.getState().deleteSelection()`);

  // --- shown to the user ---
  await sel(); assert.deepEqual(await evaluate(`[...document.querySelectorAll('.link-badge')].map((b) => [b.dataset.link, b.classList.contains('on')])`), [[b1, false], [ar, false]]);
  await sel(b1); assert.equal(await evaluate(`document.querySelector('.link-outline.partner').dataset.linkTarget`), pic); assert.ok(await has('연결 해제')); await shot('21-link-selected');
  await sel(pic); assert.equal(await evaluate(`document.querySelectorAll('.link-outline.partner').length`), 2, 'selecting the picture shows what follows it');
  assert.equal(await evaluate(`document.querySelectorAll('.thumb .link-badge, .thumb .link-outline').length`), 0);

  // --- follows: proportions, swap, layout, crop, taking the picture out ---
  const r1 = await onPicture(b1, pic), r2 = await onPicture(ar, pic);
  const follows = async (why) => { near(await onPicture(b1, pic), r1, why); near(await onPicture(ar, pic), r2, why); assert.deepEqual([await to(b1), await to(ar)], [pic, pic], why); };
  const g0 = await byId(b1); await run(`store.getState().setRatios('columns', [65, 35])`); await follows('proportions'); assert.ok((await byId(b1)).w < g0.w, 'smaller with the picture'); await shot('22-ratio');
  await run('store.getState().undo()'); assert.deepEqual(await byId(b1), g0, 'undo'); await run('store.getState().redo()'); await follows('redo'); await run('store.getState().undo()');
  const bt = await byId('b');
  await move(pic, ...mid(bt), { before: async () => { const [a, b] = await evaluate(`['${pic}', '${b1}'].map((i) => document.querySelector('${elSel('X')}'.replace('X', i)).style.transform)`); assert.ok(a && a === b, 'the marks move with the picture during the drag'); await shot('23-drag-with-marks'); } });
  assert.equal((await byId(pic)).slot.area, 'body'); await follows('changed places'); await shot('24-swapped');
  await run(`store.getState().setLayout('figure')`); await follows('another layout'); assert.equal((await byId(b1)).slot, undefined);
  await run(`store.getState().enterCrop('${pic}')`); await run(`store.getState().updateElements(['${pic}'], (e) => { const w = e.w, h = e.h; e.crop = { x: 0.1, y: 0.1, w: 0.6, h: 0.8 }; e.x += w * 0.1; e.y += h * 0.1; e.w = w * 0.6; e.h = h * 0.8; }, true)`);
  await run(`store.getState().exitCrop()`); assert.ok((await byId(pic)).crop); await follows('crop: still on the same content'); await shot('25-cropped');
  await run('store.getState().undo()'); await follows('crop undone'); await run('store.getState().redo()'); await follows('crop redone');
  const q = await byId(pic); await move(pic, q.x + 120, q.y + q.h / 2 + 60, { modifiers: META }); assert.equal((await byId(pic)).slot, undefined); await follows('picture placed freely');
  { // A free picture is resized by its handle.
    await sel(pic); const h = await evaluate(`(() => { const r = document.querySelector('.handle.h-se').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`), w = (await byId(pic)).w;
    await mouse('mousePressed', h); for (const k of [0.5, 1]) await mouse('mouseMoved', { x: h.x - 80 * k, y: h.y - 60 * k }); await mouse('mouseReleased', { x: h.x - 80, y: h.y - 60 }); await pause(200);
    assert.ok((await byId(pic)).w < w - 40); await follows('resized freely'); }
  await sel(pic, b1, ar); const g1 = await byId(ar); await move(pic, ...(await byId(pic).then((e) => [e.x + 80, e.y + e.h / 2 + 30]))); await follows('dragged together'); assert.ok((await byId(ar)).x1 !== g1.x1);
  await run(`store.getState().setFree(['${pic}'], false)`); await follows('back in the layout');
  // Many changes add up to nothing.
  const start = await byId(b1); await run(`for (let i = 0; i < 40; i++) { store.getState().setLayout(i % 2 ? 'figure' : 'image-left'); }`); assert.deepEqual(await byId(b1), start, 'no drift');

  // --- the mark itself stays free: moving, resizing, dragging it off ---
  const pn = await byId(pic); await move(b1, pn.x + pn.w - 80, pn.y + 60); assert.equal(await to(b1), pic); const r3 = await onPicture(b1, pic); assert.ok(Math.abs(r3[0] - r1[0]) > 0.05);
  await run(`store.getState().setLayout('image-left')`); near(await onPicture(b1, pic), r3, 'follows from its new place');
  await run(`store.getState().setLayout('image-right')`); { const pp = await byId(pic); await move(b1, 200, 640); assert.ok((await byId(b1)).x + (await byId(b1)).w < pp.x); } assert.equal(await to(b1), undefined, 'dragged off: the automatic link is gone');
  // Linked again; removed by hand with the chain; then never again by itself.
  { const pp = await byId(pic); await move(b1, pp.x + 200, pp.y + 150); assert.equal(await to(b1), pic); await sel(b1); await click(`.link-badge[data-link="${b1}"]`); assert.equal(await to(b1), undefined);
    const f = await byId(b1); await move(b1, pp.x + 160, pp.y + 180); assert.equal(await to(b1), undefined, 'the user said no'); await run(`store.getState().setLayout('figure')`); assert.notDeepEqual(await byId(pic), pp); assert.ok(Math.abs((await byId(b1)).w - f.w) < 1); }
  // By hand: the button finds the picture it lies on; a choice is offered when it is not clear.
  { const pp = await byId(pic), f = await byId(b1); await run(`store.getState().updateElements(['${b1}'], (e) => { e.x = ${pp.x + 30}; e.y = ${pp.y + 30}; })`); await sel(b1); assert.ok(await button('연결')); assert.equal(await to(b1), pic); assert.ok(!(await byId(b1)).anchor.auto); void f; }
  const label = await add(`defaults.newText(900, 640, { w: 200, doc: defaults.textDoc('제안 방법') })`); const size0 = (await byId(label)).style.fontSize; await sel(label); await button('연결'); assert.ok(await evaluate(`document.querySelectorAll('.link-choice').length`) >= 2); await shot('26-choose');
  await key('Escape'); assert.equal(await evaluate(`!!document.querySelector('.link-pick')`), false); await button('연결'); await click(`[data-link-choice="${pic}"]`); assert.equal(await to(label), pic, 'chosen by a click'); assert.equal((await byId(label)).style.fontSize, size0, 'linking never changes text size');
  // Text by its position: the mark follows a paragraph that is pushed down.
  const on = await box(500, 640, 90, 30); await sel(on); await button('연결'); assert.equal(await to(on), pic, 'lying on the picture: no question asked'); await run('store.getState().undo(); store.getState().undo()');
  const u = await box(70, 670, 90, 30); await sel(u); await button('연결'); await click(`[data-link-choice="b"]`); const uy = (await byId(u)).y, by = (await byId('b')).y;
  await run(`store.getState().updateElements(['t'], (e) => { e.doc = defaults.textDoc('아주 긴 제목 '.repeat(8)); })`); assert.ok((await byId('b')).y > by); assert.equal((await byId(u)).y - uy, (await byId('b')).y - by); assert.equal((await byId(u)).w, 90);

  // --- copies ---
  await run(`store.getState().duplicateSlide(store.getState().currentSlideId)`);
  { const els = (await cur()).elements, p2 = els.find((e) => e.type === 'image'), m = els.filter((e) => e.anchor); assert.notEqual(p2.id, pic); assert.equal(m.length, 4); assert.ok(m.every((e) => els.some((x) => x.id === e.anchor.to)), 'links point into the copy');
    const c = m.find((e) => e.type === 'line'), before = await onPicture(c.id, p2.id); await run(`store.getState().setLayout('image-left')`); near(await onPicture(c.id, p2.id), before, 'the copy follows its own picture');
    // Copy and paste of picture + mark; a pasted mark alone stays on the same picture; cutting the picture leaves the mark in place.
    await run(`store.getState().select(['${p2.id}', '${c.id}']); insert.duplicateSelection()`); const [a, b] = (await cur()).elements.slice(-2); assert.equal((a.anchor ?? b.anchor).to, a.anchor ? b.id : a.id);
    await run('store.getState().undo()'); await run(`store.getState().select(['${c.id}']); insert.duplicateSelection()`); const d = (await cur()).elements.at(-1); assert.equal(d.anchor.to, p2.id); assert.equal(d.x1, c.x1 === d.x1 ? NaN : d.x1);
    const keep = await byId(c.id); await run(`store.getState().select(['${p2.id}']); store.getState().deleteSelection()`); const left = await byId(c.id); assert.deepEqual([left.x1, left.y1, left.anchor], [keep.x1, keep.y1, undefined], 'the mark stays when its picture is deleted'); await run('store.getState().undo()'); assert.equal(await to(c.id), p2.id); }

  // --- tables: by row and column ---
  await slide('content', text('tt', 'title', 0, '결과')); await run(`insert.insertTable()`); const tb = (await cur()).elements.at(-1).id;
  await run(`store.getState().updateElements(['${tb}'], (t) => { t.rows.forEach((r, i) => r.forEach((c, j) => { c.doc = defaults.textDoc('행 ' + i + ' 열 ' + j); })); })`);
  const rowBox = (r) => evaluate(`(() => { const s = document.querySelector('.slide.editable').getBoundingClientRect(), k = s.width / 1280, b = document.querySelectorAll('${elSel(tb)} tr')[${r}].getBoundingClientRect(); return [(b.x - s.x) / k, (b.y - s.y) / k, b.right / k - s.x / k, b.bottom / k - s.y / k]; })()`);
  const rb = await rowBox(1); const hl = await box(rb[0] - 4 + 20, rb[1] - 3 + 20, rb[2] - rb[0] + 8, rb[3] - rb[1] + 6);
  { const a = await at(rb[0] + 60, rb[1] + 40); await sel(); await mouse('mousePressed', a); await mouse('mouseMoved', { x: a.x - 5, y: a.y - 8 }); const k = await evaluate(`document.querySelector('.slide.editable').getBoundingClientRect().width / 1280`); await mouse('mouseMoved', { x: a.x - 20 * k, y: a.y - 20 * k }); await mouse('mouseReleased', { x: a.x - 20 * k, y: a.y - 20 * k }); await pause(200); }
  assert.equal(await to(hl), tb);
  const around = async (r, why) => { const b = await rowBox(r), e = await byId(hl); near([e.x, e.y, e.x + e.w, e.y + e.h], b, why, 14); };
  await around(1, 'around row 2'); await shot('27-table');
  await run(`store.getState().updateElements(['${tb}'], (t) => { t.rows[0][0].doc = defaults.textDoc('머리', '두 줄', '세 줄'); t.rows[1][1].doc = defaults.textDoc('긴 내용 '.repeat(14)); })`); await around(1, 'other row heights');
  await run(`import('/src/model/table.ts').then((m) => store.getState().editTable('${tb}', (d) => Object.assign(d, m.insertRow(d, 1))))`); await around(2, 'a row added above'); assert.equal((await byId(tb)).rows.length, 4);
  await run(`import('/src/model/table.ts').then((m) => store.getState().editTable('${tb}', (d) => Object.assign(d, m.insertRow(d, 3))))`); await around(2, 'a row added below');
  await run(`import('/src/model/table.ts').then((m) => store.getState().editTable('${tb}', (d) => Object.assign(d, m.deleteCol(d, 0))))`); await around(2, 'a column removed');
  await run(`store.getState().setLayout('image-right')`); await around(2, 'another layout, narrower'); await shot('28-table-narrow');
  await run(`import('/src/model/table.ts').then((m) => store.getState().editTable('${tb}', (d) => Object.assign(d, m.deleteRow(d, 2))))`); assert.equal(await to(hl), undefined, 'its row is gone: the box stays, without a link'); assert.ok(await byId(hl)); await run('store.getState().undo()'); assert.equal(await to(hl), tb);

  // --- Quick Draw on a picture links; slides without a layout behave as always, links by hand work there ---
  await run(`store.getState().goToSlide(store.getState().deck.slides[1].id)`);
  { const pp = await byId(pic), a = await at(pp.x + pp.w - 150, pp.y + 30), b = await at(pp.x + pp.w - 60, pp.y + 90); await mouse('mousePressed', a, 9); await mouse('mouseMoved', b, 9); await mouse('mouseReleased', b, 9); await pause(250); const e = (await cur()).elements.at(-1); assert.equal(e.type, 'shape'); assert.equal(e.anchor?.to, pic); n = await past(); await run('store.getState().undo()'); assert.equal(await byId(e.id), undefined, 'one undo step'); await run('store.getState().redo()'); }
  await run(`store.getState().addSlide(undefined, defaults.newSlide())`); await paste(file('free', 600, 400, '#E8F0E4')); const fp = (await images())[0]; const fb = await box(fp.x + 60, fp.y + 60, 80, 60); await move(fb, fp.x + 200, fp.y + 150); assert.equal(await to(fb), undefined, 'no automatic links on free slides');
  const fb0 = await byId(fb); await move(fp.id, fp.x + 150, fp.y + fp.h / 2 + 40); assert.deepEqual(await byId(fb), fb0, 'and nothing moves by itself');
  await sel(fb); await button('연결'); await move(fp.id, fp.x + 60, fp.y + fp.h / 2 + 90); assert.equal(await to(fb), fp.id); assert.notEqual((await byId(fb)).y, fb0.y);

  // --- printing shows no link marks; save and restart keep everything ---
  await run(`store.setState({ exportMode: 'print' })`); assert.equal(await evaluate(`document.querySelectorAll('#print-root .link-badge, #print-root .link-outline').length`), 0); await run(`store.setState({ exportMode: null })`);
  await settled(); await pause(300); const saved = await evaluate('store.getState().deck'); assert.ok(JSON.stringify(saved).includes('"anchor"')); await quit(); await launch(); assert.deepEqual(await evaluate('store.getState().deck'), saved, 'restart: identical deck');
  await run(`store.getState().goToSlide(store.getState().deck.slides[1].id)`); const r9 = await onPicture(ar, pic); await run(`store.getState().setLayout('image-left')`); near(await onPicture(ar, pic), r9, 'still follows after a restart');
  console.log('layout-anchor: ok');
} finally { await quit(); await server.close(); }
