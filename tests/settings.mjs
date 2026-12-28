/** Settings (gear button): four default text sizes that live in config.txt, next to the file and its shortcuts.
 * Real Electron windows on a disposable profile. Run: node tests/settings.mjs (needs a graphical session).
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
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
const profile = makeTempDir('mathslides-settings-');
const probe = netServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const debugPort = probe.address().port;
await new Promise((r) => probe.close(r));
const server = await createServer({ root, configLoader: 'runner', cacheDir: path.join(profile, 'vite'), server: { host: '127.0.0.1', port: 5216, strictPort: true } });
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
  electron = spawn(require('electron'), [wrapper, `--remote-debugging-port=${debugPort}`], { cwd: root, env: testElectronEnv({ ELECTRON_DEV_URL: 'http://127.0.0.1:5216' }), stdio: ['ignore', 'pipe', 'pipe'] });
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

const configPath = path.join(profile, 'config.txt');
const file = () => readFileSync(configPath, 'utf8');
const MOD = process.platform === 'darwin' ? 4 : 2, SHIFT = 8;
const comma = async (modifiers) => { for (const t of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type: t, key: ',', code: 'Comma', modifiers, windowsVirtualKeyCode: 188 }); await pause(450); };
const toast = () => evaluate(`[...document.querySelectorAll('.toast')].map((t) => t.textContent).join('|')`);
const deck = () => evaluate('JSON.stringify(store.getState().deck)').then(JSON.parse);
const fields = () => evaluate(`[...document.querySelectorAll('.settings-panel input')].map((i) => i.value)`);
const isOpen = () => evaluate(`!!document.querySelector('.settings-panel')`);
const open = async () => { if (!await isOpen()) await click('.settings-btn button'); assert.ok(await isOpen(), 'the gear opens Settings'); };
const input = (k) => `.settings-panel input[data-size="${k}"]`;
/** Focuses the field (its number gets selected) and types over it. */
const fill = async (k, v) => { await click(input(k)); await evaluate(`document.querySelector(${JSON.stringify(input(k))}).select()`); await type(v); };
const enter = async () => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter' }); await pause(300); };
const sizes = () => evaluate(`import('/src/model/config.ts').then((m) => { const c = m.getConfig(); return [c.heading1, c.heading2, c.heading3, c.bodySize, c.captionSize]; })`);
const outside = async () => { await mouse(700, 880); await pause(250); };

try {
  await launch();
  // The button stands right of the emoji one; opening Settings writes nothing.
  assert.ok(await evaluate(`(() => { const b = document.querySelector('.settings-btn'), p = b.previousElementSibling; return !b.nextElementSibling && /이모지/.test(p.querySelector('button').title); })()`));
  await open(); await shot('60-settings'); assert.deepEqual(await fields(), ['64', '40', '25', '16']);
  assert.equal(await evaluate(`document.querySelectorAll('.settings-panel input').length`), 4); assert.equal(existsSync(configPath), false);
  assert.ok(await evaluate(`document.querySelector('.settings-reset').disabled`));
  assert.ok(await evaluate(`(() => { const r = document.querySelector('.pop').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()`), 'inside the window');

  // Work on a presentation first: Settings must leave it alone.
  await outside();
  await run(`(() => { const s = store.getState(); s.updateElements([s.deck.titleElementId], (e) => { e.doc = defaults.textDoc('발표'); }); s.addSlide(); store.getState().addElements([{ ...defaults.newText(0, 0, { doc: defaults.textDoc('본문') }), id: 'b0', slot: { area: 'body', order: 0 } }]); })()`);
  await until(() => evaluate(`store.getState().saveState === 'saved'`), 'saved'); const before = await deck(), past = await evaluate('store.getState().past.length');

  // Enter saves; the file is made from the template; body text and ### go together.
  await open(); await fill('heading1', '72'); await enter(); assert.deepEqual(await sizes(), [72, 40, 25, 25, 16]);
  const template = await evaluate(`import('/src/model/config.ts').then((m) => m.configTemplate())`); assert.equal(file(), template.replace('heading-1 = 64', 'heading-1 = 72'));
  await fill('bodySize', '28'); await fill('captionSize', '18'); await outside(); assert.equal(await isOpen(), false); // leaving a field saves it, closing too
  await until(async () => (await sizes()).join() === '72,40,28,28,18', 'saved without Enter'); assert.match(file(), /heading-3 = 28\nbody-size = 28\ncaption-size = 18\n/);
  assert.deepEqual(await deck(), before, 'the open presentation is unchanged'); assert.equal(await evaluate('store.getState().past.length'), past);

  // Numbers out of range or no numbers at all are never saved.
  const good = file(); await open();
  for (const v of ['3', '999', '1.2.3', '']) { await fill('heading2', v || 'abc'); assert.equal(await evaluate(`document.querySelector(${JSON.stringify(input('heading2'))}).getAttribute('aria-invalid')`), 'true', v); assert.ok(await evaluate(`!!document.querySelector('.settings-error')`)); if (v === '3') await shot('61-invalid'); await enter(); assert.deepEqual(await fields(), ['72', '40', '28', '18'], v); }
  await fill('captionSize', '41'); await enter(); await fill('heading1', '90'); await key('Escape'); await pause(200); assert.deepEqual(await fields(), ['72', '40', '28', '18']); assert.equal(file(), good);
  await outside();

  // New things follow: a slide of this presentation, a free text, # and ### lines; then a new presentation.
  await run(`store.getState().addSlide(); store.getState().addElements([{ ...defaults.newText(0, 0, { doc: defaults.textDoc('본문') }), id: 'b1', slot: { area: 'body', order: 0 } }, { ...defaults.newText(80, 600, { doc: defaults.textDoc('자유') }), id: 'f1' }])`);
  const find = async (id) => (await deck()).slides.flatMap((s) => s.elements).find((e) => e.id === id);
  assert.deepEqual([(await find('b0')).style.fontSize, (await find('b1')).style.fontSize, (await find('f1')).style.fontSize], [25, 28, 28]);
  for (const [mark, size] of [['#', 72], ['##', 40], ['###', 28]]) { await run(`store.getState().addElements([{ ...defaults.newText(80, 300), id: 'h${mark.length}' }], { edit: true })`); await until(() => evaluate('!!active()'), 'editor'); await type(mark); await type(' '); await type('x'); await evaluate('store.getState().stopEditing()'); await pause(150); assert.equal((await find('h' + mark.length)).doc.content[0].attrs.fontSize, size, mark); }
  await until(() => evaluate(`store.getState().saveState === 'saved'`), 'saved'); const work = await deck();

  // After a restart they are still there, and so is the presentation.
  await pause(500); await quit(); await launch(); assert.deepEqual(await sizes(), [72, 40, 28, 28, 18]); await until(async () => JSON.stringify(await deck()) === JSON.stringify(work), 'the same presentation after the restart');
  await open(); assert.deepEqual(await fields(), ['72', '40', '28', '18']); await outside();
  await run(`import('/src/store/persistence.ts').then((m) => m.newProject())`); await pause(300);
  assert.deepEqual((await deck()).design, { base: 'standard', sizes: { deckTitle: 72, heading: 28, body: 28, caption: 18 } });

  // The file and its shortcuts still work, both ways; comments and other settings survive what Settings writes.
  const mine = '# 내 설정\nfont = Pretendard\nheading-1 = 45pt\n\n# 도형\nshape-fill = #FFEEAA\n'; writeFileSync(configPath, mine);
  await comma(MOD | SHIFT); assert.match(await toast(), /Configuration reloaded/); assert.deepEqual(await sizes(), [60, 40, 25, 25, 16]);
  assert.deepEqual((await deck()).design.sizes, { deckTitle: 60 }, 'a presentation nobody has worked on starts over with the new sizes');
  await open(); assert.deepEqual(await fields(), ['60', '40', '25', '16']); await fill('heading2', '44'); await enter();
  assert.equal(file(), '# 내 설정\nfont = Pretendard\nheading-1 = 45pt\nheading-2 = 44\nheading-3 = 25\nbody-size = 25\ncaption-size = 16\n\n# 도형\nshape-fill = #FFEEAA\n');
  // From the menu of the popover too.
  writeFileSync(configPath, file().replace('heading-2 = 44', 'heading-2 = 46')); await pause(450); await evaluate(`[...document.querySelectorAll('.settings-panel .menu-item')][1].click()`); await until(async () => (await sizes())[1] === 46, 'reloaded from the menu');

  // Reset: the four sizes only, even with a number just typed.
  await open(); await fill('heading1', '99'); await click('.settings-reset'); await until(async () => (await sizes()).join() === '64,40,25,25,16', 'reset'); await pause(300); assert.deepEqual(await fields(), ['64', '40', '25', '16']); await outside(); await pause(200);
  assert.match(file(), /^# 내 설정\nfont = Pretendard\nheading-1 = 64\n[\s\S]*shape-fill = #FFEEAA\n$/); assert.deepEqual(await sizes(), [64, 40, 25, 25, 16]);

  // A file with a mistake is the user's to correct: nothing is written over it, and Settings says so.
  const broken = file() + 'bogus = 1\n'; writeFileSync(configPath, broken); await open(); await fill('heading1', '70'); await enter(); assert.match(await toast(), /config\.txt에 오류/); assert.equal(file(), broken); assert.deepEqual(await fields(), ['64', '40', '25', '16']);
  await outside();
  // Before 1.4 the file listed 80/50/30: untouched lines follow today's sizes, and the file says so once it is opened.
  writeFileSync(configPath, '# old\nheading-1 = 80\nheading-2 = 50\nheading-3 = 30\nbody-size = 25\n'); await comma(MOD | SHIFT); assert.deepEqual(await sizes(), [64, 40, 25, 25, 16]);
  await comma(MOD); await until(() => file() === '# old\nheading-1 = 64\nheading-2 = 40\nheading-3 = 25\nbody-size = 25\ncaption-size = 16\n', 'the file says what applies');
  console.log('settings: ok');
} finally { await quit(); await server.close(); }
