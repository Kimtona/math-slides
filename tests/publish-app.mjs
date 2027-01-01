/**
 * The app with its publishing window, for the tests: a hidden window with a data folder, a home folder, a repository and a web site of its own.
 * Nothing leaves this computer. What git and the command believe to be github.com and <name>.github.io are folders and a server in here.
 * With MATHSLIDES_APP (the program of a packaged app, as in file-conflicts.mjs) the page cannot be told what to edit, and only an archive that is connected already can be used.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { createServer as netServer } from 'node:net';
import path from 'node:path';
import { mslides, mslidesEnv } from './cli-command.mjs';
import { testElectronEnv } from './electron-env.mjs';
import { doc, p, t, text } from './site-deck.mjs';
import { makeTempDir } from './tmp-utils.mjs';

const require = createRequire(import.meta.url), root = path.join(import.meta.dirname, '..');
export const packaged = process.env.MATHSLIDES_APP ? path.resolve(process.env.MATHSLIDES_APP) : null;
export const pause = (ms = 150) => new Promise((r) => { setTimeout(r, ms); });
export async function until(fn, message, timeout = 30000) { const start = Date.now(); let last; while (Date.now() - start < timeout) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await pause(80); } throw new Error(`${message} (last: ${JSON.stringify(last)})`); }
const freePort = async () => { const s = netServer(); await new Promise((r) => s.listen(0, '127.0.0.1', r)); const { port } = s.address(); await new Promise((r) => s.close(r)); return port; };
export const slide = (id, ...words) => ({ id, background: '#ffffff', notes: '', elements: words.map((w, i) => text(`${id}-${i}`, 80, 60 + i * 130, 1000, doc(p(t(w))))) });
export const deckOf = (id, title, slides) => ({ format: 'mathslides', version: 1, deck: { version: 1, id, title, slides }, assets: {} });

export async function place(name) {
  const dir = fs.realpathSync(makeTempDir(`mathslides-${name}-`)), at = (...f) => path.join(dir, ...f);
  for (const f of ['home', 'data', 'bin']) fs.mkdirSync(at(f));
  const git = (...a) => execFileSync('git', a, { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } }).trim();
  const repository = (n = 'remote.git') => { git('init', '-q', '--bare', '-b', 'main', at(n)); return at(n); };
  const remote = repository();
  /** The web site: what is in the repository, as soon as `web.shows` says so. */
  const web = { shows: true, hits: 0, agents: new Set() };
  const server = http.createServer((q, r) => {
    web.hits++; web.agents.add(q.headers['user-agent']);
    const file = decodeURIComponent(q.url.slice(1)).replace(/(^|\/)$/, '$1index.html');
    try { if (!web.shows) throw 0; const body = execFileSync('git', ['--git-dir', remote, 'show', `main:${file}`], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 }); r.end(body); } catch { r.writeHead(404); r.end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  web.url = `http://127.0.0.1:${server.address().port}/`;
  const cli = (...args) => JSON.parse(execFileSync(...mslides(...args, '--json'), { encoding: 'utf8', env: mslidesEnv(), maxBuffer: 1 << 28 }));
  return { dir, at, git, repository, remote, web, cli, close: () => server.close() };
}

/** Starts the app. `env` is what git and the command get to see. `realTime`: it waits for a web site as long as for a user (with the real GitHub). */
export async function launch(here, { file, env = {}, url, size, realTime = false } = {}) {
  assert.ok(packaged || url, 'the page comes from devServer(): dist/ may be missing, or older than the source');
  const port = await freePort(), wrapper = here.at('main.cjs'), opened = here.at('dialogs.json');
  fs.writeFileSync(wrapper, `const { app, dialog } = require('electron'), fs = require('fs'); app.setPath('userData', ${JSON.stringify(here.at('data'))}); app.setPath('home', ${JSON.stringify(here.at('home'))});
    dialog.showOpenDialog = async () => { const filePaths = JSON.parse(fs.readFileSync(${JSON.stringify(opened)}, 'utf8')); return { canceled: !filePaths.length, filePaths }; };
    Object.assign(process.env, ${JSON.stringify(env)});
    ${realTime ? `{ const hidden = process.env.MATHSLIDES_TEST_HIDDEN; delete process.env.MATHSLIDES_TEST_HIDDEN; require(${JSON.stringify(path.join(root, 'electron/publish.cjs'))}); process.env.MATHSLIDES_TEST_HIDDEN = hidden; }` : ''}
    require(${JSON.stringify(path.join(root, 'electron/main.cjs'))});`);
  const program = packaged ?? require('electron');
  const args = [...(packaged ? [`--user-data-dir=${here.at('data')}`] : [wrapper]), ...(file ? [file] : []), `--remote-debugging-port=${port}`];
  const child = spawn(program, args, { cwd: root, stdio: 'ignore', env: testElectronEnv({ GIT_CONFIG_GLOBAL: here.at('gitconfig'), ...(url ? { ELECTRON_DEV_URL: url } : {}), ...(packaged ? env : {}) }) });
  let id = 0; const pending = new Map(), problems = [];
  const target = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page'), 'no window');
  const socket = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => socket.addEventListener('open', r, { once: true }));
  socket.addEventListener('message', (e) => { const d = JSON.parse(e.data), w = pending.get(d.id); if (w) { pending.delete(d.id); if (d.error) w.reject(Error(d.error.message)); else w.resolve(d.result); } else if (d.method === 'Runtime.exceptionThrown') problems.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text); });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const key = ++id; pending.set(key, { resolve, reject }); socket.send(JSON.stringify({ id: key, method, params })); });
  const js = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
  await send('Runtime.enable');
  await until(() => js(`document.querySelectorAll('.thumb-num').length > 0 && ${file ? `document.querySelector('.title-input').value === ${JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8')).deck.title)}` : 'true'}`), 'the app did not open the file');
  if (size) await send('Emulation.setDeviceMetricsOverride', { width: size[0], height: size[1], deviceScaleFactor: 1, mobile: false });
  const q = (s) => JSON.stringify(s), app = {
    send, js, problems, child,
    has: (s) => js(`!!document.querySelector(${q(s)})`), text: (s) => js(`document.querySelector(${q(s)})?.innerText ?? null`),
    see: (s, what = `${s} did not appear`, ms) => until(() => app.has(s), what, ms), gone: (s, ms) => until(async () => !(await app.has(s)), `${s} did not go away`, ms),
    /** A click where the element is, as with a mouse: something lying over it is a failure. */
    async click(s) {
      await until(() => js(`(() => { const e = document.querySelector(${q(s)}); return !!e && !e.disabled; })()`), `${s} cannot be clicked`);
      const [x, y, top] = await js(`(() => { const e = document.querySelector(${q(s)}); e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(), x = r.x + Math.min(r.width / 2, 60), y = r.y + r.height / 2, o = document.elementFromPoint(x, y); return [x, y, !!o && (e.contains(o) || o.contains(e)) ? '' : o?.outerHTML.slice(0, 120) ?? 'nothing']; })()`);
      assert.equal(top, '', `something lies over ${s}`);
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x, y });
      await pause(60);
    },
    async clickText(s, words) { await until(() => js(`(() => { document.querySelectorAll('[data-t]').forEach((e) => e.removeAttribute('data-t')); const e = [...document.querySelectorAll(${q(s)})].find((x) => x.textContent.includes(${q(words)})); e?.setAttribute('data-t', ''); return !!e; })()`), `no ${s} with "${words}"`); await app.click('[data-t]'); },
    async type(s, value) { await js(`(() => { const e = document.querySelector(${q(s)}); e.focus(); e.select?.(); })()`); await send('Input.insertText', { text: value }); await pause(60); },
    async key(key, code = key, extra = {}) { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, ...extra }); await pause(); },
    /** The lines about publishing in the export menu: [name, state]. */
    async menu(pick) {
      if (!(await app.has('.pub-items'))) await app.click('.export-menu > .tbtn');
      await app.see('.pub-items'); await until(() => js(`![...document.querySelectorAll('.pub-state')].some((e) => !e.textContent)`), 'the menu does not know whether the deck has changed');
      const lines = await js(`[...document.querySelectorAll('.pub-items .menu-item')].map((e) => [e.children[0].textContent, e.children[1]?.textContent ?? ''])`);
      if (pick) await app.clickText('.pub-items .menu-item', pick); else await app.click('.export-menu > .tbtn');
      return lines;
    },
    ready: (ms = 60000) => until(() => js(`!document.querySelector('.pub .wait') && !!document.querySelector('.pub iframe') && !document.querySelector('[data-act=publish]')?.hasAttribute('data-wait')`), 'no preview', ms),
    step: (...steps) => until(async () => { const s = await js(`document.querySelector('[data-step]')?.dataset.step ?? null`); return steps.includes(s) ? s : null; }, `never at ${steps.join('/')}`, 60000),
    /** Runs something in the previewed page. */
    async inside(expression) {
      const frame = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'iframe' && x.url.startsWith('mslides-preview:')), 'no previewed page'), ws = new WebSocket(frame.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener('open', r, { once: true }));
      const answer = new Promise((r) => ws.addEventListener('message', (e) => { const d = JSON.parse(e.data); if (d.id === 1) r(d.result?.result?.value); })); ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
      try { return await answer; } finally { ws.close(); }
    },
    async picture(name) { if (process.env.MATHSLIDES_TEST_OUTPUT) { await pause(300); fs.mkdirSync(process.env.MATHSLIDES_TEST_OUTPUT, { recursive: true }); fs.writeFileSync(path.join(process.env.MATHSLIDES_TEST_OUTPUT, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } },
    async quit() { assert.deepEqual(problems, [], 'faults in the page'); const ended = new Promise((r) => child.once('exit', r)); child.kill('SIGTERM'); await ended; socket.close(); },
  };
  return app;
}
/** The page of the development server, so that a test can edit the deck through the store of the app. */
export async function devServer(here) {
  if (packaged) return { url: undefined, close: async () => {} }; // it has its own page
  const { createServer } = await import('vite'), port = await freePort();
  const server = await createServer({ root, configLoader: 'runner', cacheDir: here.at('vite'), logLevel: 'error', server: { host: '127.0.0.1', port, strictPort: true, hmr: false } });
  await server.listen();
  return { url: `http://127.0.0.1:${port}`, close: () => server.close() };
}
