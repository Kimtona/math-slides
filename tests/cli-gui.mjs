/** The two ways of editing one deck: made with `mslides`, opened, edited and saved in the app, then edited with `mslides` again.
 * Real Electron window on a disposable profile. Run: node tests/cli-gui.mjs (needs a graphical session and dist-cli/page).
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { createServer as netServer } from 'node:net';
import path from 'node:path';
import { createServer } from 'vite';
import { mslides, mslidesEnv } from './cli-command.mjs';
import { testElectronEnv } from './electron-env.mjs';
import { makeTempDir } from './tmp-utils.mjs';

const require = createRequire(import.meta.url), root = path.join(import.meta.dirname, '..');
const profile = makeTempDir('mathslides-cli-gui-'), file = path.join(profile, 'deck.mslides'), opsFile = path.join(profile, 'ops.json');
const cli = (...args) => JSON.parse(execFileSync(...mslides(...args, '--json'), { encoding: 'utf8', env: mslidesEnv() }));
const load = () => JSON.parse(fs.readFileSync(file, 'utf8')), plain = (n) => (n.type === 'text' ? n.text : (n.content ?? []).map(plain).join(''));

fs.writeFileSync(path.join(profile, 'p.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><rect width="600" height="300" fill="#dde6f3"/></svg>');
fs.writeFileSync(opsFile, JSON.stringify({ ops: [
  { op: 'addSlide', layout: 'title', areas: { title: 'Made by mslides', meta: 'edited in the app' } },
  { op: 'addSlide', layout: 'toc', areas: { title: 'Contents', body: '1. One\n2. Two' } },
  { op: 'addSlide', after: '$part-1', name: 'text', layout: 'equation', areas: { title: 'An equation', lead: 'It says', equation: '$$\\frac{a}{b}$$', body: '- $a$: **one**\n- [the table](#slide-$table)' } },
  { op: 'addSlide', layout: 'figure', areas: { title: 'A picture', body: 'Look:', media: { image: 'p.svg', caption: 'Plot' } } },
  { op: 'addSlide', after: '$part-2', name: 'table', layout: 'result', areas: { title: 'A table', media: { table: { rows: [['A', 'B'], ['1', '2'], ['3', '4']] } }, body: 'It shows.' } },
  { op: 'addSlide', layout: 'code', areas: { title: 'Code', code: '```python\nx = 1\n```' } },
  { op: 'addSlide', layout: 'blank', elements: [{ type: 'shape', shape: 'roundRect', x: 100, y: 200, w: 240, h: 100, md: 'Box' }, { type: 'line', x1: 340, y1: 250, x2: 460, y2: 250, arrowEnd: true }, { type: 'text', x: 480, y: 230, w: 300, md: 'free text' }] },
  { op: 'addSlide', layout: 'finish', areas: { title: 'End' } },
] }));
const { names } = cli('new', opsFile, '--out', file), made = load();

const probe = netServer(); await new Promise((r) => probe.listen(0, '127.0.0.1', r)); const debugPort = probe.address().port; await new Promise((r) => probe.close(r));
const server = await createServer({ root, configLoader: 'runner', cacheDir: path.join(profile, 'vite'), logLevel: 'error', server: { host: '127.0.0.1', port: 5231, strictPort: true } });
await server.listen();
const wrapper = path.join(profile, 'main.cjs');
fs.writeFileSync(wrapper, `const { app } = require('electron'); app.setPath('userData', ${JSON.stringify(path.join(profile, 'data'))}); require(${JSON.stringify(path.join(root, 'electron/main.cjs'))});`);

let electron, socket, id = 0;
const pending = new Map(), pause = (ms = 150) => new Promise((r) => { setTimeout(r, ms); });
async function until(fn, message, timeout = 20000) { const start = Date.now(); while (Date.now() - start < timeout) { try { const v = await fn(); if (v) return v; } catch { /* not yet */ } await pause(100); } throw new Error(message); }
const send = (method, params = {}) => new Promise((resolve, reject) => { const key = ++id; pending.set(key, { resolve, reject }); socket.send(JSON.stringify({ id: key, method, params })); });
const evaluate = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const key = async (k, code = k, extra = {}) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code, ...extra }); await pause(); };
const doubleClick = async (x, y) => { for (const clickCount of [1, 2]) for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, button: 'left', clickCount, x, y }); await pause(300); };
const biggest = (el, inner = '') => `(() => { const e = [...document.querySelectorAll('[data-el-id="${el}"]')].sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0]${inner}; const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()`;
const state = (expression) => evaluate(`(() => { const s = window.store.getState(); return ${expression}; })()`);

try {
  electron = spawn(require('electron'), [wrapper, file, `--remote-debugging-port=${debugPort}`], { cwd: root, env: testElectronEnv({ ELECTRON_DEV_URL: 'http://127.0.0.1:5231' }), stdio: 'ignore' });
  const target = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find((t) => t.type === 'page'), 'no window');
  socket = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => socket.addEventListener('open', r, { once: true }));
  socket.addEventListener('message', (e) => { const d = JSON.parse(e.data), p = pending.get(d.id); if (p) { pending.delete(d.id); if (d.error) p.reject(Error(d.error.message)); else p.resolve(d.result); } });
  const opened = () => evaluate(`(async () => { window.store = (await import('/src/store/store.ts')).useStore; return window.store.getState().deck.id === ${JSON.stringify(made.deck.id)} && document.querySelectorAll('.thumb-num').length === ${made.deck.slides.length}; })()`);
  // The development server reloads the page once when it has found all packages: open twice in a row means that is over.
  await until(async () => { if (!await opened()) return false; await pause(1000); return opened(); }, 'the app did not open the file');
  assert.equal(await state('JSON.stringify(s.deck)'), JSON.stringify(made.deck), 'the app shows exactly the deck of the file: nothing has to be laid out again');

  // a text and a table cell, by double click and typing as a person does
  const body = made.deck.slides.find((s) => s.id === names.$text).elements.find((e) => e.slot?.area === 'lead').id, table = made.deck.slides.find((s) => s.id === names.$table).elements.find((e) => e.type === 'table').id;
  await evaluate(`window.store.getState().setCurrent?.(${JSON.stringify(names.$text)}) ?? window.store.setState({ currentSlideId: ${JSON.stringify(names.$text)}, selection: [] })`); await pause(300);
  let [x, y, , h] = await evaluate(biggest(body)); await doubleClick(x + 20, y + h / 2);
  assert.equal(await state('s.editingId'), body); await key('End', 'End', { windowsVirtualKeyCode: 35 }); await send('Input.insertText', { text: ' in the app' }); await pause(); await key('Escape'); await key('Escape');
  await evaluate(`window.store.setState({ currentSlideId: ${JSON.stringify(names.$table)}, selection: [] })`); await pause(300);
  [x, y, , h] = await evaluate(biggest(table, `.querySelectorAll('td,th')[2]`)); await doubleClick(x + 20, y + h / 2); if (await state('s.editingId') !== table) await doubleClick(x + 20, y + h / 2);
  await key('End', 'End', { windowsVirtualKeyCode: 35 }); await send('Input.insertText', { text: '00' }); await pause(); await key('Escape'); await key('Escape');
  const bytes = fs.readFileSync(file);
  await key('s', 'KeyS', { modifiers: 4, windowsVirtualKeyCode: 83 });
  await until(() => !fs.readFileSync(file).equals(bytes), 'the app did not save'); await pause(300);

  const saved = load(), changed = saved.deck.slides.filter((s, i) => JSON.stringify(s) !== JSON.stringify(made.deck.slides[i])).map((s) => s.id);
  assert.deepEqual(changed, [names.$text, names.$table], 'only the two edited slides differ'); assert.deepEqual(saved.assets, made.assets);
  const find = (deck, el) => deck.slides.flatMap((s) => s.elements).find((e) => e.id === el);
  assert.equal(plain(find(saved.deck, body).doc), 'It says in the app'); assert.equal(plain(find(saved.deck, table).rows[1][0].doc), '100');
  const { slides: _a, ...before } = made.deck, { slides: _b, ...after } = saved.deck; assert.deepEqual(after, before);

  // and back: mslides edits what the app saved, the app opens it
  const [shown] = cli('show', file, names.$text).slides;
  fs.writeFileSync(opsFile, JSON.stringify({ base: { [names.$text]: shown.base }, ops: [{ op: 'replaceText', el: body, find: 'in the app', with: 'twice' }] }));
  cli('apply', file, opsFile, '--in-place');
  const again = load(); assert.equal(plain(find(again.deck, body).doc), 'It says twice');
  assert.equal(JSON.stringify(again.deck.slides.filter((s) => s.id !== names.$text)), JSON.stringify(saved.deck.slides.filter((s) => s.id !== names.$text)), 'the other slides are as the app saved them');
  await evaluate(`window.store.getState().loadDeck(${JSON.stringify(again.deck)}, ${JSON.stringify(again.assets)})`);
  assert.equal(await state('JSON.stringify(s.deck)'), JSON.stringify(again.deck));
  console.log('PASS cli gui: a deck of mslides opens unchanged, is edited and saved in the app, and edited with mslides again');
} finally {
  socket?.close();
  if (electron?.exitCode === null) { electron.kill('SIGTERM'); await new Promise((r) => { electron.once('exit', r); }); }
  await server.close();
}
