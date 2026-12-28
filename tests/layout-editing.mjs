/** Starting or ending the editing of a text never moves anything: the caret appears where the hint ("발표 제목") was, and the text of
 * the editor lies exactly on the static text. Only typed content changes the layout. Every text area of every layout, with real clicks.
 * Real Electron window on a disposable profile. Run: node tests/layout-editing.mjs (needs a graphical session).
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
const profile = makeTempDir('mathslides-layout-editing-');
const probe = netServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const debugPort = probe.address().port;
await new Promise((r) => probe.close(r));
const server = await createServer({ root, configLoader: 'runner', cacheDir: path.join(profile, 'vite'), server: { host: '127.0.0.1', port: 5215, strictPort: true } });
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
  electron = spawn(require('electron'), [wrapper, `--remote-debugging-port=${debugPort}`], { cwd: root, env: testElectronEnv({ ELECTRON_DEV_URL: 'http://127.0.0.1:5215' }), stdio: ['ignore', 'pipe', 'pipe'] });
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

const key = async (k) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k }); await pause(120); };
const type = async (text) => { await send('Input.insertText', { text }); await pause(120); };
const run = (code) => evaluate(code).then(() => pause(150));
const mouse = async (x, y, clickCount = 1) => { for (const t of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type: t, button: 'left', clickCount, x, y }); await pause(clickCount === 1 ? 180 : 250); };
const shot = async (name) => { if (process.env.MATHSLIDES_TEST_OUTPUT) await writeFile(path.join(process.env.MATHSLIDES_TEST_OUTPUT, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };

/** Everything visible on the slide in slide px: hints (box and label), elements (box and each line of text), and the caret with its placeholder. */
const SEE = `(() => {
  const slide = document.querySelector('.slide.editable'), o = slide.getBoundingClientRect(), k = o.width / 1280;
  const R = (r) => [(r.x - o.x) / k, (r.y - o.y) / k, r.width / k, r.height / k].map((v) => Math.round(v * 10) / 10);
  const ink = (el) => { const out = [], w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); while (w.nextNode()) { const n = w.currentNode; if (!n.data.trim() || n.parentElement.closest('.code-lang, select, .img-caption')) continue; const r = document.createRange(); r.selectNodeContents(n); for (const b of r.getClientRects()) if (b.width > 0) out.push(R(b)); } for (const s of el.querySelectorAll('svg')) out.push(R(s.getBoundingClientRect())); return out; };
  const hints = Object.fromEntries([...slide.querySelectorAll('.area-hint')].map((h) => [h.dataset.area, { kind: h.dataset.kind, pill: h.classList.contains('pill'), box: R(h.getBoundingClientRect()), ink: ink(h)[0], label: h.textContent }]));
  const els = Object.fromEntries([...slide.querySelectorAll('.el')].filter((e) => !e.parentElement.closest('.el')).map((e) => [e.dataset.elId, { box: R(e.getBoundingClientRect()), ink: ink(e) }]));
  const ed = slide.querySelector('.el.editing'), p = ed && ed.querySelector('.is-editor-empty');
  let caret = null, ghost = null;
  if (ed && active()) { const c = active().view.coordsAtPos(active().state.selection.head); caret = R({ x: c.left, y: c.top, width: 0, height: c.bottom - c.top }); }
  if (p) { const st = getComputedStyle(p, '::before'); ghost = { text: st.content.replace(/^"|"$/g, ''), color: st.color }; }
  return { hints, els, editing: ed?.dataset.elId ?? null, caret, ghost, k, ox: o.x, oy: o.y };
})()`;
const see = () => evaluate(SEE);
const near = (a, b, t = 1) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= t);
const faults = [];
const check = (ok, what) => { if (!ok) faults.push(what); };
/** Whatever is in both pictures is at the same place in both. */
const still = (a, b, what, typedIn) => {
  for (const [n, h] of Object.entries(a.hints)) if (b.hints[n]) check(near(h.box, b.hints[n].box) && h.pill === b.hints[n].pill, `${what}: hint "${n}" moved ${h.box} → ${b.hints[n].box}`);
  for (const [i, e] of Object.entries(a.els)) if (b.els[i] && i !== typedIn) check(near(e.box, b.els[i].box) && near(e.ink.flat(), b.els[i].ink.flat()), `${what}: element moved ${e.box} → ${b.els[i].box}${near(e.box, b.els[i].box) ? ` (text ${JSON.stringify(e.ink)} → ${JSON.stringify(b.els[i].ink)})` : ''}`);
};
const at = (s, [x, y, w, h]) => [s.ox + (x + w / 2) * s.k, s.oy + (y + h / 2) * s.k];
const fresh = (preset) => run(`(async () => { const { newLayoutSlide } = await import('/src/model/layout/slides.ts'); store.getState().addSlide(undefined, newLayoutSlide('${preset}')); store.getState().select([]); })()`);
const deck = () => evaluate('JSON.stringify(store.getState().deck)');

/** Clicks the hint of an area: the editor opens in its place, nothing moves; Escape puts everything back. Leaves the area empty. */
async function openAndLeave(what, area) {
  const a = await see(), h = a.hints[area], d0 = await deck(), past0 = await evaluate('store.getState().past.length');
  await mouse(...at(a, h.ink));
  const b = await see(), box = b.els[b.editing]?.box;
  check(!!b.editing, `${what}: a click on the hint starts editing`); if (!b.editing) return;
  check(near(box.slice(0, 3), h.box.slice(0, 3)), `${what}: editor at ${box}, hint was at ${h.box}`);
  if (h.kind === 'text') {
    check(near([b.caret[1], b.caret[3]], [h.ink[1], h.ink[3]], 1.5), `${what}: caret line at ${b.caret}, hint text at ${h.ink}`);
    const x = h.box[0] + (Math.abs(h.ink[0] - h.box[0]) < 2 ? 0 : h.box[2] / 2);
    check(Math.abs(b.caret[0] - x) <= 2, `${what}: caret at x ${b.caret[0]}, expected ${x}`);
    check(b.ghost?.text === h.label, `${what}: shows "${b.ghost?.text}" instead of "${h.label}"`);
  }
  still(a, b, `${what}, editing starts`);
  if (h.kind === 'equation') await key('Escape');
  await key('Escape'); if ((await see()).editing) await key('Escape');
  const c = await see(); still(a, c, `${what}, editing ends`);
  check(Object.keys(c.hints).join() === Object.keys(a.hints).join(), `${what}: hints afterwards ${Object.keys(c.hints)}`);
  check(await deck() === d0 && await evaluate('store.getState().past.length') === past0, `${what}: an untouched area leaves no trace in the presentation or in undo`);
}

const P = (t, attrs) => ({ type: 'paragraph', ...(attrs ? { attrs } : {}), content: [{ type: 'text', text: t }] });
const li = (t) => ({ type: 'listItem', content: [P(t)] });
const DOCS = {
  title: { type: 'doc', content: [P('시뮬레이션에서 실제 트랙으로 옮기는 잔차 정책 학습과 그 한계에 대하여')] },
  rich: { type: 'doc', content: [P('긴 문단은 영역의 오른쪽 끝에서 다음 줄로 넘어가고, 편집을 시작해도 같은 자리에서 줄이 바뀌어야 한다. 그래야 고칠 곳을 찾기 쉽다.'), { type: 'bulletList', content: [li('첫째 항목'), li('둘째 항목')] }, { type: 'mathBlock', attrs: { latex: 'E = mc^2' } }, { type: 'paragraph', content: [{ type: 'text', text: '여기서 ' }, { type: 'mathInline', attrs: { latex: 'x^2' } }, { type: 'text', text: ' 는 값이다' }] }, { type: 'codeBlock', attrs: { language: 'python' }, content: [{ type: 'text', text: 'x = 1\ny = 2' }] }] },
  short: { type: 'doc', content: [P('한 줄 글')] },
};

try {
  await launch();
  await evaluate('document.fonts.ready.then(() => 1)');
  const presets = await evaluate(`(async () => { const p = await import('/src/model/layout/presets.ts'); return p.LAYOUT_IDS.filter((i) => p.LAYOUT_PRESETS[i].root && i !== 'toc'); })()`);
  for (const preset of presets) {
    // --- empty areas ---
    await fresh(preset);
    const first = await see(), areas = Object.keys(first.hints).filter((n) => first.hints[n].kind !== 'media' && !first.hints[n].pill);
    if (['title', 'compare', 'code'].includes(preset)) await shot(`60-${preset}-empty`);
    for (const area of areas) await openAndLeave(`${preset}/${area}`, area);
    if (preset === 'title') { const s = await see(); await mouse(...at(s, s.hints.title.ink)); await shot('61-title-editing'); await key('Escape'); }

    // --- with a title: the other areas, one after another; then typing in the order of reading ---
    for (const area of areas) {
      const s = await see(); if (!s.hints[area] || s.hints[area].pill) continue;
      if (area !== areas[0]) await openAndLeave(`${preset}/${area} below filled ones`, area);
      const h = (await see()).hints[area]; if (h.kind !== 'text') continue;
      await mouse(...at(await see(), h.ink)); const open = await see(); await type('가');
      const typed = await see();
      if (area === areas[0]) { check(near(open.els[open.editing].box, typed.els[open.editing].box), `${preset}/${area}: the first letter moves the text ${open.els[open.editing].box} → ${typed.els[open.editing].box}`); still(open, typed, `${preset}/${area}, first letter`, open.editing); }
      await key('Escape'); still(typed, await see(), `${preset}/${area}, leaving a filled text`);
    }

    // --- filled areas: static text and editor are the same picture ---
    await fresh(preset);
    await run(`(async () => { const { LAYOUT_PRESETS, areaNames } = await import('/src/model/layout/presets.ts'); const D = ${JSON.stringify(DOCS)};
      store.getState().addElements(areaNames(LAYOUT_PRESETS['${preset}'].root).filter((n) => n !== 'media').map((n) => ({ ...defaults.newText(0, 0, { doc: n === 'title' ? D.title : n === 'body' && !['compare', 'result', 'code', 'equation', 'takeaway'].includes('${preset}') ? D.rich : D.short }), slot: { area: n, order: 0 } }))); store.getState().select([]); })()`);
    const rest = await see(), before = await deck();
    for (const [i, e] of Object.entries(rest.els)) {
      await mouse(...at(rest, e.ink[0])); await mouse(...at(rest, e.ink[0]), 2); const on = await see();
      check(on.editing === i, `${preset}: double click edits the text`); still(rest, on, `${preset}: editing a filled text starts`);
      await key('Escape'); if ((await see()).editing) await key('Escape'); await run('store.getState().select([])'); still(rest, await see(), `${preset}: editing a filled text ends`);
    }
    check(await deck() === before, `${preset}: looking into the texts changed the presentation`);
  }

  // --- a cover, step by step: title first, then the names; the content is centred as a whole once there is some ---
  await fresh('title'); let s = await see();
  await mouse(...at(s, s.hints.title.ink)); await type('잔차 학습'); await key('Escape'); const one = await see();
  await mouse(...at(one, one.hints.meta.ink)); still(one, await see(), 'cover: opening the names'); await type('홍길동');
  const two = await see(), boxes = Object.values(two.els).map((e) => e.box), top = Math.min(...boxes.map((b) => b[1])), bottom = Math.max(...boxes.map((b) => b[1] + b[3]));
  assert.ok(Math.abs((top - 48) - (720 - 56 - bottom)) < 40, `cover stays centred (${top}…${bottom})`);
  await key('Escape'); still(two, await see(), 'cover: leaving the names');

  assert.deepEqual(faults, [], `${faults.length} faults`);
  console.log('layout-editing: ok');
} finally { await quit(); await server.close(); }
