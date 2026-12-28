/** Direct manipulation of layouts: moving content between areas, changing places, detaching with ⌘, proportions, pictures that fill empty areas.
 * Real Electron window on a disposable profile. Run: node tests/layout-drag.mjs (needs a graphical session).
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
const profile = makeTempDir('mathslides-layout-drag-');
const probe = netServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const debugPort = probe.address().port;
await new Promise((r) => probe.close(r));
const server = await createServer({ root, configLoader: 'runner', cacheDir: path.join(profile, 'vite'), server: { host: '127.0.0.1', port: 5208, strictPort: true } });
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
  electron = spawn(require('electron'), [wrapper, `--remote-debugging-port=${debugPort}`], { cwd: root, env: testElectronEnv({ ELECTRON_DEV_URL: 'http://127.0.0.1:5208' }), stdio: ['ignore', 'pipe', 'pipe'] });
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
const mid = (e) => [e.x + Math.min(e.w / 2, 40), e.y + e.h / 2];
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

try {
  await launch();
  // --- another area, another order, changing places ---
  await slide('two-column', text('t', 'title', 0, '제목'), text('a1', 'a', 0, '첫째', '둘째'), text('a2', 'a', 1, '셋째'), text('a3', 'a', 2, '넷째'));
  let n = await past(); const a1 = await byId('a1');
  await move('a1', 900, 400, { before: async () => {
    assert.equal(await mark(), 'area', 'the empty column is marked'); await shot('10-drag-area');
    assert.deepEqual([(await byId('a1')).slot, (await byId('a1')).x], [a1.slot, a1.x], 'nothing is stored before the drop');
    assert.equal(await evaluate(`document.querySelectorAll('.overlay .sel-frame').length + getSelection().toString().length`), 0, 'no frame, no text selected on the way');
  } });
  assert.deepEqual(await areasOf(), { t: 'title0', a1: 'b0', a2: 'a0', a3: 'a1' });
  assert.ok((await byId('a1')).x > 600 && (await byId('a2')).y === a1.y, 'placed in the other column, the rest moved up'); assert.equal(await past(), n + 1);
  await run('store.getState().undo()'); assert.deepEqual(await byId('a1'), a1, 'one undo step');
  const a3 = await byId('a3');
  await move('a1', a3.x + 40, a3.y + a3.h + 40, { before: async () => assert.equal(await mark(), 'line') });
  assert.deepEqual(await areasOf(), { t: 'title0', a1: 'a2', a2: 'a0', a3: 'a1' }, 'reordered in its area');
  // Dropped where it was: no change, no undo step.
  n = await past(); await move('a1', a1.x + 60, (await byId('a1')).y + 5); assert.equal(await past(), n);
  // The title takes over the design of its new place and back.
  await move('a2', ...mid(await byId('t')), { before: async () => assert.equal(await mark(), 'swap') });
  assert.equal((await areasOf()).a2, 'title0'); assert.deepEqual([(await byId('a2')).style.fontSize, (await byId('t')).style.fontSize, (await byId('t')).style.fontWeight ?? null], [40, 24, null]);

  // --- picture and text change sides; pictures cannot become titles ---
  await slide('image-right', text('t2', 'title', 0, '제목'), text('b2', 'body', 0, ...'가나다라마바'.split('')));
  await paste(file('one', 800, 400, '#1F4E8C')); let [pic] = await images();
  assert.equal(pic.slot?.area, 'media', 'a pasted picture fills the empty picture area'); assert.ok(pic.w > 500);
  await move(pic.id, ...mid(await byId('b2')), { before: async () => { assert.equal(await mark(), 'swap'); await shot('11-drag-swap'); } });
  assert.deepEqual([(await byId(pic.id)).slot.area, (await byId('b2')).slot.area], ['body', 'media']); assert.ok((await byId(pic.id)).x < (await byId('b2')).x);
  await run('store.getState().undo()');
  await move(pic.id, ...mid(await byId('t2'))); assert.notEqual((await byId(pic.id)).slot.area, 'title');
  await run('store.getState().undo()');

  // --- ⌘: out of the layout, live in both directions; Esc cancels ---
  pic = await byId(pic.id); n = await past();
  await move(pic.id, 500, 520, { modifiers: META });
  let freed = await byId(pic.id); assert.equal(freed.slot, undefined); assert.ok(freed.x < pic.x - 100); assert.equal(await past(), n + 1); assert.ok((await hints()).includes('media'));
  await run('store.getState().undo()'); assert.deepEqual(await byId(pic.id), pic);
  await move(pic.id, 500, 520, { before: async () => {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Meta', code: 'MetaLeft', modifiers: META }); await pause(80); assert.equal((await byId(pic.id)).slot, undefined, '⌘ pressed during the drag');
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Meta', code: 'MetaLeft' }); await pause(80); assert.deepEqual(await byId(pic.id), pic, '⌘ released again');
    await esc(); assert.equal(await mark(), null);
  } });
  assert.deepEqual(await byId(pic.id), pic, 'Esc cancels'); assert.equal(await past(), n);
  // A free element never falls into the layout, and still moves together with nothing else.
  await run(`store.getState().addElements([defaults.newShape('rect', 200, 500)])`);
  const shape = (await cur()).elements.at(-1); await move(shape.id, 900, 300, { before: async () => assert.equal(await mark(), null) });
  assert.ok((await byId(shape.id)).x > shape.x + 300); assert.equal((await byId(shape.id)).slot, undefined); assert.deepEqual(await byId(pic.id), pic);

  // --- proportions ---
  const handle = async (sel = '.ratio-handle') => evaluate(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height * 0.9 }; })()`);
  const pull = async (dx, dy, sel) => { const p = await handle(sel); await mouse('mousePressed', p); for (const k of [0.4, 1]) await mouse('mouseMoved', { x: p.x + dx * k, y: p.y + dy * k }); await pause(60); await shot(sel ? '13-rows' : '12-ratio'); await mouse('mouseReleased', { x: p.x + dx, y: p.y + dy }); await pause(200); };
  const ratios = async () => (await cur()).layout.ratios;
  await slide('two-column', text('ha', 'a-heading', 0, '왼쪽'), text('hb', 'b-heading', 0, '오른쪽'), text('ca', 'a', 0, '긴 문장이 폭에 따라 줄이 바뀌는지 보려고 조금 길게 적어 둔 내용입니다 그리고 더 이어집니다'), text('cb', 'b', 0, '내용'));
  assert.equal(await evaluate(`document.querySelectorAll('.ratio-handle').length`), 1, 'headings and texts share one boundary');
  n = await past(); const h0 = (await byId('ca')).h; await pull(-150, 0);
  const r = (await ratios()).columns; assert.ok(r[0] < 40 && Math.abs(r[0] + r[1] - 100) < 0.2, r.join()); assert.equal(await past(), n + 1);
  assert.ok((await byId('ca')).h > h0, 'text wraps to the new width'); assert.equal((await byId('ha')).w, (await byId('ca')).w); await matches('after changing the proportions');
  await pull(-2000, 0); assert.equal((await ratios()).columns[0], 15, 'never narrower than 15 %');
  { const p = await handle(); for (const c of [1, 2]) for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: c, ...p }); await pause(200); }
  assert.equal((await byId('ca')).w, (await byId('cb')).w, 'double-click: equal'); await run('store.getState().undo(); store.getState().undo(); store.getState().undo()'); assert.equal(await ratios(), undefined);
  await slide('three-column', text('x1', 'a', 0, '가'), text('x2', 'b', 0, '나'), text('x3', 'c', 0, '다'));
  const x3 = await byId('x3'); await pull(60, 0); assert.deepEqual([(await byId('x3')).x, (await byId('x3')).w], [x3.x, x3.w], 'only the neighbours change');
  await slide('two-row', text('r1', 'a', 0, '위'), text('r2', 'b', 0, '아래')); const r2 = await byId('r2'); await pull(0, 80, '.ratio-handle.rows'); assert.ok((await byId('r2')).y > r2.y + 80);
  // An arrow lying across the boundary stays clickable.
  await run(`store.getState().addElements([defaults.newLine(400, 400, 900, 400, true)]); store.getState().select([])`); await run(`store.getState().setLayout('two-column')`);
  const arrow = (await cur()).elements.at(-1); { const p = await at(640, 400); await mouse('mousePressed', p); await mouse('mouseReleased', p); await pause(200); }
  assert.deepEqual(await evaluate('store.getState().selection'), [arrow.id]);

  // --- pictures and tables by themselves ---
  await slide('content', text('t4', 'title', 0, '제목')); await paste(file('p', 600, 300, '#7A3E9D')); assert.equal((await images())[0].slot?.area, 'body', 'an empty content area takes the picture');
  await paste(file('q', 600, 300, '#2E7D32')); assert.equal((await images())[1].slot, undefined, 'no empty area left: placed freely'); await shot('14-paste');
  await slide('two-column', text('t5', 'title', 0, '제목')); await paste(file('p', 600, 300, '#7A3E9D'), file('q', 600, 300, '#2E7D32')); assert.deepEqual((await images()).map((e) => e.slot.area), ['a', 'b'], 'one per column');
  await run('store.getState().undo()'); assert.equal((await images()).length, 0);
  assert.equal(await dropFile(file('p', 600, 300, '#7A3E9D'), 950, 400), true, 'the area under the pointer is marked'); assert.equal((await images())[0].slot.area, 'b');
  assert.equal(await dropFile(file('q', 600, 300, '#2E7D32'), 950, 400), false); assert.equal((await images())[1].slot, undefined);
  assert.equal(await dropFile(file('r', 600, 300, '#C62828'), 300, 400, true), false, '⌘: free'); const free = (await images())[2]; assert.equal(free.slot, undefined); assert.ok(Math.abs(free.x + free.w / 2 - 300) < 3);
  assert.equal(await evaluate(`!!document.querySelector('.drop-mark, .canvas-viewport.dropping')`), false);
  // Pasted or chosen while an empty area is being typed in: it goes exactly there.
  await slide('two-column'); await click('.area-hint[data-area="b"]'); await paste(file('p', 600, 300, '#7A3E9D')); assert.deepEqual((await cur()).elements.map((e) => [e.type, e.slot?.area]), [['image', 'b']]);
  await click('.area-hint[data-area="a"]'); await type('/table'); await key('Enter'); assert.deepEqual((await cur()).elements.map((e) => [e.type, e.slot?.area]), [['image', 'b'], ['table', 'a']]);
  // Text keeps its room next to a picture in a layout made for a table.
  await slide('result', text('n1', 'body', 0, '결론입니다')); await paste(file('tall', 600, 900, '#37474F')); await pause(200);
  const note = await byId('n1'), res = (await images())[0]; assert.equal(res.slot.area, 'media'); assert.ok(note.y >= res.y + res.h && note.y + note.h <= 720 - 40, JSON.stringify([note.y, note.h, res.h]));
  assert.equal(await evaluate(`document.querySelectorAll('[data-overflow]').length`), 0);
  // Slides without a layout and the cover are as before.
  await run(`store.getState().addSlide(undefined, defaults.newSlide())`); await paste(file('p', 600, 300, '#7A3E9D')); assert.equal((await images())[0].slot, undefined); assert.equal(await evaluate(`document.querySelectorAll('.ratio-handle').length`), 0);

  await settled(); await pause(300); const saved = await evaluate('store.getState().deck'); await quit(); await launch(); assert.deepEqual(await evaluate('store.getState().deck'), saved, 'restart: identical deck');
  console.log('layout-drag: ok');
} finally { await quit(); await server.close(); }
