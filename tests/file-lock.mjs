/** The lock of a file that is being saved (electron/fileLock.cjs), shared by the app and `mslides`: never two holders, no save lost.
 * 1. every point of the code at which another program can come in between, one after the other;
 * 2. many processes at once, some of them killed while they hold the lock;
 * 3. many processes that save the same presentation. The same with the real app: tests/file-conflicts.mjs.
 * Run: node tests/file-lock.mjs   (no Electron, about 15 seconds)
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { readDeck, saveDeck } from '../cli/lib/files.mjs';
import fileLock from '../electron/fileLock.cjs';
import { makeTempDir } from './tmp-utils.mjs';

const { takeLock } = fileLock, pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const DEAD = '999999', [, , role, dir, name, ms = '5000', rest = '4'] = process.argv;

if (role === 'holder') { // takes the lock again and again; `inside` and `counter` show whether it is really alone
  const target = path.join(dir, 'x'), inside = path.join(dir, 'inside'), counter = path.join(dir, 'counter'), done = path.join(dir, `done-${name}`);
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (const end = Date.now() + 5000; Date.now() < end;) {
    const { release } = takeLock(target);
    if (!release) { if (Math.random() < 0.2) await pause(Math.random() * 3); continue; }
    const other = fs.existsSync(inside) ? Number(fs.readFileSync(inside, 'utf8')) : 0;
    if (other && alive(other)) { fs.appendFileSync(path.join(dir, 'two'), `${process.pid} came in while ${other} was there\n`); }
    fs.writeFileSync(inside, String(process.pid));
    const n = Number(fs.readFileSync(counter, 'utf8')) + 1; fs.writeFileSync(`${counter}-${name}`, String(n)); fs.renameSync(`${counter}-${name}`, counter); fs.appendFileSync(done, '.');
    fs.rmSync(inside, { force: true }); release();
  }
} else if (role === 'saver') { // saver <file> <slide> <for how long> <longest pause>: every save adds one to what it has read (also used by file-conflicts.mjs)
  const file = dir, slide = Number(name); let saved = 0; const refused = {};
  for (const end = Date.now() + Number(ms); Date.now() < end;) {
    try { const { data, sha } = readDeck(file); data.deck.slides[slide].notes = String(Number(data.deck.slides[slide].notes) + 1); saveDeck(file, data, { expected: sha, keep: false }); saved++; } catch (e) { refused[e.code ?? e.message] = (refused[e.code ?? e.message] ?? 0) + 1; }
    await pause(Math.random() * Number(rest));
  }
  console.log(JSON.stringify({ saved, refused }));
} else {
  const top = makeTempDir('mathslides-lock-'), here = (n) => { const d = path.join(top, n); fs.mkdirSync(d); return d; };
  const child = (...args) => { const c = spawn(process.execPath, [import.meta.filename, ...args], { stdio: ['ignore', 'pipe', 'inherit'] }); let out = ''; c.stdout.on('data', (b) => { out += b; }); c.ended = new Promise((r) => { c.once('close', (code, signal) => r({ code, signal, out })); }); return c; };

  // ---------- 1. one step at a time ----------
  // While A takes the lock, B comes in right before one of the calls A makes. All calls, all states the lock can be in, all things B can do.
  const CALLS = ['writeFileSync', 'linkSync', 'rmSync', 'openSync', 'readFileSync', 'closeSync'], real = Object.fromEntries(CALLS.map((c) => [c, fs[c]]));
  let at = Infinity, n = 0, then = null;
  const step = () => { if (++n === at) { const f = then; then = null; f(); } };
  let links = true;
  for (const c of CALLS) fs[c] = (...a) => { if (then) step(); if (c === 'linkSync' && !links) throw Object.assign(new Error('no links here'), { code: 'ENOTSUP' }); return real[c](...a); };
  const steps = here('steps'), target = path.join(steps, 'x'), file = `${target}.lock`; let tried = 0;
  const before = { free: () => {}, held: () => { held = takeLock(target); }, dead: () => { real.writeFileSync(file, DEAD); }, 'dead, and so is the one that wanted to remove it': () => { real.writeFileSync(file, DEAD); real.writeFileSync(`${file}.lock`, DEAD); }, empty: () => { real.writeFileSync(file, ''); } }; let held;
  const other = { 'takes it': (b) => { b.hold = takeLock(target).release; }, 'takes it and lets go': () => { takeLock(target).release?.(); }, 'lets go': () => { held?.release?.(); }, 'lets go, and a third one takes it': (b) => { held?.release?.(); b.hold = takeLock(target).release; } };
  for (links of [true, false]) for (const [state, prepare] of Object.entries(before)) for (const [what, act] of Object.entries(other)) for (at = 1; ; at++) {
    held = null; then = null; prepare(); const b = {}; n = 0; then = () => act(b); const a = takeLock(target), reached = !then, where = `links: ${links}, the lock is ${state}, before call ${at} another program ${what}`; then = null; tried++;
    assert.ok(!(a.release && b.hold), `two holders: ${where}`);
    if (held && !what.startsWith('lets go')) assert.ok(!a.release && !b.hold, `taken from a running program: ${where}`);
    if (state === 'empty') assert.ok(!a.release && !b.hold, `a lock that is just being made was taken away: ${where}`);
    if (a.release || b.hold) { const mine = real.readFileSync(file, 'utf8'); assert.equal(mine, String(process.pid)); }
    a.release?.(); b.hold?.(); held?.release?.(); if (state === 'empty') real.rmSync(file);
    assert.deepEqual(fs.readdirSync(steps), [], `something is left: ${where}`);
    if (!reached) break;
  }
  Object.assign(fs, real);
  // a dead lock is free, a file that cannot be written is an error, and nothing takes away the lock of somebody else
  fs.writeFileSync(file, DEAD); const mine = takeLock(target); assert.ok(mine.release); fs.writeFileSync(file, String(process.ppid)); mine.release(); assert.ok(fs.existsSync(file), 'not ours any more'); fs.rmSync(file);
  assert.throws(() => takeLock(path.join(steps, 'no/folder')), { code: 'ENOENT' });
  console.log(`PASS never two holders, whenever another program comes in (${tried} cases)`);

  // ---------- 2. many at once, some killed ----------
  const many = here('many'), names = []; fs.writeFileSync(path.join(many, 'counter'), '0'); let killed = 0;
  const start = () => { names.push(names.length); return child('holder', many, String(names.length - 1)); };
  const lanes = await Promise.all(Array.from({ length: 6 }, async (_, i) => { const all = [start()]; if (i < 3) for (let k = 0; k < 8; k++) { await pause(250 + Math.random() * 250); all.at(-1).kill('SIGKILL'); killed++; all.push(start()); } return Promise.all(all.map((c) => c.ended)); }));
  for (const r of lanes.flat()) assert.ok(r.code === 0 || r.signal === 'SIGKILL', JSON.stringify(r));
  assert.ok(!fs.existsSync(path.join(many, 'two')), fs.existsSync(path.join(many, 'two')) && fs.readFileSync(path.join(many, 'two'), 'utf8'));
  const total = names.reduce((s, k) => s + (fs.existsSync(path.join(many, `done-${k}`)) ? fs.statSync(path.join(many, `done-${k}`)).size : 0), 0), counted = Number(fs.readFileSync(path.join(many, 'counter'), 'utf8'));
  assert.ok(total > 500, `only ${total}`); assert.ok(counted >= total && counted <= total + killed, `${total} times inside, but counted ${counted}`); // a killed one may have counted without noting it
  const last = takeLock(path.join(many, 'x')); assert.ok(last.release, 'the lock of a killed program does not stay'); last.release();
  console.log(`PASS ${lanes.flat().length} processes, ${killed} killed: ${total} times the lock, always alone`);

  // ---------- 3. many save one presentation ----------
  const deck = here('deck'), talk = path.join(deck, 'talk.mslides'); fs.writeFileSync(talk, JSON.stringify({ format: 'mathslides', version: 1, deck: { slides: [{ id: 's', elements: [], notes: '0' }] }, assets: {} }));
  const results = (await Promise.all(Array.from({ length: 6 }, () => child('saver', talk, '0').ended))).map((r) => { assert.equal(r.code, 0); return JSON.parse(r.out); }), saved = results.reduce((s, r) => s + r.saved, 0), reasons = [...new Set(results.flatMap((r) => Object.keys(r.refused)))].sort();
  assert.equal(Number(readDeck(talk).data.deck.slides[0].notes), saved, 'every save that was reported is in the file'); assert.ok(saved > 100, `only ${saved}`);
  assert.deepEqual(reasons.filter((r) => !['changed-while-working', 'locked'].includes(r)), [], 'a save is refused only because of the others'); assert.deepEqual(fs.readdirSync(deck), ['talk.mslides'], 'nothing is left beside the file');
  console.log(`PASS 6 programs save one presentation: ${saved} saves, none lost (refused: ${reasons.join(', ')})`);
}
