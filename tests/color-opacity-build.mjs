/** Opacity in the production build, through the interface only (keys, mouse, what is drawn, exported files).
 * Real Electron window on a disposable profile. Run: node tests/color-opacity-build.mjs (needs a graphical session). */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createServer as netServer } from 'node:net';
import { createRequire } from 'node:module';
import { build, preview } from 'vite';
import { testElectronEnv } from './electron-env.mjs';
import JSZip from 'jszip';
import { makeTempDir } from './tmp-utils.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const profile = makeTempDir('mathslides-opacity-build-');
const probe = netServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const debugPort = probe.address().port;
await new Promise((r) => probe.close(r));
// The build as the packaged app loads it (minified), but not into the project's dist/. MATHSLIDES_TEST_APP=<path to MathSlides.app> drives that app itself instead.
const packaged = process.env.MATHSLIDES_TEST_APP, outDir = path.join(profile, 'dist');
if (!packaged) await build({ root, configLoader: 'runner', logLevel: 'error', build: { outDir, emptyOutDir: true } });
const server = packaged ? null : await preview({ root, configLoader: 'runner', logLevel: 'error', build: { outDir }, preview: { host: '127.0.0.1', port: 5224, strictPort: true } });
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
  electron = packaged
    ? spawn(path.join(packaged, 'Contents/MacOS/MathSlides'), [`--user-data-dir=${profile}`, `--remote-debugging-port=${debugPort}`], { env: testElectronEnv(), stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn(require('electron'), [wrapper, `--remote-debugging-port=${debugPort}`], { cwd: root, env: testElectronEnv({ ELECTRON_DEV_URL: 'http://127.0.0.1:5224' }), stdio: ['ignore', 'pipe', 'pipe'] });
  electron.stderr.on('data', () => {});
  const target = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find((t) => t.type === 'page'), 'debug target');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => socket.addEventListener('open', r, { once: true }));
  socket.addEventListener('message', (e) => { const d = JSON.parse(e.data); const p = pending.get(d.id); if (p) { pending.delete(d.id); d.error ? p.reject(Error(d.error.message)) : p.resolve(d.result); } });
  await send('Runtime.enable');
  await until(() => evaluate(`!!document.querySelector('.propsbar')`), 'app mount');
  await evaluate(`window.testFiles = {}; window.showSaveFilePicker = async ({ suggestedName }) => ({ name: suggestedName, createWritable: async () => ({ write: async (blob) => { testFiles[suggestedName] = [...new Uint8Array(await blob.arrayBuffer())]; }, close: async () => {} }) });`);
}
async function quit() { socket?.close(); if (electron?.exitCode === null) { electron.kill('SIGTERM'); await new Promise((r) => electron.once('exit', r)); } }
const click = async (sel) => {
  const r = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw Error('Missing ' + ${JSON.stringify(sel)}); const r = e.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...r });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...r }); await pause(200);
};


const shotDir = process.env.MATHSLIDES_TEST_OUTPUT;
const shot = async (name) => { if (shotDir) await writeFile(path.join(shotDir, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };

const key = async (k, code = k, extra = {}) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, ...extra }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, ...extra }); await pause(200); };
const cmd = (k, extra = 0) => key(k, 'Key' + k.toUpperCase(), { modifiers: (process.platform === 'darwin' ? 4 : 2) + extra, windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0) });
const HILITE = '.propsbar button[title^="강조 (Highlight)"]', TEXT = '.propsbar button[title^="글자 색 (Text Color)"]', SLIDER = '.palette-opacity input[type=range]';
const alpha = (sel, prop = 'backgroundColor') => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const m = getComputedStyle(e).${prop}.match(/[\\d.]+/g); return m.length > 3 ? Math.round(m[3] * 100) : 100; })()`);
const drag = async (to) => {
  const g = await evaluate(`(() => { const e = document.querySelector('${SLIDER}'), r = e.getBoundingClientRect(); return { x: r.x + 8, y: r.y + r.height / 2, w: r.width - 16, v: Number(e.value) }; })()`);
  const mouse = (type, v) => send('Input.dispatchMouseEvent', { type, x: g.x + g.w * v / 100, y: g.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  await mouse('mousePressed', g.v); for (let k = 1; k <= 7; k++) { await mouse('mouseMoved', g.v + (to - g.v) * k / 7); await pause(100); } await mouse('mouseReleased', to); await pause(200);
};
const about = (v, want, why) => assert.ok(v !== null && Math.abs(v - want) <= 2, `${why}: ${v}`);

try {
  await launch();
  await key('t', 'KeyT'); await until(() => evaluate(`!!document.querySelector('.ProseMirror')`), 'text editor');
  await send('Input.insertText', { text: 'A long highlighted sentence that needs more than one line on the slide, so the lines of the highlight lie next to each other and every part of it shows the same color' }); await pause(300);
  await cmd('a'); await click(HILITE); await click('.text-palette .text-swatch[aria-label="Standard Yellow"]');
  assert.equal(await alpha('.ProseMirror mark'), 100);
  await click(HILITE); await drag(40); about(await alpha('.ProseMirror mark'), 40, 'highlight'); await shot('build-highlight');
  await cmd('z'); assert.equal(await alpha('.ProseMirror mark'), 100, 'one undo for the drag'); await cmd('z', 8); about(await alpha('.ProseMirror mark'), 40, 'redo');
  await click('.text-palette .text-swatch[aria-label="Standard Pink"]'); about(await alpha('.ProseMirror mark'), 40, 'another color keeps the opacity');
  await click(TEXT); await drag(70); about(await alpha('.ProseMirror mark span', 'color'), 70, 'text color');
  await pause(1500); await quit(); await launch(); // autosave, restart
  about(await alpha('.slide.editable mark'), 40, 'highlight after a restart'); about(await alpha('.slide.editable mark span', 'color'), 70, 'text color after a restart'); about(await alpha('.thumb-inner mark'), 40, 'thumbnail');
  await key('F5'); await pause(500); about(await alpha('.presenter mark'), 40, 'presenter'); await key('Escape');
  await cmd('e'); await until(() => evaluate('Object.keys(testFiles).length'), 'pptx', 40000);
  const zip = await JSZip.loadAsync(Buffer.from(await evaluate('Object.values(testFiles)[0]')));
  const xml = (await Promise.all(Object.keys(zip.files).filter((f) => /slides\/slide\d+\.xml$/.test(f)).map((f) => zip.file(f).async('string')))).join('');
  about(Number(/<a:highlight><a:srgbClr val="EC4899"><a:alpha val="(\d+)"/.exec(xml)?.[1]) / 1000, 40, 'PPTX highlight'); assert.ok(!xml.includes(';highlight='));
  if (!packaged) { await cmd('p'); assert.ok((await until(async () => { const b = await readFile(path.join(profile, 'out.pdf')); return b.length && b; }, 'pdf')).includes('/ca '), 'PDF with transparency'); }
  console.log(`PASS opacity in the ${packaged ? 'packaged app' : 'production build'}: drag, undo, restart, presenter, export`);
} finally { await quit(); if (server) await new Promise((r) => server.httpServer.close(r)); }
