/** Typing never makes a slide jump: every text area of every layout, filled in reading order and in reverse, letter by letter, with Korean
 * composition, line breaks, emptying, leaving, undo and redo. Texts move only when a height really changes, and then all is as it would be
 * laid out anyway. Real Electron window on a disposable profile. Run: node tests/layout-stability.mjs (needs a graphical session).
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

// Without ONLY: every layout, in three windows at a time (about a minute).
if (!process.env.ONLY) {
  const parts = ['title,title-left,toc,section,content,takeaway', 'two-column,three-column,two-row,finish', 'image-left,image-right,figure,equation,code,compare,result'];
  const codes = await Promise.all(parts.map((ONLY, i) => new Promise((r) => spawn(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, ONLY, PORT: String(5217 + i) }, stdio: 'inherit' }).on('exit', r))));
  process.exit(codes.some((c) => c !== 0) ? 1 : 0);
}
const PORT = Number(process.env.PORT);
const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const profile = makeTempDir('mathslides-layout-stability-');
const probe = netServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const debugPort = probe.address().port;
await new Promise((r) => probe.close(r));
const server = await createServer({ root, configLoader: 'runner', cacheDir: path.join(profile, 'vite'), server: { host: '127.0.0.1', port: PORT, strictPort: true } });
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
  electron = spawn(require('electron'), [wrapper, `--remote-debugging-port=${debugPort}`], { cwd: root, env: testElectronEnv({ ELECTRON_DEV_URL: `http://127.0.0.1:${PORT}` }), stdio: ['ignore', 'pipe', 'pipe'] });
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

const key = async (k) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k }); await pause(60); };
const type = async (text) => { await send('Input.insertText', { text }); await pause(120); };
const run = (code) => evaluate(code).then(() => pause(70));
const mouse = async (x, y, clickCount = 1) => { for (const t of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type: t, button: 'left', clickCount, x, y }); await pause(90); };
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

const enter = async () => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter' }); await pause(60); };
const back = async (n = 1) => { for (let i = 0; i < n; i++) { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace' }); } await pause(60); };
const quick = async (text) => { await send('Input.insertText', { text }); await pause(50); };
/** Korean input: each state of the syllable, as the input method shows it, then the finished one. */
const compose = async (...states) => { for (const text of states) { await send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }); await pause(40); } await quick(states.at(-1)); };
/** Places of everything, the box being typed in included; its hint and its box are the same place. */
const places = (s, area, id) => ({ ...Object.fromEntries(Object.entries(s.hints).filter(([, h]) => !h.pill).map(([n, h]) => ['hint:' + n, h.box])), ...Object.fromEntries(Object.entries(s.els).map(([i, e]) => [i === id ? 'hint:' + area : i, e.box])) });
const COVERED = ['title', 'title-left', 'toc', 'section', 'content', 'takeaway', 'two-column', 'three-column', 'two-row', 'finish', 'image-left', 'image-right', 'figure', 'equation', 'code', 'compare', 'result']; // a new layout is tested in every part
const result = {};
/** `grow`: heights may differ (a line more or less), places above must not. */
const same = (a, b, what, preset) => { for (const n of Object.keys(a)) if (b[n]) { const ok = near(a[n].slice(0, 3), b[n].slice(0, 3)); result[preset].checks++; if (!ok) { result[preset].jumps++; faults.push(`${what}: ${n} ${a[n]} → ${b[n]}`); } } };
const undo = () => run('store.getState().undo()'), redo = () => run('store.getState().redo()');

try {
  await launch(); await evaluate('document.fonts.ready.then(() => 1)');
  const presets = (await evaluate(`import('/src/model/layout/presets.ts').then((p) => p.LAYOUT_IDS.filter((i) => p.LAYOUT_PRESETS[i].root))`)).filter((p) => process.env.ONLY.split(',').includes(p) || p !== 'blank' && !COVERED.includes(p));
  for (const preset of presets) for (const order of ['down', 'up']) {
    result[preset] ??= { checks: 0, jumps: 0 };
    await fresh(preset); const start = await see(), areas = Object.keys(start.hints).filter((n) => start.hints[n].kind === 'text' && !start.hints[n].pill);
    if (order === 'up') areas.reverse();
    for (const [i, area] of areas.entries()) {
      const s0 = await see(), h = s0.hints[area], why = `${preset}/${area} (${order})`; if (!h) { faults.push(why + ': hint gone'); continue; }
      if (h.pill) { faults.push(why + ': became a pill'); result[preset].jumps++; }
      await mouse(...at(s0, h.ink)); const open = await see(), id = open.editing, at0 = places(open, area, id);
      same(places(s0), at0, why + ', opening', preset);
      const now = async (w) => { const p = places(await see(), area, id); same(at0, p, `${why}, ${w}`, preset); return p; };
      if (i % 2) { await quick('R'); await now('first letter'); await quick('esid'); await quick('ual'); await now('English'); }
      else { await compose('ㅈ', '자'); await now('first syllable'); await compose('ㄴ', '느', '는'); await compose('ㅊ', '차'); await now('Korean'); }
      await back(2); await now('two letters less');
      await key('Escape'); await now('leaving'); const left = places(await see(), area, id);
      await undo(); same(left, places(await see()), why + ', undo', preset); await redo(); same(left, places(await see(), area, id), why + ', redo', preset);
      // One line → two → one: afterwards everything is back.
      const s1 = await see(); const ink = s1.els[id].ink[0]; await mouse(...at(s1, ink)); await mouse(...at(s1, ink), 2); await key('End'); await enter(); await quick('x'); const two = await see();
      const grown = two.els[id].box[3] - s1.els[id].box[3]; if (!(grown > 10)) faults.push(`${why}: a second line makes the box taller (${grown})`);
      for (const [n, b] of Object.entries(places(two, area, id))) if (left[n]) { const d = Math.abs(b[1] - left[n][1]); if (d > grown + 1) faults.push(`${why}: a second line moved ${n} by ${d}, it is ${grown} tall`); }
      await quick('y'); same(places(two, area, id), places(await see(), area, id), why + ', typing in the second line', preset);
      await back(3); await now('back to one line');
      // Everything deleted: nothing moves, neither while editing nor on leaving; undo brings the text back in place.
      await run(`active().commands.selectAll()`); await back(); await now('emptied'); await key('Escape'); if ((await see()).editing) await key('Escape');
      const gone = await see(); if (!gone.hints[area] || gone.hints[area].pill) faults.push(why + ': no hint after emptying');
      same(at0, places(gone), why + ', leaving it empty', preset); await undo(); same(at0, places(await see(), area, id), why + ', undo emptying', preset);
      if (!(await see()).els[id]) faults.push(why + ': undo restores the text');
      if (process.env.SHOTS?.split(',').includes(`${preset}/${area}/${order}`)) await shot(`70-${preset}-${area}-${order}`);
    }
  }
  // A centred slide with only a title, then the subtitle: the title is in one place in every single frame, and nothing but the typed box is written.
  for (const [preset, area] of [['section', 'meta'], ['takeaway', 'body'], ['finish', 'meta']].filter(([p]) => presets.includes(p))) {
    await fresh(preset); await run(`store.getState().addElements([{ ...defaults.newText(0, 0, { doc: defaults.textDoc('이건 섹션') }), id: 'only-${preset}', slot: { area: 'title', order: 0 } }]); store.getState().select([])`);
    await evaluate(`(() => { const top = () => Math.round(document.querySelector('[data-el-id="only-${preset}"].el').getBoundingClientRect().top * 10); window.tops = new Set([top()]); window.on = true; window.writes = 0;
      const el = (s) => s.deck.slides.find((x) => x.id === s.currentSlideId)?.elements.find((e) => e.id === 'only-${preset}'); window.off = store.subscribe((a, b) => { if (el(a) !== el(b)) writes++; });
      const f = () => { if (!window.on) return; tops.add(top()); requestAnimationFrame(f); }; f(); })()`);
    const s = await see(); await mouse(...at(s, s.hints[area].ink)); await compose('ㅂ', '부', '붖', '부제'); await quick(' and more'); await back(4); await key('Escape');
    const [tops, writes] = await evaluate(`(() => { window.on = false; off(); return [[...tops], writes]; })()`); check(tops.length === 1 && writes === 0, `${preset}: title seen at ${tops}, written ${writes} times while the subtitle was typed`);
  }
  console.table(result);
  if (process.env.LIST) console.log(faults.slice(0, 60).join('\n'));
  assert.deepEqual(faults, [], `${faults.length} faults`);
  console.log('layout-stability: ok');
} finally { await quit(); await server.close(); }
