/**
 * Update and going back with the real packaged apps, on one throwaway profile: older → newer → older → newer.
 *   node tests/packaged/older-version.mjs <MathSlides 1.5.0.app> <the new .app>
 * Nothing that the older version knows may be lost or changed, and what only the newer one knows waits for it.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { mslides } from '../cli-command.mjs';
import { testElectronEnv } from '../electron-env.mjs';
import { makeTempDir } from '../tmp-utils.mjs';

const [older, newer] = process.argv.slice(2).map((p) => path.resolve(p)), top = fs.realpathSync(makeTempDir('mathslides-older-')), profile = path.join(top, 'profile'), pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (fn, what) => { let last; for (let i = 0; i < 300; i++) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } await pause(50); } throw new Error(`timed out: ${what}`, { cause: last }); };
const run = (args) => new Promise((resolve) => { const p = spawn(...mslides(...args, '--json')); let out = ''; p.stdout.on('data', (d) => { out += d; }); p.on('close', () => resolve(JSON.parse(out))); });
const onDisk = (f) => JSON.parse(fs.readFileSync(f, 'utf8')).deck;

/** Everything the page has stored, read from outside: the packaged app has no hooks for tests. */
const STORED = `(async () => { const read = (name) => new Promise((done) => { const q = indexedDB.open(name); q.onupgradeneeded = () => q.transaction.abort(); q.onerror = () => done(null); q.onsuccess = () => { const db = q.result, out = {}, store = [...db.objectStoreNames][0]; const c = db.transaction(store).objectStore(store).openCursor(); c.onsuccess = () => { const k = c.result; if (!k) { db.close(); return done(out); } out[k.key] = k.value; k.continue(); }; }; }); return JSON.stringify({ main: await read('keyval-store'), kept: await read('mathslides-kept'), local: { ...localStorage } }); })()`;
async function start(app, ...files) {
  const binary = path.join(app, 'Contents/MacOS', path.basename(app, '.app')), args = [`--user-data-dir=${profile}`], child = spawn(binary, [...files, ...args, '--remote-debugging-port=0'], { env: testElectronEnv(), stdio: ['ignore', 'ignore', 'pipe'] }); let log = '';
  child.stderr.on('data', (d) => { log += d; });
  const port = await until(() => /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(log)?.[1], 'the app'), page = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'), 'its window');
  const socket = new WebSocket(page.webSocketDebuggerUrl), pending = new Map(), errors = []; let n = 0; await new Promise((r) => { socket.addEventListener('open', r, { once: true }); });
  socket.addEventListener('message', (e) => { const d = JSON.parse(e.data); if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description); pending.get(d.id)?.(d); pending.delete(d.id); });
  const send = (method, params = {}) => new Promise((r) => { pending.set(++n, r); socket.send(JSON.stringify({ id: n, method, params })); });
  const js = async (expression) => { const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails)); return result.result.value; };
  await send('Runtime.enable'); await until(() => js(`!!document.querySelector('.propsbar')`), 'the page');
  const stored = async () => JSON.parse(await js(STORED)), key = (key, code, vk) => (async () => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, modifiers: 4, windowsVirtualKeyCode: vk }); })();
  const self = {
    js, stored, errors, open: (file) => new Promise((r) => { spawn(binary, [file, ...args], { env: testElectronEnv(), stdio: 'ignore' }).once('exit', r); }),
    title: () => js(`document.querySelector('input.title, .toolbar input')?.value`),
    async setTitle(t) { await js(`(() => { const i = document.querySelector('input.title, .toolbar input'); i.focus(); i.select(); })()`); await send('Input.insertText', { text: t }); await js('document.activeElement.blur()'); await until(async () => (await stored()).main['deck:v1'].title === t, `autosave of "${t}"`); },
    save: () => key('s', 'KeyS', 83),
    async quit() { child.kill(); await new Promise((r) => { child.once('exit', r); }); socket.close(); },
  };
  return self;
}
const heights = (deck) => ({ ...deck, slides: deck.slides.map((s) => ({ ...s, elements: s.elements.map((e) => ({ ...e, h: 0 })) })) }); // measured, not made by the user
const known = (s) => ({ deck: heights(s.main['deck:v1']), file: { path: s.main['file:v1']?.nativePath, deck: s.main['file:v1']?.deckId }, recovery: s.main['recovery:v1']?.map((r) => ({ ...r, deck: heights(r.deck) })), pictures: Object.fromEntries(Object.entries(s.main).filter(([k]) => k.startsWith('asset:'))), local: s.local });
const files = () => Object.fromEntries(['config.txt', 'native-files.json'].map((f) => [f, fs.existsSync(path.join(profile, f)) ? fs.readFileSync(path.join(profile, f), 'utf8') : null]));

const [a, b] = ['a', 'b'].map((f) => path.join(top, `${f}.mslides`)), ops = path.join(top, 'ops.json');
fs.writeFileSync(path.join(top, 'p.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="30"><rect width="60" height="30" fill="#dde6f3"/></svg>');
fs.writeFileSync(ops, JSON.stringify({ ops: [{ op: 'addSlide', layout: 'title', areas: { title: 'One' } }, { op: 'addSlide', layout: 'content', areas: { title: 'Two', body: '- $x^2$ and **bold**' } }, { op: 'addSlide', layout: 'figure', areas: { title: 'Three', body: 'Look', media: { image: 'p.svg', caption: 'Plot' } } }] }));
for (const f of [a, b]) assert.ok((await run(['new', ops, '--out', f])).ok);
fs.mkdirSync(profile); fs.writeFileSync(path.join(profile, 'config.txt'), '# my settings\n');
let app;
try {
  app = await start(older, a); await until(async () => (await app.stored()).main['file:v1']?.nativePath === a, 'a is open'); await app.setTitle('A, not saved, 1.5.0'); await app.open(b); await until(async () => (await app.stored()).main['file:v1']?.nativePath === b, 'b is open');
  await app.setTitle('B saved by 1.5.0'); await app.save(); await until(() => onDisk(b).title === 'B saved by 1.5.0', 'saved'); await app.setTitle('B, not saved, 1.5.0'); const one = known(await app.stored()), oneFiles = files(); assert.equal(one.recovery[0].deck.title, 'A, not saved, 1.5.0'); await app.quit();

  app = await start(newer); await until(async () => (await app.title()) === 'B, not saved, 1.5.0', 'the work is there'); assert.deepEqual(known(await app.stored()), one, 'updated: everything is as it was'); assert.deepEqual(files(), oneFiles);
  await app.save(); await until(() => onDisk(b).title === 'B, not saved, 1.5.0', 'saved'); // the first save after the update: 1.5.0 has not noted the version of the file, the content of the file is kept
  const s = onDisk(b).slides[1].id, edit = path.join(top, 'edit.json'); fs.writeFileSync(edit, JSON.stringify({ ops: [{ op: 'setNotes', slide: s, notes: 'from outside' }] })); assert.ok((await run(['apply', b, edit, '--in-place', '--no-base', '--no-backup'])).ok);
  await app.setTitle('B, mine'); await app.save(); await until(() => app.js(`!!document.querySelector('.file-conflict')`), 'asked'); await app.js(`document.querySelector('.file-conflict [data-choice="load"]').click()`); await until(async () => (await app.stored()).main['deck:v1'].slides[1].notes === 'from outside', 'loaded');
  await app.setTitle('B, not saved, new version'); const two = await app.stored(), kept = Object.values(two.kept).filter((w) => w?.deck).map((w) => w.deck.title).sort(); assert.deepEqual(kept, ['B saved by 1.5.0', 'B, mine']); await app.quit();

  app = await start(older); await until(async () => (await app.title()) === 'B, not saved, new version', 'back in the older version'); assert.deepEqual(known(await app.stored()), known(two), 'back: everything is as it was'); assert.deepEqual(files(), oneFiles);
  await app.save(); await until(() => onDisk(b).title === 'B, not saved, new version', 'and it saves into the same file'); assert.equal(onDisk(b).slides[1].notes, 'from outside'); await app.setTitle('B, 1.5.0 again'); const three = await app.stored(); assert.deepEqual(three.kept, two.kept, 'the kept copies are not touched'); await app.quit();

  app = await start(newer); await until(async () => (await app.title()) === 'B, 1.5.0 again', 'updated once more'); assert.deepEqual(known(await app.stored()), known(three)); assert.deepEqual((await app.stored()).kept, two.kept);
  assert.deepEqual(app.errors, []);
} finally { await app?.quit(); }
console.log('PASS older → newer → older → newer: unsaved work, recovery, pictures, settings, the file, and the kept copies');
