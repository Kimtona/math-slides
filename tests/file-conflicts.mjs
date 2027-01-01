/** A .mslides file that is open here and changed by others: the real app, the real `mslides`, files on disk and handles of the file dialog.
 * MATHSLIDES_APP=<…/MathSlides.app/Contents/MacOS/MathSlides> tests a packaged app instead of the source (with MSLIDES_COMMAND its command, too).
 * Real Electron windows (hidden) on disposable profiles. Run: node tests/file-conflicts.mjs [part …] (needs dist-cli/page).
 */
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { createServer as netServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { build, preview } from 'vite';
import { readDeck, saveDeck } from '../cli/lib/files.mjs';
import { mslides, mslidesEnv } from './cli-command.mjs';
import { testElectronEnv } from './electron-env.mjs';
import { makeTempDir } from './tmp-utils.mjs';

const require = createRequire(import.meta.url), root = path.join(import.meta.dirname, '..'), top = makeTempDir('mathslides-conflicts-');
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); }), wanted = process.argv.slice(2);
async function until(fn, message, timeout = 15000) { const start = Date.now(); let last; while (Date.now() - start < timeout) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } await pause(60); } throw new Error(`timed out: ${message}${last ? ` (${last.message})` : ''}`); }
const freePort = async () => { const p = netServer(); await new Promise((r) => { p.listen(0, '127.0.0.1', r); }); const { port } = p.address(); await new Promise((r) => { p.close(r); }); return port; };
const cli = (...args) => new Promise((resolve) => { execFile(...mslides(...args, '--json'), { encoding: 'utf8', maxBuffer: 1 << 28, env: mslidesEnv() }, (_e, out) => resolve(JSON.parse(out))); });

const vitePort = await freePort(), url = `http://127.0.0.1:${vitePort}`;
// The page is built once, like the page of the packaged app. This test starts more than thirty apps, often three at a time, and from the
// development server each of them would load some two hundred files one by one: too much for the three processors of a CI machine.
const page = path.join(top, 'page'), modules = { persist: 'persistence', watch: 'fileWatch', kept: 'keptWork' };
const exposed = { name: 'expose', transform: (code, id) => (id === path.join(root, 'src/main.tsx') ? `${code}\n${Object.entries(modules).map(([k, m]) => `import * as test_${k} from './store/${m}';`).join('')}\nObject.assign(window, { store: useStore, ${Object.keys(modules).map((k) => `${k}: test_${k}`).join(', ')} });` : undefined) };
await build({ root, configLoader: 'runner', logLevel: 'error', plugins: [exposed], build: { outDir: page, emptyOutDir: true } });
const server = await preview({ root, configLoader: 'runner', logLevel: 'error', build: { outDir: page }, preview: { host: '127.0.0.1', port: vitePort, strictPort: true } });

const packaged = process.env.MATHSLIDES_APP;
/** Tidying up after a part. What goes wrong here is a failure of its own and never takes the place of what went wrong before. */
let bad = 0;
const tidy = async (what, fn) => { try { await fn(); } catch (e) { bad++; console.log(`FAIL tidying up: ${what}\n${e.stack}`); } };
/** This process also serves the pages of the apps: as long as a command runs here with execFileSync, no app can load anything. */
const command = async (file, ...args) => { try { return (await promisify(execFile)(file, args, { encoding: 'utf8' })).stdout; } catch (e) { throw Object.assign(new Error(`${file} ${args.join(' ')}: ${e.code} ${e.stdout}${e.stderr}`), { code: e.code }); } };

/** One MathSlides with a profile of its own. Several of them are what several windows would be: the app itself has only one. */
async function app(name, profile = path.join(top, `profile-${name}`)) {
  const answer = path.join(top, `${name}.answer`), asked = path.join(top, `${name}.asked`);
  const wrapper = path.join(top, `${name}.cjs`), order = path.join(top, `${name}.open`);
  const setup = `const { app, dialog } = require('electron'), fs = require('fs');
    // The dialogs of the system cannot be operated here: this is what the user chooses in them, and what they were asked with.
    const choose = (kind) => (_win, options) => { fs.appendFileSync(${JSON.stringify(asked)}, JSON.stringify({ kind, name: options.defaultPath }) + '\\n'); const p = JSON.parse(fs.readFileSync(${JSON.stringify(answer)}, 'utf8')); return Promise.resolve(p ? { canceled: false, filePath: p, filePaths: [p] } : { canceled: true, filePath: '', filePaths: [] }); };
    dialog.showSaveDialog = choose('save'); dialog.showOpenDialog = choose('open');
    setInterval(() => { try { const p = fs.readFileSync(${JSON.stringify(order)}, 'utf8'); fs.rmSync(${JSON.stringify(order)}); app.emit('open-file', { preventDefault() {} }, p); } catch {} }, 60);`;
  fs.writeFileSync(wrapper, `require('electron').app.setPath('userData', ${JSON.stringify(profile)});\n${setup}\nrequire(${JSON.stringify(path.join(root, 'electron/main.cjs'))});`);
  let child, socket, id = 0;
  const pending = new Map(), errors = [];
  const send = (method, params = {}) => new Promise((resolve, reject) => { const key = ++id; pending.set(key, { resolve, reject }); socket.send(JSON.stringify({ id: key, method, params })); });
  const js = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const self = {
    js, send, errors, dialogs: false, // true: the dialogs of the installed app, answered with `choose`; false: those of the browser
    choose(p) { fs.rmSync(asked, { force: true }); fs.writeFileSync(answer, JSON.stringify(p)); },
    asked: () => (fs.existsSync(asked) ? fs.readFileSync(asked, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []),
    saveAs: async () => { await js('void persist.saveProject(true)'); await pause(60); await until(() => js('persist.idle()'), 'the save ends'); },
    does: (act) => js(`document.querySelector('.file-notice [data-act="${act}"]').click()`),
    async start(...files) { try { return await self.launch(...files); } catch (e) { const seen = await self.state(); await tidy('an app that did not start', () => self.quit()); throw new Error(`${e.message}: ${seen}`, { cause: e }); } },
    async launch(...files) {
      // The app picks its port itself. One that was free a moment ago may be taken by another test by now, and then the app runs but cannot be reached.
      child = spawn(...(packaged ? [packaged, [...files, `--user-data-dir=${profile}`, '--inspect=0', '--remote-debugging-port=0']] : [require('electron'), [wrapper, ...files, '--remote-debugging-port=0']]), { cwd: root, env: testElectronEnv({ ELECTRON_DEV_URL: url, ...(self.dialogs ? { MATHSLIDES_TEST_DIALOGS: '1' } : {}) }), stdio: ['ignore', 'ignore', 'pipe'] });
      const started = child; let log = ''; child.stderr.on('data', (d) => { log = (log + d).slice(-20000); });
      const port = await until(() => { if (started.exitCode !== null) throw new Error(`the app has ended: ${log.slice(-500)}`); return /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(log)?.[1]; }, 'the port of the app');
      if (packaged) { // a packaged app takes no wrapper: the same is done from outside, through the debugger of its main process
        const main = new WebSocket(await until(() => /Debugger listening on (ws:\S+)/.exec(log)?.[1], 'the main process')); await new Promise((r) => { main.addEventListener('open', r, { once: true }); });
        const done = new Promise((resolve, reject) => { main.addEventListener('message', (e) => { const { result } = JSON.parse(e.data); if (result.exceptionDetails) reject(new Error(JSON.stringify(result.exceptionDetails))); else resolve(); }); });
        main.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `((require) => { ${setup} })(process.mainModule.require.bind(process.mainModule)); 0` } })); await done; main.close();
      }
      const target = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'), 'window');
      socket = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => { socket.addEventListener('open', r, { once: true }); });
      socket.addEventListener('message', (e) => { const d = JSON.parse(e.data), p = pending.get(d.id); if (p) { pending.delete(d.id); if (d.error) p.reject(Error(d.error.message)); else p.resolve(d.result); } else if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description ?? 'error'); });
      await send('Runtime.enable');
      await until(() => js(`(() => { if (!window.store || !document.querySelector('.propsbar')) return false;
        window.toasts ??= (() => { const l = []; new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.classList?.contains('toast')) l.push(n.textContent); }).observe(document.body, { childList: true }); return l; })(); return true; })()`), 'the app is there');
      return self;
    },
    /** Why does an app not get ready? What its page shows, and whether the computer or this process is overloaded. */
    async state() {
      const limit = (p) => Promise.race([p.catch((e) => e.message), pause(3000).then(() => 'no answer in 3 s')]), since = Date.now(), ms = async (p) => { await p; return Date.now() - since; };
      const [page, serving, late] = await Promise.all([socket?.readyState === 1 ? limit(js(`JSON.stringify({ state: document.readyState, files: performance.getEntriesByType('resource').length, slowest: performance.getEntriesByType('resource').sort((a, b) => b.duration - a.duration).slice(0, 3).map((e) => [e.name.split('/').at(-1), Math.round(e.startTime), Math.round(e.requestStart), Math.round(e.responseEnd)]), text: document.body?.innerText.slice(0, 200) })`)) : 'not connected', ms(limit(fetch(url))), ms(pause(100))]);
      const all = await command('ps', 'ax', '-o', 'pid,ppid,pcpu,rss,etime,command').catch((e) => e.message);
      return `page ${page}; a file of the page took ${serving} ms, a pause of 100 ms took ${late} ms; load ${os.loadavg().map((n) => n.toFixed(1))} on ${os.cpus().length} processors, ${Math.round(os.freemem() / 1e6)} MB free, child ${child?.exitCode ?? child?.signalCode ?? 'runs'}\n${all.split('\n').filter((l) => l.includes('Electron.app') || Number(l.trim().split(/\s+/)[2]) > 20).map((l) => l.slice(0, 170)).join('\n')}`;
    },
    async quit(signal = 'SIGTERM') { socket?.close(); if (child?.exitCode === null && !child.signalCode) { child.kill(signal); await new Promise((r) => { child.once('exit', r); }); } },
    open: (file) => fs.writeFileSync(order, file),
    title: () => js('store.getState().deck.title'), setTitle: (t) => js(`store.getState().commit((d) => { d.title = ${JSON.stringify(t)}; })`),
    notes: () => js('store.getState().deck.slides.map((s) => s.notes)'), note: (n, t) => js(`store.getState().commit((d) => { d.slides[${n}].notes = ${JSON.stringify(t)}; })`),
    notice: () => js(`document.querySelector('.file-notice span')?.textContent ?? null`), choice: () => js(`[...document.querySelectorAll('.file-conflict [data-choice]')].map((b) => b.dataset.choice).join(' ')`),
    press: (what) => js(`document.querySelector(${JSON.stringify(what === 'load-notice' ? '.file-notice .primary' : what === 'close-notice' ? '.file-notice button:last-child' : `.file-conflict [data-choice="${what}"]`)}).click()`),
    async save() { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 's', code: 'KeyS', modifiers: process.platform === 'darwin' ? 4 : 2, windowsVirtualKeyCode: 83 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 's', code: 'KeyS', modifiers: process.platform === 'darwin' ? 4 : 2, windowsVirtualKeyCode: 83 }); await pause(60); await until(() => js(`persist.idle()`), 'the save ends'); },
    look: () => js('watch.checkFile()'),
    settled: () => until(() => js(`store.getState().saveState === 'saved'`), 'autosave'),
    toasts: () => js('toasts.splice(0)'), ordinary: () => js(`persist.loadRecovery().then((l) => l.map((r) => ({ id: r.deck.id, title: r.deck.title, notes: r.deck.slides.map((s) => s.notes) })))`),
    kept: () => js(`kept.listKept().then(async ({ items, bytes }) => ({ bytes, items: await Promise.all(items.map(async (k) => ({ ...k, conflict: true, notes: (await kept.readKept(k.sha)).deck.slides.map((s) => s.notes) }))) }))`),
    recovery: async () => [...(await self.kept()).items, ...await self.ordinary()], // both kinds, the kept sides of conflicts first
    async list() { await js(`document.querySelector('.logo').closest('button').click()`); await until(() => js(`[...document.querySelectorAll('.menu-item')].find((m) => m.textContent.includes('충돌 때 보관한 내용 열기'))?.click() ?? !!document.querySelector('.kept-work li')`), 'the list'); },
    row: (sha, act) => js(`document.querySelector('[data-kept="${sha}"] [data-act="${act}"]').click()`),
  };
  return self;
}

const made = path.join(top, 'made.mslides'), opsFile = path.join(top, 'ops.json');
fs.writeFileSync(path.join(top, 'p.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><rect width="600" height="300" fill="#dde6f3"/></svg>');
fs.writeFileSync(opsFile, JSON.stringify({ ops: [
  { op: 'addSlide', layout: 'title', areas: { title: 'Shared talk', meta: 'two authors' } }, { op: 'addSlide', layout: 'content', areas: { title: 'One', body: '- first\n- second' } },
  { op: 'addSlide', layout: 'figure', areas: { title: 'Picture', body: 'Look:', media: { image: 'p.svg', caption: 'Plot' } } }, { op: 'addSlide', layout: 'result', areas: { title: 'Table', media: { table: { rows: [['A', 'B'], ['1', '2']] } }, body: 'It shows.' } },
] }));
{ const r = await cli('new', opsFile, '--out', made); assert.ok(r.ok, JSON.stringify(r)); }
let count = 0;
const fresh = (name = `talk-${++count}`) => { const dir = path.join(top, name); fs.mkdirSync(dir); const file = path.join(dir, `${name}.mslides`); fs.copyFileSync(made, file); return file; };
const onDisk = (file) => JSON.parse(fs.readFileSync(file, 'utf8')).deck, sha = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex'), beside = (file) => fs.readdirSync(path.dirname(file)).sort();
/** An AI edits the file with `mslides`, the way the guide tells it to. */
let nth = 0;
async function ai(file, notes, slide = 1, read = null) {
  const s = onDisk(file).slides[slide], ops = path.join(top, `ai-${++nth}.json`), shown = read ?? await cli('show', file, s.id);
  fs.writeFileSync(ops, JSON.stringify({ base: { [s.id]: shown.slides[0].base }, ops: [{ op: 'setNotes', slide: s.id, notes }] }));
  return cli('apply', file, ops, '--in-place', '--no-backup');
}
const parts = [], part = (name, fn) => { if (!wanted.length || wanted.some((w) => name.includes(w))) parts.push({ name, fn }); };
const quiet = async (a, why) => { assert.equal(await a.notice(), null, why); assert.equal(await a.choice(), '', why); };

part('ordinary work', async () => {
  const file = fresh(), a = await (await app('ordinary')).start(file);
  try {
    await until(async () => (await a.title()) === 'Shared talk', 'opened'); await a.toasts();
    for (let i = 0; i < 4; i++) { await a.js(`store.getState().goToSlide(store.getState().deck.slides[${i}].id)`); await pause(150); }
    await a.look(); await quiet(a, 'showing every slide is no change');
    for (let i = 1; i <= 5; i++) { await a.note(1, `v${i}`); await a.save(); assert.equal(onDisk(file).slides[1].notes, `v${i}`); await a.look(); }
    await quiet(a, 'five saves'); assert.deepEqual(await a.toasts(), Array(5).fill(`저장됨 — ${path.basename(file)}`), 'the usual message and no other');
    await Promise.all([a.save(), a.save(), a.save()]); await quiet(a, 'saving several times at once');
    await a.note(1, 'autosaved only'); await a.settled(); await a.look(); await quiet(a, 'autosave'); assert.equal(onDisk(file).slides[1].notes, 'v5', 'autosave never writes the file');
    // an edit while the autosave is writing the one before: it is not "saved" before it really is
    const stored = await a.js(`new Promise((done) => {
      const title = () => new Promise((r) => { const q = indexedDB.open('keyval-store'); q.onsuccess = () => { const g = q.result.transaction('keyval').objectStore('keyval').get('deck:v1'); g.onsuccess = () => { q.result.close(); r(g.result.title); }; }; });
      const stop = store.subscribe((s, p) => { if (s.saveState === p.saveState) return; if (s.saveState === 'saving' && s.deck.title === 'first') queueMicrotask(() => store.getState().commit((d) => { d.title = 'second'; })); else if (s.saveState === 'saved') { stop(); title().then(done); } });
      store.getState().commit((d) => { d.title = 'first'; });
    })`); assert.equal(stored, 'second', 'the newer edit is stored when the app says so'); await a.js('store.getState().undo(); store.getState().undo()'); assert.equal(await a.title(), 'Shared talk');
    await a.js('store.getState().undo()'); assert.equal((await a.notes())[1], 'v5'); await a.js('store.getState().redo()'); assert.equal((await a.notes())[1], 'autosaved only'); await a.save();
    fs.utimesSync(file, new Date(), new Date()); await a.look(); await quiet(a, 'a file that was only touched');
    const text = fs.readFileSync(file, 'utf8'); fs.writeFileSync(file, JSON.stringify(JSON.parse(text), null, 2)); await a.look(); await quiet(a, 'the same content written in another way');
    await a.note(1, 'unsaved'); fs.writeFileSync(file, `${fs.readFileSync(file, 'utf8')}\n`); await a.look(); await quiet(a, 'also with unsaved work'); fs.writeFileSync(file, `${fs.readFileSync(file, 'utf8')}\n`); await a.save(); await quiet(a, 'and right before a save'); assert.equal(onDisk(file).slides[1].notes, 'unsaved');
    // an equation that is wider than its box widens the box when it is shown: the app did that, not the user
    const wide = fresh(), w = JSON.parse(fs.readFileSync(wide, 'utf8')), src = w.deck.slides[1].elements.find((e) => e.type === 'text'); w.deck.slides[1].elements.push({ ...structuredClone(src), id: 'wide', role: undefined, slot: undefined, x: 100, y: 500, w: 200, h: 60, doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'mathInline', attrs: { latex: 'a+b+c+d+e+f+g+h+i+j+k+l+m+n+o+p+q+r+s+t' } }] }] } }); fs.writeFileSync(wide, JSON.stringify(w));
    a.open(wide); await until(async () => (await a.js('store.getState().fileHandle.name')) === path.basename(wide), 'wide'); await a.js('store.getState().goToSlide(store.getState().deck.slides[1].id)'); await until(() => a.js(`store.getState().deck.slides[1].elements.find((e) => e.id === 'wide').w > 210`), 'widened'); await ai(wide, 'AI', 0); await a.look(); await a.press('load-notice'); await until(async () => (await a.notes())[0] === 'AI', 'loaded without a question'); await quiet(a, 'widening is not own work');
    a.open(file); await until(async () => (await a.js('store.getState().fileHandle.name')) === path.basename(file), 'back');
    await a.note(1, 'after'); await a.save(); await quiet(a, 'and saving goes on'); assert.equal(onDisk(file).slides[1].notes, 'after');
    assert.deepEqual(beside(file), [path.basename(file)], 'nothing is left beside the file'); assert.ok(!(await a.recovery()).some((r) => r.conflict));
    fs.chmodSync(file, 0o640); await a.note(1, 'mode'); await a.save(); assert.equal(fs.statSync(file).mode & 0o777, 0o640, 'the permissions stay');
    const link = path.join(path.dirname(file), 'link.mslides'); fs.symlinkSync(file, link); a.open(link); await until(async () => (await a.js('store.getState().fileHandle.name')) === 'link.mslides', 'link'); await a.note(1, 'through the link'); await a.save();
    assert.ok(fs.lstatSync(link).isSymbolicLink()); assert.equal(onDisk(file).slides[1].notes, 'through the link');
    assert.deepEqual(a.errors, []);
  } finally { await tidy('the app', () => a.quit()); }
});

part('an AI edits the open file', async () => {
  const file = fresh(), a = await (await app('outside')).start(file);
  try {
    await until(async () => (await a.title()) === 'Shared talk', 'opened'); await a.js('store.getState().goToSlide(store.getState().deck.slides[2].id)'); await a.note(3, 'mine, saved'); await a.save(); await a.toasts();
    const r = await ai(file, 'from the AI'); assert.ok(r.ok, JSON.stringify(r));
    await until(async () => (await a.notice())?.includes('다른 프로그램이 이 파일을 수정했습니다'), 'noticed by itself, without a click', 6000);
    assert.equal((await a.notes())[1], '', 'nothing is loaded without being asked'); assert.equal(await a.choice(), '');
    await a.press('load-notice'); await until(async () => (await a.notes())[1] === 'from the AI', 'loaded'); await quiet(a, 'loaded at once: there was no own work');
    assert.equal((await a.notes())[3], 'mine, saved'); assert.equal(await a.js('store.getState().deck.slides.findIndex((s) => s.id === store.getState().currentSlideId)'), 2, 'the slide stays');
    assert.deepEqual(await a.recovery(), [], 'nothing was lost, so nothing is kept');
    await a.js('store.getState().undo()'); assert.equal((await a.notes())[1], '', 'loading can be undone'); await a.js('store.getState().undo()'); assert.equal((await a.notes())[3], '', 'and so can what was before it'); await a.js('store.getState().redo(); store.getState().redo()'); assert.equal((await a.notes())[1], 'from the AI');
    await a.note(0, 'next'); await a.save(); assert.deepEqual(onDisk(file).slides.map((s) => s.notes), ['next', 'from the AI', '', 'mine, saved']);
    // later: the notice goes away, comes back with the next change, and saving asks
    await ai(file, 'second'); await a.look(); await a.press('close-notice'); await quiet(a, 'closed'); await a.look(); await quiet(a, 'not again for the same version');
    await ai(file, 'third'); await a.look(); assert.ok(await a.notice(), 'a new version is a new notice');
    const before = sha(file); await a.save(); assert.equal(await a.choice(), 'save-as load overwrite cancel'); assert.equal(sha(file), before, 'nothing was written');
    await a.press('load'); await until(async () => (await a.notes())[1] === 'third', 'loaded from the window'); assert.deepEqual(a.errors, []);
  } finally { await tidy('the app', () => a.quit()); }
});

part('both sides change', async () => {
  const file = fresh(), a = await (await app('both')).start(file);
  try {
    await until(async () => (await a.title()) === 'Shared talk', 'opened');
    // load the file: my side is kept
    await a.note(2, 'my work 1'); await ai(file, 'AI 1'); await a.look(); await a.press('load-notice'); await until(async () => (await a.choice()) === 'save-as load overwrite cancel', 'asked, because there is own work');
    await a.save(); assert.equal(onDisk(file).slides[2].notes, '', 'Cmd+S does nothing while the window asks');
    await a.press('cancel'); assert.ok(await a.notice(), 'the notice stays'); assert.equal((await a.notes())[2], 'my work 1'); await a.save(); await a.press('load');
    await until(async () => (await a.notes())[1] === 'AI 1', 'the file is loaded'); assert.equal((await a.notes())[2], '');
    let kept = await a.recovery(); assert.equal(kept.length, 1); assert.ok(kept[0].conflict); assert.equal(kept[0].notes[2], 'my work 1');
    // overwrite: the side of the file is kept beside it
    await a.note(2, 'my work 2'); await ai(file, 'AI 2'); await a.save(); await a.press('overwrite'); await until(async () => (await a.choice()) === '' && onDisk(file).slides[2].notes === 'my work 2', 'overwritten');
    const backup = file.replace('.mslides', '.backup-1.mslides'); assert.equal(onDisk(backup).slides[1].notes, 'AI 2'); assert.equal(onDisk(backup).slides[2].notes, ''); await a.look(); await quiet(a, 'settled');
    await a.note(0, 'on'); await a.save(); assert.equal(onDisk(file).slides[0].notes, 'on'); assert.deepEqual(beside(file), [path.basename(backup), path.basename(file)].sort());
    // save elsewhere: both files exist
    await a.note(2, 'my work 3'); await ai(file, 'AI 3'); await a.save();
    await a.js(`window.showSaveFilePicker = async ({ suggestedName }) => (await navigator.storage.getDirectory()).getFileHandle('mine.mslides', { create: true })`); await a.press('save-as');
    await until(async () => (await a.js('store.getState().fileHandle.name')) === 'mine.mslides', 'saved elsewhere'); await quiet(a, 'another file now');
    const mine = JSON.parse(await a.js(`store.getState().fileHandle.getFile().then((f) => f.text())`)).deck; assert.equal(mine.slides[2].notes, 'my work 3'); assert.equal(onDisk(file).slides[1].notes, 'AI 3'); assert.notEqual(mine.id, onDisk(file).id);
    // what was kept survives other presentations and a restart, and opens from the menu
    for (let i = 0; i < 5; i++) { const other = fresh(); a.open(other); await until(async () => (await a.js('store.getState().fileHandle.name')) === path.basename(other), 'another one'); await a.setTitle(`Other ${i}`); }
    await a.settled(); await a.quit(); await a.start(); kept = await a.recovery(); assert.equal(kept.filter((r) => r.conflict).length, 1); assert.ok(kept.filter((r) => !r.conflict).length <= 3);
    await a.list(); await a.row(kept.find((r) => r.conflict).sha, 'open'); await until(async () => (await a.notes())[2] === 'my work 1', 'my first work is back'); assert.equal(await a.js('store.getState().fileHandle'), null, 'without a file, so it cannot hit the other side'); assert.notEqual(await a.js('store.getState().deck.id'), onDisk(file).id, 'a presentation of its own');
    assert.deepEqual(a.errors, []);
  } finally { await tidy('the app', () => a.quit()); }
});

part('the moment of saving', async () => {
  const file = fresh(), a = await (await app('moment')).start(file);
  try {
    await until(async () => (await a.title()) === 'Shared talk', 'opened');
    // changed right before the save, before anybody could notice
    await a.note(0, 'mine'); const other = JSON.parse(fs.readFileSync(file, 'utf8')); other.deck.slides[1].notes = 'theirs'; const theirs = JSON.stringify(other); fs.writeFileSync(file, theirs); await a.save();
    assert.equal(await a.choice(), 'save-as load overwrite cancel'); assert.equal(fs.readFileSync(file, 'utf8'), theirs); assert.deepEqual(beside(file), [path.basename(file)], 'no half files');
    // changed once more while the window asks: the answer was about another version
    other.deck.slides[1].notes = 'theirs again'; const later = JSON.stringify(other); fs.writeFileSync(file, later); await a.press('overwrite'); await pause(400);
    assert.equal(fs.readFileSync(file, 'utf8'), later, 'not overwritten'); assert.equal(await a.choice(), 'save-as load overwrite cancel', 'asked again'); assert.deepEqual(beside(file), [path.basename(file)]);
    await a.press('load'); await until(async () => (await a.notes())[1] === 'theirs again', 'loaded'); assert.equal((await a.recovery())[0].notes[0], 'mine');
    // same size, same date: the content decides
    const st = fs.statSync(file); other.deck.slides[1].notes = 'THEIRS AGAIN'; fs.writeFileSync(file, JSON.stringify(other)); fs.utimesSync(file, st.atime, st.mtime); await a.note(0, 'mine 2'); await a.save(); assert.equal(await a.choice(), 'save-as load overwrite cancel', 'a change that date and size do not show'); await a.press('cancel'); await a.press('load-notice'); await until(() => a.choice(), 'asked'); await a.press('load'); await until(async () => (await a.notes())[1] === 'THEIRS AGAIN', 'loaded');
    // edits made while a save is running are not taken for saved
    for (let i = 0; ; i++) {
      assert.ok(i < 20, 'the edit never fell into the save'); await a.note(3, `round ${i}`);
      await a.js(`(async () => { const p = persist.saveProject(); await new Promise((r) => { setTimeout(r, 0); }); store.getState().commit((d) => { d.slides[0].notes = 'typed during the save'; }); return p; })()`);
      if (onDisk(file).slides[0].notes !== 'typed during the save') break;
      await a.note(0, 'again');
    }
    await ai(file, 'AI after'); await a.look(); await a.press('load-notice'); await until(() => a.choice(), 'the newer edit counts as own work'); await a.press('load'); await until(async () => (await a.notes())[1] === 'AI after', 'loaded'); assert.equal((await a.recovery())[0].notes[0], 'typed during the save');
    // `mslides` holds the lock for a moment: the save waits. A lock of a program that is gone does not count.
    fs.writeFileSync(`${file}.lock`, String(process.pid)); setTimeout(() => fs.rmSync(`${file}.lock`), 500); await a.note(0, 'waited'); await a.save(); assert.equal(onDisk(file).slides[0].notes, 'waited');
    fs.writeFileSync(`${file}.lock`, '999999'); await a.note(0, 'stale lock'); await a.save(); assert.equal(onDisk(file).slides[0].notes, 'stale lock'); assert.deepEqual(beside(file), [path.basename(file)]);
    // broken by another program, then repaired
    const good = fs.readFileSync(file, 'utf8'); fs.writeFileSync(file, good.slice(0, 500)); await a.look(); await a.look(); await quiet(a, 'perhaps it is just being written'); await until(() => a.notice(), 'broken'); assert.match(await a.notice(), /읽을 수 없습니다/); await a.note(0, 'x'); await a.save(); assert.equal(await a.choice(), 'save-as overwrite cancel', 'nothing to load');
    await a.press('cancel'); fs.writeFileSync(file, good); await a.look(); await quiet(a, 'repaired'); await a.save(); assert.equal(onDisk(file).slides[0].notes, 'x'); assert.deepEqual(a.errors, []);
  } finally { await tidy('the app', () => a.quit()); }
});

part('both at the same time', async () => {
  const file = fresh(), a = await (await app('race')).start(file);
  try {
    await until(async () => (await a.title()) === 'Shared talk', 'opened');
    // The other side counts up from what it finds in the file. If the app ever replaced a version it has not seen, a number would be lost.
    let run = true, written = 0, refused = 0, asked = 0, saves = 0;
    const others = (async () => { while (run) {
      const { data, sha: base } = readDeck(file); data.deck.slides[1].notes = String(Number(data.deck.slides[1].notes || 0) + 1);
      try { saveDeck(file, data, { expected: base, keep: false }); written++; } catch (e) { assert.ok(['changed-while-working', 'locked'].includes(e.code), e.code); refused++; }
      await pause(Math.random() * 160);
    } })();
    others.catch(() => { run = false; }); // reported below, by `await others`; without this it would end the whole test and leave the apps running
    for (let i = 1; i <= 80; i++) {
      await a.note(0, `app ${i}`); await a.save();
      if (await a.choice()) { asked++; await a.press('load'); await until(async () => !(await a.choice()), 'loaded'); const [kept] = (await a.recovery()).filter((r) => r.conflict); assert.equal(kept.notes[0], `app ${i}`, 'my side is kept every time'); } else saves++;
    }
    run = false; await others; assert.equal(Number(onDisk(file).slides[1].notes), written, 'nothing of the other side was lost'); assert.ok(saves > 5 && asked > 5 && written > 10, `${saves} saved, ${asked} asked, ${written} by the other side`);
    const real = await ai(file, 'and mslides itself'); assert.ok(real.ok); await a.save(); assert.ok(await a.choice());
    assert.deepEqual(beside(file), [path.basename(file)]); assert.deepEqual(a.errors, []); return `${saves} saved, ${asked} asked, the other side: ${written} saved, ${refused} refused`;
  } finally { await tidy('the app', () => a.quit()); }
});

part('restart', async () => {
  const file = fresh(), a = await (await app('restart')).start(file);
  try {
    await until(async () => (await a.title()) === 'Shared talk', 'opened'); await a.note(0, 'saved'); await a.save(); await a.settled(); await a.quit();
    await a.start(); await a.look(); await quiet(a, 'nothing happened meanwhile'); await a.quit();
    await ai(file, 'while it was closed'); await a.start(); await until(() => a.notice(), 'noticed after the start', 6000); await a.press('load-notice'); await until(async () => (await a.notes())[1] === 'while it was closed', 'loaded without a question'); await a.settled();
    await a.note(0, 'not saved into the file'); await a.settled(); await a.quit('SIGKILL'); await ai(file, 'after the crash'); await a.start(); assert.equal((await a.notes())[0], 'not saved into the file', 'autosave survives a kill'); await until(() => a.notice(), 'noticed', 6000);
    await a.press('load-notice'); await until(() => a.choice(), 'own work of before the restart counts'); await a.press('load'); await until(async () => (await a.notes())[1] === 'after the crash', 'loaded'); assert.equal((await a.recovery())[0].notes[0], 'not saved into the file');
    // a profile of 1.5.0 does not know the version of its file: no question, but nothing is lost either
    await a.settled(); const forget = `new Promise((res) => { const o = indexedDB.open('keyval-store'); o.onsuccess = () => { const s = o.result.transaction('keyval', 'readwrite').objectStore('keyval'), g = s.get('file:v1'); g.onsuccess = () => { const { known, ...old } = g.result; s.put(old, 'file:v1').onsuccess = () => res(!!known); }; }; })`;
    assert.equal(await a.js(forget), true); await a.quit(); await a.start(); await a.look(); await quiet(a, 'after the update'); await a.save(); await quiet(a, 'same content'); const n = (await a.recovery()).length;
    assert.equal(await a.js(forget), true); await a.quit(); await ai(file, 'unknown to 1.5.0'); await a.start(); await a.note(0, 'first save after the update'); await a.save(); await quiet(a, 'saved'); assert.equal(onDisk(file).slides[0].notes, 'first save after the update'); const kept = await a.recovery(); assert.equal(kept.length, n + 1); assert.equal(kept[0].notes[1], 'unknown to 1.5.0'); assert.deepEqual(a.errors, []);
  } finally { await tidy('the app', () => a.quit()); }
});

part('deleted, moved and renamed', async () => {
  const file = fresh(), a = await (await app('gone')).start(file), away = file.replace('.mslides', ' renamed.mslides');
  try {
    await until(async () => (await a.title()) === 'Shared talk', 'opened'); await a.note(0, 'mine'); const { id } = onDisk(file);
    fs.renameSync(file, away); await a.look(); await a.look(); await quiet(a, 'some programs replace a file in two steps'); await until(() => a.notice(), 'missing'); assert.match(await a.notice(), /삭제되었거나 옮겨졌습니다/);
    await a.press('close-notice'); await pause(2500); await quiet(a, 'said once');
    fs.renameSync(away, file); await a.look(); await a.look(); await quiet(a, 'it is back'); await a.save(); assert.equal(onDisk(file).slides[0].notes, 'mine');
    fs.renameSync(file, away); await until(() => a.notice(), 'missing again'); fs.copyFileSync(away, file); { const d = JSON.parse(fs.readFileSync(file, 'utf8')); d.deck.slides[1].notes = 'came back different'; fs.writeFileSync(file, JSON.stringify(d)); } await a.look(); assert.match(await a.notice(), /수정했습니다/); await a.press('load-notice'); await until(async () => (await a.notes())[1] === 'came back different', 'loaded');
    fs.rmSync(file); await a.note(0, 'mine 2'); await a.js(`window.picks = 0; window.showSaveFilePicker = async () => { picks++; return (await navigator.storage.getDirectory()).getFileHandle('new-place.mslides', { create: true }); }`); await a.toasts(); await a.save();
    assert.equal(await a.js('picks'), 1, 'asked for a place'); assert.ok((await a.toasts()).some((t) => t.includes('저장할 위치를 골라 주세요'))); assert.ok(!fs.existsSync(file), 'a deleted file does not come back by itself'); assert.equal(await a.js(`store.getState().fileHandle.getFile().then((f) => f.text()).then((t) => JSON.parse(t).deck.slides[0].notes)`), 'mine 2'); assert.equal(await a.js('store.getState().deck.id'), id, 'still the same presentation'); assert.equal(onDisk(away).slides[0].notes, 'mine'); await quiet(a, 'done');
    // a folder that cannot be written
    const locked = fresh(); a.open(locked); await until(async () => (await a.js('store.getState().fileHandle.name')) === path.basename(locked), 'opened'); fs.chmodSync(path.dirname(locked), 0o555); try { const was = sha(locked); await a.note(0, 'no place'); await a.js('picks = 0'); await a.save(); assert.equal(await a.js('picks'), 1); assert.equal(sha(locked), was); } finally { fs.chmodSync(path.dirname(locked), 0o755); }
    assert.deepEqual(a.errors, []);
  } finally { await tidy('the app', () => a.quit()); }
});

part('several programs at the same time', async () => {
  // Three programs with the saving code of `mslides` count together on one slide, and the app saves as often as it can.
  const file = fresh(), a = await (await app('several')).start(file);
  try {
    await until(async () => (await a.title()) === 'Shared talk', 'opened');
    let run = true, asked = 0, saves = 0;
    const others = Promise.all([1, 2, 3].map(async () => JSON.parse(await command(process.execPath, path.join(root, 'tests/file-lock.mjs'), 'saver', file, '1', '8000', '400')))).finally(() => { run = false; });
    others.catch(() => {}); // reported below, by `await others`
    for (let i = 1; run; i++) {
      await a.note(0, `app ${i}`); await a.save();
      if (await a.choice()) { asked++; await a.press('load'); await until(async () => !(await a.choice()), 'loaded'); const [kept] = (await a.kept()).items; assert.equal(kept.notes[0], `app ${i}`, 'my side is kept every time'); } else saves++;
    }
    const results = await others, written = results.reduce((n, r) => n + r.saved, 0), reasons = [...new Set(results.flatMap((r) => Object.keys(r.refused)))];
    assert.equal(Number(onDisk(file).slides[1].notes), written, 'every save that was reported is in the file'); assert.deepEqual(reasons.filter((r) => !['changed-while-working', 'locked'].includes(r)), []);
    assert.ok(saves > 5 && asked > 5 && results.every((r) => r.saved > 5), `${saves} saved, ${asked} asked, ${written} by the others`); assert.equal((await a.kept()).items.length, asked, 'one copy for each conflict, none missing, none twice');
    // three real `mslides` with the same version at the same time: one saves, the others are refused, and the app asks
    const read = await cli('show', file, onDisk(file).slides[2].id), real = await Promise.all(['one', 'two', 'three'].map((t) => ai(file, t, 2, read))), won = real.findIndex((r) => r.ok); assert.equal(real.filter((r) => r.ok).length, 1, JSON.stringify(real)); assert.equal(onDisk(file).slides[2].notes, ['one', 'two', 'three'][won]);
    assert.ok(real.filter((r) => !r.ok).every((r) => ['changed-while-working', 'changed-since-read', 'locked'].includes(r.errors[0].code)), JSON.stringify(real)); await a.note(0, 'last'); await a.save(); assert.ok(await a.choice());
    assert.deepEqual(beside(file), [path.basename(file)]); assert.deepEqual(a.errors, []); return `the app: ${saves} saved, ${asked} asked; the others: ${written} saved, refused: ${reasons.join(', ') || 'none'}`;
  } finally { await tidy('the app', () => a.quit()); }
});

part('two windows with one file', async () => {
  const file = fresh(), [a, b] = await Promise.all([app('first').then((x) => x.start(file)), app('second').then((x) => x.start(file))]);
  try {
    await Promise.all([a, b].map((x) => until(async () => (await x.title()) === 'Shared talk', 'opened')));
    await a.note(0, 'first'); await a.save(); await b.look(); assert.ok(await b.notice()); await b.press('load-notice'); await until(async () => (await b.notes())[0] === 'first', 'the second follows');
    await a.note(1, 'A'); await b.note(2, 'B'); await Promise.all([a.save(), b.save()]);
    const asked = [await a.choice(), await b.choice()]; assert.equal(asked.filter(Boolean).length, 1, 'one was saved, the other was asked'); const [won, late] = asked[0] ? [b, a] : [a, b];
    assert.ok(onDisk(file).slides[won === a ? 1 : 2].notes); await late.press('overwrite'); await until(async () => !(await late.choice()), 'overwritten'); assert.equal(onDisk(file).slides[late === a ? 1 : 2].notes, late === a ? 'A' : 'B'); assert.equal(onDisk(file.replace('.mslides', '.backup-1.mslides')).slides[won === a ? 1 : 2].notes, won === a ? 'A' : 'B');
    await won.look(); assert.ok(await won.notice()); await won.press('load-notice'); await until(async () => (await won.notes()).join() === (await late.notes()).join(), 'both the same');
    // the same file opened once more in the same window
    await a.note(0, 'unsaved here'); await a.toasts(); a.open(file); await until(async () => (await a.toasts()).some((t) => t.includes('이미 열려 있는 파일입니다')), 'said so'); assert.equal((await a.notes())[0], 'unsaved here', 'v1.5.0 replaced it'); assert.deepEqual(await a.recovery(), []);
    await a.js(`document.querySelector('.toast button').click()`); await until(async () => (await a.notes())[0] === 'first', 'back to the file on request'); assert.equal((await a.recovery())[0].notes[0], 'unsaved here');
    await a.note(0, 'unsaved 2'); await ai(file, 'AI'); a.open(file); await until(() => a.choice(), 'both changed'); await a.press('load'); await until(async () => (await a.notes())[1] === 'AI', 'loaded'); assert.deepEqual([...a.errors, ...b.errors], []);
  } finally { await tidy('the first app', () => a.quit()); await tidy('the second app', () => b.quit()); }
});

part('files of the file dialog', async () => {
  const a = await (await app('dialog')).start(), text = fs.readFileSync(made, 'utf8');
  const put = (t) => a.js(`(async () => { const w = await (await handle()).createWritable(); await w.write(${JSON.stringify(t)}); await w.close(); })()`), got = async () => JSON.parse(await a.js(`handle().then((h) => h.getFile()).then((f) => f.text())`)).deck;
  const prepare = () => a.js(`window.handle = async () => (await navigator.storage.getDirectory()).getFileHandle('picked.mslides', { create: true }); window.showOpenFilePicker = async () => [await handle()]; window.picks = 0; window.showSaveFilePicker = async () => { picks++; return (await navigator.storage.getDirectory()).getFileHandle('elsewhere.mslides', { create: true }); }; 0`);
  const theirs = (n) => { const d = JSON.parse(text); d.deck.slides[1].notes = n; return JSON.stringify(d); };
  try {
    await prepare(); await put(text); await a.js('persist.openProject()'); assert.equal(await a.title(), 'Shared talk'); await a.note(0, 'mine'); await a.save(); assert.equal((await got()).slides[0].notes, 'mine'); await a.look(); await quiet(a, 'ordinary'); assert.equal(await a.js('picks'), 0);
    await put(theirs('T1')); await a.look(); await a.press('load-notice'); await until(async () => (await a.notes())[1] === 'T1', 'loaded');
    await a.note(0, 'mine 2'); await put(theirs('T2')); await a.save(); assert.equal(await a.choice(), 'save-as load overwrite cancel'); assert.equal((await got()).slides[1].notes, 'T2'); await a.press('overwrite'); await until(async () => !(await a.choice()), 'overwritten'); assert.equal((await got()).slides[0].notes, 'mine 2');
    const kept = await a.recovery(); assert.equal(kept.length, 1); assert.equal(kept[0].notes[1], 'T2', 'without a folder the old version is kept in the app');
    await put(text.slice(0, 300)); await a.note(0, 'mine 3'); await a.save(); assert.equal(await a.choice(), 'save-as cancel', 'a version that cannot be kept is not overwritten'); await a.press('cancel'); await put(theirs('T3')); await a.look(); await a.settled(); await a.quit();
    await a.start(); await prepare(); await a.look(); assert.ok(await a.notice(), 'noticed after a restart'); await a.press('load-notice'); await until(() => a.choice(), 'asked'); await a.press('load'); await until(async () => (await a.notes())[1] === 'T3', 'loaded');
    await a.js(`navigator.storage.getDirectory().then((d) => d.removeEntry('picked.mslides'))`); await until(async () => /삭제되었거나/.test(await a.notice()), 'missing'); await a.save(); assert.equal(await a.js('picks'), 1); assert.deepEqual(a.errors, []);
    // a picture whose id another program used for another picture: both sides keep their own
    await a.quit(); await a.start(); await prepare(); await put(text); await a.js('persist.openProject()'); await a.note(0, 'with my picture'); const d = JSON.parse(text), [pic] = Object.keys(d.assets), mine = d.assets[pic].dataUrl; d.assets[pic].dataUrl = `${mine.slice(0, -8)}AAAAAAA=`; await put(JSON.stringify(d)); await a.look(); await a.press('load-notice'); await until(() => a.choice(), 'asked'); await a.press('load'); await until(async () => !(await a.choice()), 'loaded');
    const url = (n) => a.js(`(() => { const s = store.getState(), e = s.deck.slides[2].elements.find((x) => x.type === 'image'); return s.assets[e.assetId].dataUrl; })()`); assert.equal(await url(), d.assets[pic].dataUrl); await a.js('kept.listKept().then(({ items }) => persist.openKept(items[0].sha))'); assert.equal((await a.notes())[0], 'with my picture'); assert.equal(await url(), mine);
  } finally { await tidy('the app', () => a.quit()); }
});

/** A small disk of its own that can be filled to the last byte (macOS). */
async function smallDisk(name, mb) {
  const image = path.join(top, `${name}.dmg`), at = path.join(top, `disk-${name}`), filler = path.join(at, 'filler');
  await command('hdiutil', 'create', '-quiet', '-size', `${mb}m`, '-fs', 'HFS+', '-volname', name, image); const device = (await command('hdiutil', 'attach', '-nobrowse', '-mountpoint', at, image)).match(/\/dev\/disk\d+/)[0];
  return {
    at, free: () => fs.rmSync(filler),
    async detach() {
      // No process of ours may use the disk any more. The helpers of an app end a moment after the app; whoever stays is named and fails the test.
      const users = () => command('lsof', '-F', 'pcn', '+f', '--', at).catch(() => ''); await until(async () => !await users(), 'nobody uses the disk').catch(async (e) => { throw new Error(`${e.message}: ${await users()}`); });
      await command('umount', at);
      // The volume is gone. The empty device is often still open in a service of macOS (storagekitd, seen on CI with nothing but hdiutil running),
      // and only then hdiutil may be asked again. Any other answer is a failure.
      const since = Date.now(); let asked = 0, other;
      await until(async () => { asked++; try { await command('hdiutil', 'detach', device); } catch (e) { if (e.code === 16) throw e; other = e; /* 16 = busy; the text depends on the language of the system */ } return true; }, `${device} is given back`);
      if (other) throw other;
      if (asked > 1) console.log(`note: macOS kept the empty disk ${name} for ${Date.now() - since} ms`);
    },
    async fill() { const f = await fs.promises.open(filler, 'a'); for (const size of [1 << 20, 65536, 4096, 512]) { try { for (;;) await f.write(Buffer.alloc(size, 1)); } catch (e) { assert.equal(e.code, 'ENOSPC'); } } await f.close(); },
  };
}
const rawKept = (a) => a.js(`new Promise((res) => { const o = indexedDB.open('mathslides-kept'); o.onsuccess = () => { const g = o.result.transaction('kept').objectStore('kept').getAllKeys(); g.onsuccess = () => { o.result.close(); res(g.result.map((k) => k.split(':')[0]).sort().join(' ')); }; }; })`);
/** One conflict in which my side is given up for the file. */
async function clash(a, file, mine, theirs) { await a.note(2, mine); assert.ok((await ai(file, theirs)).ok); await a.save(); assert.ok(await a.choice()); await a.press('load'); await until(async () => !(await a.choice()) && (await a.notes())[1] === theirs, 'loaded'); }

part('kept without a limit', async () => {
  const file = fresh(), a = await (await app('kept')).start(file), names = (l) => l.map((k) => k.notes[2]);
  try {
    await until(async () => (await a.title()) === 'Shared talk', 'opened');
    for (let i = 1; i <= 7; i++) await clash(a, file, `work ${i}`, `AI ${i}`);
    const seven = ['work 7', 'work 6', 'work 5', 'work 4', 'work 3', 'work 2', 'work 1']; let k = await a.kept(); assert.deepEqual(names(k.items), seven, 'seven conflicts in a row, seven copies');
    assert.equal(await rawKept(a), `image ${Array(7).fill('work').join(' ')}`, 'the picture they share is stored once'); assert.deepEqual(await a.ordinary(), [], 'the slot of 직전 작업 복구 is not used');
    await a.settled(); await a.quit('SIGKILL'); await a.start(); assert.deepEqual(names((await a.kept()).items), seven, 'after a kill'); await a.quit(); await a.start(); assert.deepEqual(names((await a.kept()).items), seven, 'after a restart');
    // opened, not saved, and then other presentations until the slot of three is over
    const first = (await a.kept()).items.at(-1); await a.list(); await a.row(first.sha, 'open'); await until(async () => (await a.notes())[2] === 'work 1', 'opened'); await a.note(0, 'and edited');
    for (let i = 0; i < 5; i++) { const f = fresh(), d = JSON.parse(fs.readFileSync(f, 'utf8')); d.deck.id = `other-${i}`; fs.writeFileSync(f, JSON.stringify(d)); a.open(f); await until(async () => (await a.js('store.getState().deck.id')) === `other-${i}`, 'another one'); await a.setTitle(`Other ${i}`); }
    assert.equal((await a.ordinary()).length, 3, 'the policy of 1.5.0'); assert.ok(!(await a.ordinary()).some((r) => r.notes[2] === 'work 1'), 'pushed out there'); k = await a.kept(); assert.deepEqual(names(k.items), seven, 'but the copy is still kept'); await a.settled(); await a.quit(); await a.start();
    // twice from the same copy: two presentations
    await a.js(`persist.openKept('${first.sha}')`); const one = await a.js('store.getState().deck.id'); await a.note(0, 'edit in the first'); await a.js(`persist.openKept('${first.sha}')`); assert.notEqual(await a.js('store.getState().deck.id'), one); assert.equal((await a.notes())[0], ''); assert.equal((await a.ordinary())[0].notes[0], 'edit in the first');
    // a save that is cancelled or fails, then one that works
    await a.js(`window.showSaveFilePicker = async () => { throw new DOMException('', 'AbortError'); }`); await a.save(); assert.equal((await a.kept()).items.at(-1).saved, undefined);
    await a.js(`window.showSaveFilePicker = async () => ({ name: 'full.mslides', createWritable: async () => ({ write: async () => { throw new DOMException('', 'QuotaExceededError'); }, close: async () => {} }) }); URL.createObjectURL = () => 'data:,'; 0`); await a.save(); assert.equal((await a.kept()).items.at(-1).saved, undefined, 'not taken for saved');
    await a.js(`window.showSaveFilePicker = async () => (await navigator.storage.getDirectory()).getFileHandle('rescued.mslides', { create: true })`); await a.save(); k = await a.kept(); assert.deepEqual(k.items.at(-1).saved, { name: 'rescued.mslides', same: true }); assert.equal(k.items.length, 7, 'still only the user deletes');
    const other = k.items[0]; await a.js(`persist.openKept('${other.sha}')`); await a.note(0, 'more'); await a.js('persist.saveProject(true)'); assert.equal((await a.kept()).items[0].saved.same, false, 'saved after an edit: the list says that it is not the same');
    assert.deepEqual(a.errors, []);
  } finally { await tidy('the app', () => a.quit()); }
});

part('the list of kept work', async () => {
  const file = fresh(), a = await (await app('list')).start(file), text = () => a.js(`document.querySelector('.kept-work').innerText`);
  try {
    await until(async () => (await a.title()) === 'Shared talk', 'opened'); await a.js(`document.querySelector('.logo').closest('button').click()`); await pause(200); assert.ok(!await a.js(`[...document.querySelectorAll('.menu-item')].some((m) => m.textContent.includes('충돌 때'))`), 'nothing kept, no item'); await a.js(`document.querySelector('.logo').closest('button').click()`);
    // the same work again: one copy, with the later date
    await clash(a, file, 'same', 'AI 1'); const before = (await a.kept()).items[0]; await a.js('store.getState().undo()'); await pause(20); await ai(file, 'AI 2'); await a.save(); await a.press('load'); await until(async () => (await a.notes())[1] === 'AI 2', 'loaded'); let k = await a.kept(); assert.equal(k.items.length, 1); assert.equal(k.items[0].sha, before.sha); assert.ok(k.items[0].savedAt > before.savedAt);
    // another picture in one copy, a shared one in the others
    await clash(a, file, 'second', 'AI 3'); await a.js(`(() => { const s = store.getState(), e = s.deck.slides[2].elements.find((x) => x.type === 'image'), old = s.assets[e.assetId]; store.setState({ assets: { ...s.assets, own: { ...old, id: 'own', dataUrl: old.dataUrl + 'AAAA' } } }); store.getState().commit((d) => { d.slides[2].elements.find((x) => x.id === e.id).assetId = 'own'; }); })()`); await clash(a, file, 'third', 'AI 4');
    assert.equal(await rawKept(a), 'image image work work work'); k = await a.kept(); const [third, second, same] = k.items;
    const sizes = await a.js(`Promise.all(${JSON.stringify(k.items.map((i) => i.sha))}.map((x) => kept.readKept(x))).then((l) => ({ decks: l.reduce((n, r) => n + new Blob([JSON.stringify(r.deck)]).size, 0), images: [...new Set(l.flatMap((r) => Object.values(r.assets).map((x) => x.dataUrl)))].reduce((n, u) => n + u.length, 0) }))`); assert.equal(k.bytes, sizes.decks + sizes.images, 'the size counts a shared picture once');
    await a.list(); await until(async () => (await text()).includes('전체 용량'), 'size'); let t = await text(); assert.match(t, /3개 · 전체 용량 약 \d+(\.\d)?[KM]B/); assert.match(t, /Shared talk/); assert.match(t, new RegExp(`${new Date().getFullYear()}\\. `)); assert.match(t, /내 작업 · 4장/);
    if (process.env.SHOTS) { await pause(200); fs.writeFileSync(path.join(process.env.SHOTS, 'list.png'), Buffer.from((await a.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); }
    const disk = sha(file); await a.save(); assert.equal(sha(file), disk, 'Cmd+S does nothing behind the list');
    // deleting asks first, and says what it means
    await a.row(third.sha, 'delete'); await until(async () => (await text()).includes('삭제하면 이 작업은 다시 복구할 수 없습니다'), 'asked'); assert.equal((await a.kept()).items.length, 3); assert.equal(await a.js('document.activeElement.dataset.act'), 'keep', 'Enter does not delete');
    if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, 'delete.png'), Buffer.from((await a.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await a.row(third.sha, 'keep'); await until(async () => !(await text()).includes('다시 복구할 수 없습니다'), 'not deleted'); assert.equal((await a.kept()).items.length, 3); await a.row(third.sha, 'delete'); await until(() => a.js(`!!document.querySelector('[data-act="delete-really"]')`), 'asked'); await a.row(third.sha, 'delete-really'); await until(async () => /2개/.test(await text()), 'deleted');
    assert.equal(await rawKept(a), 'image work work', 'its own picture went with it, the shared one stays'); const shown = async (x) => a.js(`kept.readKept('${x}').then((r) => Object.values(r.assets).length === 1 && Object.values(r.assets)[0].dataUrl.length)`); assert.ok(await shown(second.sha)); assert.ok(await shown(same.sha));
    // opened from a copy; then all copies are deleted: the pictures of the open one, of its recovery and of the file stay
    await a.row(second.sha, 'open'); await until(async () => (await a.notes())[2] === 'second', 'opened'); assert.equal(await a.js(`!!document.querySelector('.kept-work')`), false);
    await a.list(); for (const x of [second, same]) { await a.row(x.sha, 'delete'); await until(() => a.js(`!!document.querySelector('[data-act="delete-really"]')`), 'asked'); await a.row(x.sha, 'delete-really'); await until(() => a.js(`!document.querySelector('[data-kept="${x.sha}"]')`), 'deleted'); }
    assert.match(await text(), /보관한 내용이 없습니다/); assert.equal(await rawKept(a), ''); await a.js(`document.querySelector('.kept-work [data-act="close"]').click()`); await a.settled(); await a.quit(); await a.start();
    const pic = () => a.js(`(() => { const s = store.getState(), e = s.deck.slides[2].elements.find((x) => x.type === 'image'); return !!s.assets[e.assetId]?.dataUrl; })()`); assert.equal((await a.notes())[2], 'second'); assert.ok(await pic(), 'the open presentation has its picture after a restart'); await a.js('persist.restoreRecovered()'); assert.ok(await pic(), 'the one in 직전 작업 복구 too'); a.open(file); await until(async () => (await a.js('store.getState().fileHandle?.name')) === path.basename(file), 'file'); assert.ok(await pic(), 'and the file');
    assert.deepEqual(a.errors, []);
  } finally { await tidy('the app', () => a.quit()); }
});

part('no space for the copy', async () => {
  if (process.platform !== 'darwin') return 'skipped: needs a disk image of macOS';
  const file = fresh(), home = await smallDisk('home', 120), a = await app('full', path.join(home.at, 'profile')), text = fs.readFileSync(made, 'utf8');
  try {
    await a.start(file); // the storage of the app is full: neither side is replaced, and the choice stays open
    await until(async () => (await a.title()) === 'Shared talk', 'opened'); await clash(a, file, 'kept before', 'AI 1'); await a.note(2, 'mine'); await a.settled(); await ai(file, 'AI 2'); await a.save(); await a.toasts(); const disk = sha(file);
    await home.fill(); await a.press('load'); await until(async () => (await a.toasts()).some((t) => t.includes('내 작업을 보관하지 못해 불러오기를 멈췄습니다')), 'told'); assert.ok(await a.choice(), 'the choice is still there'); if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, 'full.png'), Buffer.from((await a.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    assert.equal((await a.notes())[2], 'mine'); assert.equal((await a.notes())[1], 'AI 1'); assert.equal(sha(file), disk);
    await a.js(`document.querySelector('.kept-work') ?? watch.useFileState.setState({ list: true })`); await until(async () => (await a.toasts()).some((t) => t.includes('보관한 내용을 지금 읽을 수 없습니다')) || a.js(`!!document.querySelector('.kept-work li')`), 'the list says so, or can be read'); await a.js('watch.useFileState.setState({ list: false })');
    home.free(); await until(() => a.kept(), 'readable again without a restart'); assert.equal((await a.kept()).items.length, 1, 'what was kept before is still there'); assert.equal(await rawKept(a), 'image work', 'no half copy');
    await a.press('load'); await until(async () => (await a.notes())[1] === 'AI 2', 'works again with space'); assert.deepEqual((await a.kept()).items.map((k) => k.notes[2]), ['mine', 'kept before']);
    // the same for overwriting a file of the file dialog, whose old version goes to the same place
    await a.js(`window.handle = async () => (await navigator.storage.getDirectory()).getFileHandle('picked.mslides', { create: true }); window.showOpenFilePicker = async () => [await handle()]; 0`); const put = (t) => a.js(`(async () => { const w = await (await handle()).createWritable(); await w.write(${JSON.stringify(t)}); await w.close(); })()`), d = JSON.parse(text); await put(text); await a.js('persist.openProject()'); d.deck.slides[1].notes = 'T'; await put(JSON.stringify(d)); await a.note(0, 'over'); await a.settled(); await a.save(); await a.toasts();
    await home.fill(); await a.press('overwrite'); await until(async () => (await a.toasts()).some((t) => t.includes('파일의 이전 내용을 보관하지 못해 덮어쓰기를 멈췄습니다')), 'told'); assert.ok(await a.choice()); assert.equal(await a.js('handle().then((h) => h.getFile()).then((f) => f.text())'), JSON.stringify(d), 'the file is as it was'); home.free(); await a.press('overwrite'); await until(async () => !(await a.choice()), 'works again'); assert.equal((await a.kept()).items[0].notes[1], 'T'); assert.equal((await a.kept()).items[0].side, 'file');
    // the disk of the file is full
    const disk2 = await smallDisk('files', 8), { at } = disk2;
    try {
      const f = path.join(at, 'talk.mslides'); fs.copyFileSync(made, f); a.open(f); await until(async () => (await a.js('store.getState().fileHandle?.nativePath ?? ""')).includes('disk-files'), 'opened'); const t = JSON.parse(text); t.deck.slides[1].notes = 'theirs'; fs.writeFileSync(f, JSON.stringify(t)); await a.note(0, 'mine'); await a.save(); assert.ok(await a.choice());
      await disk2.fill(); await a.toasts(); await a.press('overwrite'); await until(async () => (await a.toasts()).some((x) => x.includes('덮어쓰기를 멈췄습니다')), 'told'); assert.ok(await a.choice()); assert.equal(fs.readFileSync(f, 'utf8'), JSON.stringify(t), 'the file is as it was'); assert.deepEqual(fs.readdirSync(at).filter((n) => !n.startsWith('.')).sort(), ['filler', 'talk.mslides'], 'no half files');
      disk2.free(); await a.press('overwrite'); await until(async () => !(await a.choice()), 'works again'); assert.equal(onDisk(f).slides[0].notes, 'mine'); assert.equal(onDisk(path.join(at, 'talk.backup-1.mslides')).slides[1].notes, 'theirs');
    } finally { await tidy('the disk of the file', () => disk2.detach()); }
    const all = (await a.kept()).items.length; await a.quit(); await a.start(); assert.equal((await a.kept()).items.length, all, 'nothing is damaged after a restart');
  } finally { await tidy('the app', () => a.quit()); await tidy('the disk of the app', () => home.detach()); }
});

part('a file on the disk from the dialog', async () => {
  const file = fresh(), a = await (await app('disk')).start();
  try {
    // The dialog of the system cannot be operated here; a file that is dropped gives the same kind of handle.
    await a.js(`window.dropped = null; window.addEventListener('drop', (e) => { e.preventDefault(); e.stopImmediatePropagation(); window.dropped = e.dataTransfer.items[0].getAsFileSystemHandle(); }, { capture: true, once: true }); 0`);
    const data = { items: [], files: [file], dragOperationsMask: 1 }; for (const type of ['dragEnter', 'dragOver', 'drop']) await a.send('Input.dispatchDragEvent', { type, x: 500, y: 400, data });
    await until(() => a.js('!!window.dropped'), 'dropped'); await a.js(`dropped.then((h) => { window.showOpenFilePicker = async () => [h]; return persist.openProject(); })`); assert.equal(await a.title(), 'Shared talk');
    await a.note(0, 'mine'); await a.save(); assert.equal(onDisk(file).slides[0].notes, 'mine'); await a.look(); await quiet(a, 'ordinary');
    await ai(file, 'AI'); await a.look(); await a.press('load-notice'); await until(async () => (await a.notes())[1] === 'AI', 'loaded');
    await a.note(0, 'mine 2'); await ai(file, 'AI 2'); await a.save(); assert.equal(await a.choice(), 'save-as load overwrite cancel'); assert.equal(onDisk(file).slides[1].notes, 'AI 2'); await a.press('cancel'); await a.settled(); await a.quit();
    await a.start(); const allowed = await a.js(`store.getState().fileHandle.queryPermission({ mode: 'read' })`); for (const type of ['mousePressed', 'mouseReleased']) await a.send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x: 700, y: 870 }); await until(() => a.notice(), 'noticed with the first click'); await a.note(1, 'mine 3'); await a.save(); assert.equal(await a.choice(), 'save-as load overwrite cancel', 'at the latest the save asks'); assert.equal(onDisk(file).slides[1].notes, 'AI 2');
    await a.press('load'); await until(async () => (await a.notes())[1] === 'AI 2', 'loaded'); fs.renameSync(file, `${file}.away`); await until(async () => /삭제되었거나/.test(await a.notice()), 'missing'); assert.deepEqual(a.errors, []);
    return `after a restart reading is "${allowed}" until the first click`;
  } finally { await tidy('the app', () => a.quit()); }
});

/** Another program that is saving right now: it holds the lock until it is told to stop. */
async function saving(file) {
  const p = spawn(process.execPath, ['-e', `const { takeLock } = require(${JSON.stringify(path.join(root, 'electron/fileLock.cjs'))}); const l = takeLock(${JSON.stringify(file)}); if (!l.release) process.exit(1); process.stdout.write('held'); process.stdin.once('data', () => { l.release(); process.exit(0); });`], { stdio: ['pipe', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => { p.stdout.once('data', resolve); p.once('exit', () => reject(new Error('no lock'))); });
  return { stop: (signal) => new Promise((resolve) => { p.once('exit', resolve); if (signal) p.kill(signal); else p.stdin.end('x'); }) };
}
const named = (a, file) => until(async () => (await a.js('store.getState().fileHandle?.nativePath')) === file, `belongs to ${file}`);

part('another program is saving', async () => {
  const file = fresh(), a = await app('locked'); a.dialogs = true; await a.start(file); let other = null;
  try {
    await until(async () => (await a.title()) === 'Shared talk', 'opened'); await a.toasts(); a.choose(null);
    const was = sha(file), said = () => a.js(`document.querySelector('.file-notice')?.textContent ?? ''`);
    other = await saving(file); await a.note(1, 'my work'); await a.save();
    assert.match(await a.notice(), /아직 저장하지 못했습니다.*다른 프로그램이 talk-\d+\.mslides을\(를\) 저장하고 있습니다.*작업은 그대로/s); assert.ok(!(await said()).includes('.lock'), 'the first time it will pass by itself');
    assert.equal(sha(file), was); assert.deepEqual(a.asked(), [], 'no place is asked for'); assert.equal((await a.notes())[1], 'my work'); assert.deepEqual(await a.toasts(), [], 'and nothing says that it was saved');
    await a.does('again'); await until(async () => (await said()).includes(`${path.basename(file)}.lock`), 'the second time it says how to get out of it'); assert.equal(sha(file), was);
    fs.utimesSync(file, new Date(), new Date()); await a.look(); assert.match(await a.notice(), /아직 저장하지 못했습니다/, 'the notice stays as long as it is true');
    // elsewhere: the original is left alone; a cancelled dialog changes nothing
    await a.does('elsewhere'); await until(() => a.asked().length === 1, 'asked'); await until(() => a.js('persist.idle()'), 'cancelled'); assert.match(await a.notice(), /아직 저장하지 못했습니다/); assert.equal(await a.js('store.getState().fileHandle.nativePath'), file);
    await other.stop(); other = null; await a.does('again'); await until(async () => !(await a.notice()), 'saved'); assert.equal(onDisk(file).slides[1].notes, 'my work');
    // the same during the choice between two versions
    await ai(file, 'AI'); await a.note(2, 'mine'); await a.save(); assert.ok(await a.choice()); const theirs = sha(file); other = await saving(file); await a.toasts(); await a.press('overwrite'); await until(async () => (await a.toasts()).some((t) => t.includes('저장하고 있습니다')), 'said so', 6000);
    assert.equal(sha(file), theirs); assert.equal(await a.choice(), 'save-as load overwrite cancel', 'the choice stays open'); await other.stop(); other = null; await a.press('overwrite'); await until(async () => !(await a.choice()), 'overwritten'); assert.equal(onDisk(file).slides[2].notes, 'mine'); assert.equal(sha(file.replace('.mslides', '.backup-1.mslides')), theirs);
    // a program that was killed while saving is in nobody's way
    other = await saving(file); await other.stop('SIGKILL'); other = null; assert.ok(fs.existsSync(`${file}.lock`)); await a.note(3, 'after a crash'); await a.save(); assert.equal(await a.notice(), null); assert.equal(onDisk(file).slides[3].notes, 'after a crash');
    // to another place while the file is locked, and the work is there after a restart
    other = await saving(file); await a.note(0, 'elsewhere'); await a.save(); const copy = path.join(path.dirname(file), 'copy.mslides'); a.choose(copy); await a.does('elsewhere'); await named(a, copy); assert.equal(await a.notice(), null); assert.equal(onDisk(copy).slides[0].notes, 'elsewhere'); assert.notEqual(onDisk(file).slides[0].notes, 'elsewhere'); assert.notEqual(onDisk(copy).id, onDisk(file).id);
    await other.stop(); other = await saving(copy); await a.note(0, 'not saved yet'); await a.save(); assert.ok(await a.notice()); await a.settled(); await a.quit(); await a.start(); assert.equal((await a.notes())[0], 'not saved yet'); await other.stop(); other = null; await a.save(); assert.equal(onDisk(copy).slides[0].notes, 'not saved yet');
    assert.deepEqual(beside(file), ['copy.mslides', path.basename(file).replace('.mslides', '.backup-1.mslides'), path.basename(file)].sort()); assert.deepEqual(a.errors, []);
  } finally { await other?.stop(); await tidy('the app', () => a.quit()); }
});

part('no way around the lock', async () => {
  const file = fresh(), dir = path.dirname(file), a = await app('around'); a.dialogs = true; await a.start(file); let other = null;
  try {
    await until(async () => (await a.title()) === 'Shared talk', 'opened'); const id = await a.js('store.getState().deck.id');
    // the same file, chosen again in the save dialog: by its name, through a link, in capitals
    const link = path.join(dir, 'link.mslides'), capitals = path.join(dir, path.basename(file).toUpperCase()); fs.symlinkSync(file, link);
    const ways = [file, link, ...(fs.existsSync(capitals) ? [capitals] : [])]; let n = 0;
    for (const way of ways) {
      a.choose(way); const was = sha(file); other = await saving(fs.realpathSync(file)); await a.note(1, `mine ${++n}`); await a.saveAs();
      assert.match(await a.notice() ?? '', /아직 저장하지 못했습니다/, `locked: ${way}`); assert.equal(sha(file), was, 'not even emptied'); await other.stop(); other = null;
      const r = await ai(file, `AI ${n}`, 2); assert.ok(r.ok, JSON.stringify(r)); await a.saveAs(); assert.equal(await a.choice(), 'save-as load overwrite cancel', `changed outside: ${way}`); assert.equal(onDisk(file).slides[2].notes, `AI ${n}`);
      await a.press('overwrite'); await until(async () => !(await a.choice()), 'overwritten'); await a.note(1, `mine ${n}, saved`); await a.saveAs(); assert.equal(onDisk(file).slides[1].notes, `mine ${n}, saved`); assert.equal(await a.js('store.getState().fileHandle.nativePath'), file); assert.equal(await a.js('store.getState().deck.id'), id, 'the same file is the same presentation'); assert.ok(fs.lstatSync(link).isSymbolicLink());
    }
    // another presentation that is there: replaced after the user agreed, but not while it is being saved
    const second = path.join(dir, 'second.mslides'); fs.copyFileSync(made, second); a.choose(second); other = await saving(second); let was = sha(second); await a.saveAs(); assert.match(await a.notice(), /second\.mslides/); assert.equal(sha(second), was); assert.equal(await a.js('store.getState().fileHandle.nativePath'), file, 'still the old file');
    await other.stop(); other = null; await a.does('again'); await named(a, second); assert.equal(onDisk(second).slides[1].notes, `mine ${n}, saved`); assert.equal(await a.notice(), null);
    // what changes between the dialog and the save is not replaced, and a save has to say what it replaces
    const third = path.join(dir, 'third.mslides'); fs.copyFileSync(made, third); a.choose(third);
    const chosen = JSON.parse(await a.js(`native.chooseSave('x.mslides').then(JSON.stringify)`)); assert.equal(chosen.sha, sha(third)); assert.equal(chosen.same, false); fs.appendFileSync(third, '\n'); was = sha(third);
    const write = async (p, options) => JSON.parse(await a.js(`native.writeFile(${JSON.stringify(p)}, 'x', ${options}).then(JSON.stringify)`));
    assert.equal((await write(third, JSON.stringify({ expected: chosen.sha }))).changed, true); for (const o of ['undefined', '{}', '{ expected: 1 }']) assert.equal((await write(third, o)).ok, false, o); assert.equal((await write(third, '{ expected: null }')).changed, true); assert.equal(sha(third), was);
    const fourth = path.join(dir, 'fourth.mslides'); assert.equal((await write(fourth, '{ expected: null }')).ok, false, 'a place nobody chose'); assert.ok(!fs.existsSync(fourth));
    a.choose(path.join(dir, 'third')); await a.toasts(); await a.saveAs(); assert.equal(sha(third), was, 'a name without its ending does not replace a file either'); assert.ok((await a.toasts()).some((t) => t.includes('다른 위치나 이름')));
    a.choose(path.join(dir, 'fifth')); await a.saveAs(); await named(a, path.join(dir, 'fifth.mslides')); assert.equal((fs.statSync(path.join(dir, 'fifth.mslides')).mode & 0o777).toString(8), (0o666 & ~process.umask()).toString(8));
    // a folder that cannot be written: nothing happens, the presentation stays where it was
    const no = path.join(dir, 'no'); fs.mkdirSync(no, { mode: 0o555 }); a.choose(path.join(no, 'x.mslides')); await a.toasts(); await a.saveAs(); assert.ok((await a.toasts()).some((t) => t.includes('저장하지 못했습니다'))); assert.equal(await a.js('store.getState().fileHandle.name'), 'fifth.mslides');
    // a new presentation: first save, then opened again with the dialog
    await a.js(`(async () => { const { deck } = JSON.parse(${JSON.stringify(fs.readFileSync(made, 'utf8'))}); await persist.openFromText(JSON.stringify({ format: 'mathslides', version: 1, deck: { ...deck, id: 'new-one' }, assets: {} }), null); })()`); const first = path.join(dir, 'first.mslides'); a.choose(first); await a.save(); await named(a, first); assert.equal(onDisk(first).id, 'new-one', 'Save keeps the identity');
    a.choose(file); await a.js('persist.openProject()'); await named(a, file); assert.deepEqual(a.asked().map((q) => q.kind), ['open']); await a.note(1, 'opened by the dialog'); await a.settled(); await a.quit(); await a.start(); await named(a, file); await a.save(); assert.equal(onDisk(file).slides[1].notes, 'opened by the dialog', 'also after a restart, without a click'); await ai(file, 'AI', 2); await a.look(); assert.match(await a.notice(), /수정했습니다/);
    assert.deepEqual(beside(file).filter((f) => /lock|tmp/.test(f)), []); assert.deepEqual(a.errors, []); return `${ways.length} ways to the same file`;
  } finally { await other?.stop(); await tidy('the app', () => a.quit()); }
});

// ⌘S and ⌘⇧S belong to the whole app: no field keeps them for itself, and what is being typed is in the file.
part('saving while typing', async () => {
  const file = fresh(), a = await app('typing'); a.dialogs = true; await a.start(file); const failed = [];
  const press = async (code, keyCode, mods, key) => { for (const type of ['keyDown', 'keyUp']) await a.send('Input.dispatchKeyEvent', { type, key, code, modifiers: mods, windowsVirtualKeyCode: keyCode }); };
  const mod = process.platform === 'darwin' ? 4 : 2, type = (text) => a.send('Input.insertText', { text }), compose = (text) => a.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  const focused = () => a.js(`document.activeElement?.className + '|' + (document.activeElement?.getAttribute('aria-label') ?? '')`);
  try {
    await until(async () => (await a.title()) === 'Shared talk', 'opened');
    await a.js(`{ const S = store.getState(); window.at = (slide, type) => { const s = store.getState().deck.slides[slide]; store.getState().goToSlide(s.id); return s.elements.find((e) => e.type === type); };
      window.box = () => { const s = store.getState().deck.slides[1]; store.getState().goToSlide(s.id); return s.elements.find((e) => e.type === 'text' && e.slot?.area === 'body').id; };
      window.field = (sel) => { const e = document.querySelector(sel); if (!e) return false; e.focus(); return document.activeElement === e; }; } 0`);
    /** name, how the place is opened, how to see that it is there, whether its text belongs to the presentation at once */
    const places = [
      ['the title', '0', `field('.title-input')`, true],
      ['a caption', `{ const e = at(2, 'image'); store.getState().select([e.id]); }`, `field('.img-caption-input')`, true],
      ['a text box', `store.getState().startEditing(box(), 'end')`, `!!document.activeElement?.closest('.tb-content')`, true],
['an equation', `store.getState().goToSlide(store.getState().deck.slides[1].id)`, 'true', true, () => press('KeyM', 77, 0, 'm'), `document.activeElement?.matches('.math-input')`],
      ['a shape', `{ const s = store.getState(); s.goToSlide(s.deck.slides[1].id); store.getState().stopEditing(); }`, 'true', true, async () => { await press('KeyR', 82, 0, 'r'); await a.js(`store.getState().startEditing(store.getState().selection[0], 'end')`); }, `!!document.activeElement?.closest('.tb-content')`],
      ['the address of a link', `store.getState().startEditing(box(), 'all')`, `!!document.activeElement?.closest('.tb-content')`, false, () => press('KeyK', 75, mod, 'k'), `document.activeElement?.matches('.link-input')`],
      ['a cell of a table', `{ const e = at(3, 'table'); store.getState().startCellEditing(e.id, 1, 0, 'end'); }`, `!!document.activeElement?.closest('.tb-content')`, true],
      ['the reference', `store.getState().goToSlide(store.getState().deck.slides[1].id)`, `field('.footer-ref-text')`, true],
      ['the notes', `if (!document.querySelector('.notes-input')) document.querySelector('.notes-toggle').click()`, `field('.notes-input')`, true],
      ['the search for emoji', `document.querySelector('button[title="이모지"]').click()`, `!!document.querySelector('.emoji-tool button')`, false, () => a.js(`{ const all = [...document.querySelectorAll('.emoji-tool button')]; all.at(-1).click(); all.at(-1).dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); } 0`), `field('.emoji-search')`],
      ['a default size', `document.querySelector('button[title="설정: 기본 글자 크기"]').click()`, `field('.settings-row input')`, false],
    ];
    for (const [name, open, there, belongs, then, thereThen] of places) {
      try {
        await a.js('store.getState().stopEditing(); store.getState().select([]); document.activeElement?.blur(); document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); 0'); await pause(60);
        await a.js(`(() => { ${open.startsWith('{') || open.startsWith('if') ? open : `void (${open})`} })()`); await until(() => a.js(there), 'the field', 4000);
        if (then) { await then(); await until(() => a.js(thereThen), 'the second field', 4000); }
        const word = `w${places.findIndex((p) => p[0] === name)}q`, before = sha(file), at = await focused();
        if (belongs) { await type(word); await a.save(); assert.ok(fs.readFileSync(file, 'utf8').includes(word), 'what was typed is in the file'); assert.notEqual(sha(file), before); }
        else { const t = await a.title(); await a.setTitle(`${t}.`); await a.save(); assert.equal(onDisk(file).title, `${t}.`, 'saved'); }
        assert.equal(await focused(), at, 'the cursor stays');
        if (belongs && name !== 'an equation') { // Korean: saved in the middle of a syllable, and it goes on
          await compose('하'); await compose('한'); await a.save(); assert.ok(fs.readFileSync(file, 'utf8').includes(`${word}한`), 'the syllable that is being typed is in the file'); await compose('한'); await type('한'); await type('글'); await a.save(); assert.ok(fs.readFileSync(file, 'utf8').includes(`${word}한글`), 'typing goes on'); assert.ok(!fs.readFileSync(file, 'utf8').includes('한한'), 'nothing twice');
        }
        a.choose(null); await press('KeyS', 83, mod | 8, 'S'); await until(() => a.asked().length, 'the dialog of Save as', 3000); await until(() => a.js('persist.idle()'), 'closed'); assert.deepEqual(a.asked().map((q) => q.kind), ['save']);
        assert.equal(await focused(), at, 'the cursor stays after Save as'); await type('e'); await a.save(); assert.ok(!/"strike"/.test(fs.readFileSync(file, 'utf8')), 'Save as does not strike the text through');
      } catch (e) { failed.push(`${name}: ${e.message.split('\n')[0]}`); }
    }
    assert.deepEqual(failed, []);
    // a number is handed over by the save, not only when its field is left
    await a.js(`store.getState().stopEditing(); document.activeElement?.blur(); { const id = box(); store.getState().select([id]); window.sized = id; } 0`); await until(() => a.js(`field('.propsbar input.num[title*="글자 크기"]')`), 'the size'); await a.js(`document.activeElement.select()`); await type('37'); await a.save();
    const sized = await a.js('sized'); assert.equal(onDisk(file).slides[1].elements.find((e) => e.id === sized).style.fontSize, 37); assert.match(await focused(), /^num/);
    // the other shortcuts are as they were: bold and undo in a text, a plain s is a letter, nothing is saved while presenting
    await a.js(`document.activeElement.blur(); store.getState().startEditing(box(), 'all')`); await until(() => a.js(`!!document.activeElement?.closest('.tb-content')`), 'the text'); const bold = () => a.js(`JSON.stringify(store.getState().deck.slides[1]).split('"bold"').length`), was = await bold();
    await press('KeyB', 66, mod, 'b'); await until(async () => (await bold()) > was, 'bold'); await type('strike'); await press('KeyZ', 90, mod, 'z'); await a.js('store.getState().stopEditing()'); const saved = sha(file); await a.js('store.setState({ presenting: true })'); await until(() => a.js('store.getState().presenting'), 'presenting'); await pause(150); await a.save(); assert.equal(sha(file), saved, 'not while presenting'); await press('Escape', 27, 0, 'Escape'); await until(() => a.js('!store.getState().presenting'), 'back'); await a.save(); assert.notEqual(sha(file), saved);
    assert.deepEqual(a.errors, []); return `${places.length + 1} places`;
  } finally { await tidy('the app', () => a.quit()); }
});

part('a file that 1.5.0 knew without its path', async () => {
  const profile = path.join(top, 'profile-older'), drop = async (a, file) => {
    await a.js(`window.dropped = null; window.addEventListener('drop', (e) => { e.preventDefault(); e.stopImmediatePropagation(); window.dropped = e.dataTransfer.items[0].getAsFileSystemHandle(); }, { capture: true, once: true }); 0`);
    for (const type of ['dragEnter', 'dragOver', 'drop']) await a.send('Input.dispatchDragEvent', { type, x: 500, y: 400, data: { items: [], files: [file], dragOperationsMask: 1 } });
    await until(() => a.js('!!window.dropped'), 'dropped'); await a.js(`dropped.then((h) => { window.showOpenFilePicker = async () => [h]; return persist.openProject(); })`);
  };
  const a = await app('older', profile); let other = null;
  try {
    for (const how of ['save', 'outside', 'locked', 'other', 'open']) {
      const file = fresh(), dir = path.dirname(file); a.dialogs = false; await a.start(); await drop(a, file); await a.note(1, `mine ${how}`); await a.settled(); await a.quit();
      a.dialogs = true; await a.start(); assert.equal(await a.js('store.getState().fileHandle.nativePath ?? null'), null, 'known without a path'); assert.equal((await a.notes())[1], `mine ${how}`); await a.toasts();
      if (how === 'open') { a.choose(file); await a.js('persist.openProject()'); await named(a, file); assert.equal((await a.notes())[1], 'mine open', 'the unsaved work stays'); assert.ok((await a.toasts()).some((t) => t.includes('이미 열려 있는'))); await a.save(); assert.equal(onDisk(file).slides[1].notes, 'mine open'); await a.quit(); continue; }
      if (how === 'outside') await ai(file, 'AI', 2);
      if (how === 'locked') other = await saving(file);
      if (how === 'other') { const place = path.join(dir, 'place.mslides'); a.choose(null); await a.save(); assert.equal(onDisk(file).slides[1].notes, ''); a.choose(place); await a.save(); await named(a, place); assert.equal(onDisk(place).slides[1].notes, 'mine other'); assert.equal(onDisk(file).slides[1].notes, ''); await a.quit(); continue; }
      a.choose(file); await a.save(); assert.deepEqual(a.asked(), [{ kind: 'save', name: path.basename(file) }], 'asked once'); assert.ok((await a.toasts()).some((t) => t.includes('위치를 한 번 확인')));
      if (how === 'outside') { assert.equal(await a.choice(), 'save-as load overwrite cancel'); assert.equal(onDisk(file).slides[2].notes, 'AI'); await a.press('load'); await until(async () => (await a.notes())[2] === 'AI', 'loaded'); }
      if (how === 'locked') { assert.match(await a.notice(), /아직 저장하지 못했습니다/); await other.stop(); other = null; await a.does('again'); await until(async () => !(await a.notice()), 'saved'); }
      if (how !== 'outside') assert.equal(onDisk(file).slides[1].notes, `mine ${how}`);
      await named(a, file); a.choose(null); await a.note(1, 'later'); await a.save(); assert.equal(onDisk(file).slides[1].notes, 'later'); assert.deepEqual(a.asked(), [], 'never again'); await a.quit();
    }
    assert.deepEqual(a.errors, []);
  } finally { await other?.stop(); await tidy('the app', () => a.quit()); }
});

try {
  const lanes = [[], [], []]; parts.forEach((p, i) => lanes[i % 3].push(p));
  await Promise.all(lanes.map(async (lane) => { for (const { name, fn } of lane) { const t = Date.now(); try { const more = await fn(); console.log(`PASS ${name} (${((Date.now() - t) / 1000).toFixed(0)} s)${more ? `: ${more}` : ''}`); } catch (e) { bad++; console.log(`FAIL ${name}\n${e.stack.split('\n').slice(0, 12).join('\n')}`); } } }));
} finally { await server.close(); }
if (bad) process.exit(1);
console.log('PASS file conflicts');
