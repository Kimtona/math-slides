/** The link field in the production build. The other tests run unminified sources, which hid that Cmd+K never opened in the packaged app.
 * Real Electron window on a disposable profile. Run: node tests/links-build.mjs (needs a graphical session). */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createServer as netServer } from 'node:net';
import { createRequire } from 'node:module';
import { build, preview } from 'vite';
import { testElectronEnv } from './electron-env.mjs';
import { makeTempDir } from './tmp-utils.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const profile = makeTempDir('mathslides-build-');
const probe = netServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const debugPort = probe.address().port;
await new Promise((r) => probe.close(r));
// The build as the packaged app loads it (minified: class and function names are gone), but not into the project's dist/.
const outDir = path.join(profile, 'dist');
await build({ root, configLoader: 'runner', logLevel: 'error', build: { outDir, emptyOutDir: true } });
const server = await preview({ root, configLoader: 'runner', logLevel: 'error', build: { outDir }, preview: { host: '127.0.0.1', port: 5222, strictPort: true } });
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
  electron = spawn(require('electron'), [wrapper, `--remote-debugging-port=${debugPort}`], { cwd: root, env: testElectronEnv({ ELECTRON_DEV_URL: 'http://127.0.0.1:5222' }), stdio: ['ignore', 'pipe', 'pipe'] });
  electron.stderr.on('data', () => {});
  const target = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find((t) => t.type === 'page'), 'debug target');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => socket.addEventListener('open', r, { once: true }));
  socket.addEventListener('message', (e) => { const d = JSON.parse(e.data); const p = pending.get(d.id); if (p) { pending.delete(d.id); d.error ? p.reject(Error(d.error.message)) : p.resolve(d.result); } });
  await send('Runtime.enable');
  await until(() => evaluate(`!!document.querySelector('.propsbar')`), 'app mount');
}
async function quit() { socket?.close(); if (electron?.exitCode === null) { electron.kill('SIGTERM'); await new Promise((r) => electron.once('exit', r)); } }
const click = async (sel) => {
  const r = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw Error('Missing ' + ${JSON.stringify(sel)}); const r = e.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...r });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...r }); await pause(200);
};


const type = async (text) => { await send('Input.insertText', { text }); await pause(120); };
const key = async (k, code = k, extra = {}) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, ...extra }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, ...extra }); await pause(180); };
const MOD = process.platform === 'darwin' ? 4 : 2;
const cmd = (k) => key(k, 'Key' + k.toUpperCase(), { modifiers: MOD, windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0) });
const shown = (sel) => evaluate(`!!document.querySelector(${JSON.stringify(sel)})`);
const select = (whole) => evaluate(`(() => { const p = document.querySelector('.ProseMirror p'), t = document.createTreeWalker(p, 4).nextNode(); getSelection().setBaseAndExtent(t, 0, t, ${whole ? 't.length' : '3'}); })()`).then(() => pause());

try {
  await launch();
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 't', code: 'KeyT' }); await pause(400);
  if (!(await shown('.ProseMirror'))) { await click('.slide.editable .el'); await click('.slide.editable .el'); }
  await until(() => shown('.ProseMirror'), 'text editor');
  await type('Hello world');
  for (const [name, open] of [
    ['Cmd+K on selected text', async () => { await select(false); await cmd('k'); }],
    ['the toolbar button', async () => { await select(false); await click('.propsbar button[title^="링크"]'); }],
    ['Cmd+K on all text', async () => { await select(true); await cmd('k'); }],
  ]) {
    await open();
    assert.ok(await shown('.link-popover'), `${name} opens the link field in the built app`);
    await key('Escape');
  }
  // The same when the computer is busy and frames come late (a first start): no key may reach the text behind the field.
  await evaluate(`window.realRaf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (f) => realRaf((t) => setTimeout(() => f(t), 400))`);
  await select(false); await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'k', code: 'KeyK', modifiers: MOD, windowsVirtualKeyCode: 75 }); await send('Input.insertText', { text: 'example.org' });
  assert.deepEqual(await evaluate(`[document.querySelector('.ProseMirror')?.textContent, document.querySelector('.link-input')?.value]`), ['Hello world', 'example.org'], 'typed right after Cmd+K');
  await key('Escape'); assert.deepEqual([await shown('.link-popover'), await shown('.ProseMirror')], [false, true], 'Escape closes only the field');
  await evaluate('window.requestAnimationFrame = realRaf');
  await select(false); await cmd('k'); await type('example.com'); await key('Enter', 'Enter', { windowsVirtualKeyCode: 13, text: '\r' });
  assert.equal(await evaluate(`document.querySelector('.ProseMirror a.user-link')?.getAttribute('href')`), 'https://example.com', 'and Enter applies it');
  console.log('PASS link field in the production build');
} finally { await quit(); await new Promise((r) => server.httpServer.close(r)); }
