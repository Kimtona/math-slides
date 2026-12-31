/**
 * The command inside of a packaged MathSlides, compared with the one from the source. For a computer without Node.js, without Electron,
 * without the source and without the internet.   node tests/packaged/embedded.mjs <…/MathSlides.app> [the .dmg]
 * Not part of `npm test`, because it needs a packaged app: the package job of the release workflow runs it (and, with MSLIDES_COMMAND and
 * MATHSLIDES_APP, the tests of the command and of conflicts on the same app).
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { makeTempDir } from '../tmp-utils.mjs';
import { difference } from './png.mjs';

const root = path.join(import.meta.dirname, '../..'), [app, dmg] = process.argv.slice(2).map((p) => path.resolve(p)), top = fs.realpathSync(makeTempDir('mathslides-embedded-'));
const commandIn = (a) => path.join(a, 'Contents/Resources/bin/mslides'), name = path.basename(app, '.app'), engineIn = (a) => path.join(a, `Contents/Helpers/${name} Engine.app/Contents/MacOS/${name} Engine`);
const bare = { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, PATH: '/usr/bin:/bin' };
const hash = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex'), pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
/** Runs a program to its end: { code, out, err }. */
const run = (program, args, { cwd = top, env = bare, input = '', started } = {}) => new Promise((resolve, reject) => {
  const p = spawn(program, args, { cwd, env }); let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; }); p.on('error', reject); p.on('close', (code, signal) => resolve({ code: code ?? signal, out, err })); p.stdin.on('error', () => {}); p.stdin.end(input); started?.(p);
});
const mounted = [];
const parts = [], part = (title, fn) => parts.push({ title, fn });
const ops = path.join(root, 'docs/ai/examples/gradient-descent/ops.json');
assert.throws(() => execFileSync('/bin/sh', ['-c', 'command -v node'], { env: bare }), 'this computer has a Node.js in /usr/bin: the test would prove nothing');

part('the same answers as from the source', async () => {
  // Both do the same in folders of their own. What is made by chance or by the clock is numbered in the order it appears.
  const sides = [{ dir: 'source', call: (args, o) => run(process.execPath, [path.join(root, 'cli/mslides.mjs'), ...args], { ...o, env: process.env }) }, { dir: 'embedded', call: (args, o) => run(commandIn(app), args, o) }];
  const results = await Promise.all(sides.map(async ({ dir, call }) => {
    const cwd = path.join(top, dir), ids = new Map(), answers = []; fs.mkdirSync(cwd); fs.cpSync(path.dirname(ops), path.join(cwd, 'example'), { recursive: true });
    const same = (text) => text.replaceAll(cwd, '<folder>').replace(/\b\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<now>').replace(/(?<=base |now )[0-9a-f]{10}|\b[0-9a-f]{12,64}\b|sub-[\w-]{10}(?=["-])|(?<="|#slide-)[\w-]{10}(?=\\?")/g, (id) => { if (!ids.has(id)) ids.set(id, `<${ids.size}>`); return ids.get(id); });
    const ask = async (args, input) => { const r = await call(args, { cwd, input }); answers.push({ args: args.join(' '), code: r.code, out: same(r.out), err: same(r.err) }); return r; };
    for (const t of ['guide', 'format', 'layouts', 'publishing']) await ask(['docs', t]);
    for (const args of [['help'], ['docs'], ['layouts'], ['layouts', '--json'], ['schema']]) await ask(args);
    assert.equal((await ask(['new', 'example/ops.json', '--out', 'a.mslides', '--json'])).code, 0);
    for (const args of [['outline', 'a.mslides', '--json'], ['show', 'a.mslides', '1', '2', '3', '--full', '--json'], ['validate', 'a.mslides', '--info', '--json'], ['render', 'a.mslides', '--out', 'pictures', '--sheet', '--json']]) await ask(args);
    const { slides } = JSON.parse((await call(['show', 'a.mslides', '2', '--json'], { cwd })).out), edit = JSON.stringify({ base: { [slides[0].slide]: slides[0].base }, ops: [{ op: 'setNotes', slide: slides[0].slide, notes: '메모 — notes' }] });
    for (const where of [[], ['--in-place']]) assert.equal((await ask(['apply', 'a.mslides', '-', ...where, '--json'], edit)).code, 0); await ask(['apply', 'a.mslides', '-', '--in-place', '--json'], edit.replace('메모', '다른 메모'));
    // mistakes: the same words, the same exit code
    fs.writeFileSync(path.join(cwd, 'broken.mslides'), '{"format":'); fs.writeFileSync(path.join(cwd, 'bad.json'), '{"ops":[{"op":"addSlide","layout":"nope"},{"op":"fly"}]}'); fs.writeFileSync(path.join(cwd, 'a.mslides.lock'), String(process.pid));
    await ask(['apply', 'a.mslides', '-', '--in-place', '--no-base', '--json'], JSON.stringify({ ops: [{ op: 'setNotes', slide: slides[0].slide, notes: 'x' }] })); fs.rmSync(path.join(cwd, 'a.mslides.lock'));
    for (const args of [[], ['fly'], ['outline'], ['outline', 'none.mslides', '--json'], ['outline', 'broken.mslides', '--json'], ['new', 'bad.json', '--out', 'b.mslides', '--json'], ['new', 'example/ops.json', '--out', 'a.mslides', '--json'], ['render', 'a.mslides', '99', '--out', 'p', '--json'], ['show', 'a.mslides', 'nobody', '--json'], ['publish', 'a.mslides', '--json'], ['validate', 'a.mslides', '--what']]) await ask(args);
    // the archive
    for (const args of [['site', 'init', 'site', '--title', '발표'], ['publish', 'a.mslides', '--site', 'site', '--category', 'Talk', '--date', '2026-12', '--json'], ['site', 'list', '--site', 'site', '--json'], ['site', 'push', '--site', 'site', '--json'], ['unpublish', 'gradient-descent', '--site', 'site', '--json']]) await ask(args);
    return { answers, pictures: fs.readdirSync(path.join(cwd, 'pictures')).sort(), files: fs.readdirSync(cwd).sort(), deck: same(fs.readFileSync(path.join(cwd, 'a.mslides'), 'utf8')) };
  }));
  const [a, b] = results; a.answers.forEach((x, i) => assert.deepEqual(b.answers[i], x, x.args || '(nothing)')); assert.deepEqual(b.pictures, a.pictures); assert.deepEqual(b.files, a.files); assert.equal(b.deck, a.deck);
  // Chromium does not draw every edge exactly alike each time. Measured on a CI machine (2027-01-01) with 340 pictures: 5 of 171 from the
  // source and 5 of 170 from the app were uneven, in the same two ways: up to 0.013 % of the values, by at most 57 of 255.
  let uneven = 0; for (const f of a.pictures) { const d = difference(...sides.map(({ dir }) => path.join(top, dir, 'pictures', f))); if (d.values) uneven++; assert.ok(d.values === 0 || (d.share < 0.0002 && d.most <= 64), `${f}: ${JSON.stringify(d)}`); }
  assert.ok(difference(...['001.png', '002.png'].map((f) => path.join(top, 'source/pictures', f))).share > 0.005, 'other slides are noticed');
  assert.ok(a.answers.some((x) => x.out.includes('"locked"')) && a.answers.some((x) => x.out.includes('changed-since-read')) && a.answers.filter((x) => x.code === 1).length > 8, 'the mistakes were made');
  return `${a.answers.length} calls, ${a.pictures.length} pictures, ${uneven} of them with the unevenness of Chromium`;
});

/** Makes and draws a deck with this command. */
async function works(command, cwd, env = bare) {
  const deck = path.join(cwd, `새 발표 ${Math.random().toString(36).slice(2, 6)}.mslides`), pictures = `${deck} pictures`;
  for (const args of [['new', ops, '--out', deck, '--json'], ['render', deck, '1', '--out', pictures, '--json']]) { const r = await run(command, args, { cwd, env }); assert.equal(r.code, 0, `${command} ${args[0]}: ${r.code} ${r.out}${r.err}`); assert.ok(JSON.parse(r.out).ok); }
  assert.ok(fs.readdirSync(pictures).length); return deck;
}
part('in other places', async () => {
  const seal = () => execFileSync('codesign', ['--verify', '--deep', '--strict', moved], { stdio: 'pipe' });
  const folder = path.join(top, '새 폴더 (1) & "more"'), moved = path.join(folder, path.basename(app)), work = path.join(top, 'work'), links = path.join(top, 'links'); for (const d of [folder, work, links]) fs.mkdirSync(d);
  execFileSync('ditto', [app, moved]); await works(commandIn(moved), work); seal();
  fs.symlinkSync(commandIn(moved), path.join(links, 'mslides')); fs.symlinkSync('mslides', path.join(links, 'ms')); await works(path.join(links, 'ms'), work);
  { const r = await run('/bin/sh', ['-c', 'mslides layouts'], { env: { ...bare, PATH: `${links}:/usr/bin:/bin` } }); assert.equal(r.code, 0, 'found in the PATH'); }
  // settings of a developer do not reach it
  await works(commandIn(moved), work, { ...bare, NODE_OPTIONS: '--require /nowhere.js', MSLIDES_ELECTRON: '/nowhere', ELECTRON_RUN_AS_NODE: '1' });
  // the app is moved: the link leads nowhere, the command at the new place works; a copy of the small file alone says what is wrong
  const again = path.join(top, 'moved.app'); fs.renameSync(moved, again); await assert.rejects(run(path.join(links, 'ms'), ['help']), { code: 'ENOENT' }); await works(commandIn(again), work); fs.renameSync(again, moved);
  fs.copyFileSync(commandIn(moved), path.join(links, 'copied')); { const r = await run(path.join(links, 'copied'), ['help']); assert.equal(r.code, 1); assert.match(r.err, /do not copy this file, link to it/); }
  // nobody may write into the bundle
  execFileSync('chmod', ['-R', 'a-w', moved]); try { await works(commandIn(moved), work); } finally { execFileSync('chmod', ['-R', 'u+w', moved]); } seal();
  return 'spaces and other letters, links, the PATH, moved, write-protected';
});
if (dmg) part('from the disk image', async () => {
  const at = path.join(top, 'image'), work = path.join(top, 'image-work'); fs.mkdirSync(at); fs.mkdirSync(work); execFileSync('hdiutil', ['attach', '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', at, dmg], { stdio: 'pipe' }); mounted.push(at);
  assert.throws(() => fs.writeFileSync(path.join(at, 'x'), ''), 'read-only'); await works(commandIn(path.join(at, path.basename(app))), work);
});
part('without the internet', async () => {
  const lib = path.join(top, 'offline.dylib'), log = path.join(top, 'offline.log'), src = path.join(top, 'offline.c');
  // Every connection to another computer is refused, in the command, the engine and all of its helpers.
  fs.writeFileSync(src, `#include <errno.h>\n#include <fcntl.h>\n#include <stdlib.h>\n#include <sys/socket.h>\n#include <unistd.h>
static int no(const struct sockaddr *a) { if (!a || (a->sa_family != AF_INET && a->sa_family != AF_INET6)) return 0; int f = open(getenv("OFFLINE_LOG"), O_WRONLY | O_APPEND | O_CREAT, 0644); if (f >= 0) { write(f, "tried\\n", 6); close(f); } errno = ENETUNREACH; return 1; }
static int my_connect(int s, const struct sockaddr *a, socklen_t l) { return no(a) ? -1 : connect(s, a, l); }
static ssize_t my_sendto(int s, const void *b, size_t n, int f, const struct sockaddr *a, socklen_t l) { return no(a) ? -1 : sendto(s, b, n, f, a, l); }
__attribute__((used, section("__DATA,__interpose"))) static struct { const void *a, *b; } t[] = { { my_connect, connect }, { my_sendto, sendto } };\n`);
  execFileSync('/usr/bin/clang', ['-dynamiclib', '-arch', 'arm64', '-o', lib, src], { stdio: 'pipe' });
  const env = { ...bare, DYLD_INSERT_LIBRARIES: lib, OFFLINE_LOG: log, ELECTRON_RUN_AS_NODE: '1' }, engine = engineIn(app), main = path.join(path.dirname(engine), '../Resources/mslides/mslides.mjs'), work = path.join(top, 'offline'); fs.mkdirSync(work);
  const control = await run(engine, ['-e', `require('net').connect(${9}, '127.0.0.1').on('error', (e) => { console.log(e.code); })`], { env }); assert.equal(control.out.trim(), 'ENETUNREACH', 'connections really are refused'); assert.ok(fs.existsSync(log)); fs.rmSync(log);
  for (const args of [['new', ops, '--out', 'a.mslides'], ['render', 'a.mslides', '--out', 'p'], ['validate', 'a.mslides'], ['site', 'init', 's'], ['publish', 'a.mslides', '--site', 's', '--category', 'Talk', '--date', '2026-12']]) { const r = await run(engine, [main, ...args], { cwd: work, env }); assert.equal(r.code, 0, `${args[0]}: ${r.out}${r.err}`); }
  return `${fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').length : 0} attempts to connect`;
});
part('the engine by itself', async () => {
  const engine = engineIn(app), t = Date.now(); assert.equal((await run(engine, [`--user-data-dir=${path.join(top, 'none')}`])).code, 0); assert.ok(Date.now() - t < 10000, 'opened without a job it ends');
  // it is killed in the middle: a clear answer, the deck stays, nothing is left
  const work = path.join(top, 'killed'), tmp = path.join(work, 'tmp'); fs.mkdirSync(tmp, { recursive: true }); const deck = await works(commandIn(app), work), was = hash(deck), env = { ...bare, TMPDIR: tmp }; let p;
  const answer = run(commandIn(app), ['apply', deck, '-', '--in-place', '--json'], { cwd: work, env, input: '{"ops":[{"op":"addSlide","layout":"title","areas":{"title":"x"}}]}', started: (c) => { p = c; } });
  let child; for (let i = 0; i < 400 && !child; i++) { child = Number(execFileSync('/bin/sh', ['-c', `pgrep -P ${p.pid} || true`], { encoding: 'utf8' })); await pause(5); } assert.ok(child, 'the engine was seen'); process.kill(child, 'SIGKILL');
  const r = await answer; assert.equal(r.code, 1); assert.equal(JSON.parse(r.out).errors[0].code, 'engine-failed'); assert.equal(hash(deck), was); assert.deepEqual(fs.readdirSync(tmp), []);
});
part('the editor and the engine do not need each other', async () => {
  const work = path.join(top, 'both'); fs.mkdirSync(work);
  const editor = spawn(path.join(app, 'Contents/MacOS', name), [`--user-data-dir=${path.join(top, 'editor')}`], { env: { ...process.env, MATHSLIDES_TEST_HIDDEN: '1' }, stdio: 'ignore' }); await pause(2500);
  const jobs = [works(commandIn(app), work), works(commandIn(app), work), works(commandIn(app), work)]; await jobs[0]; assert.equal(editor.exitCode, null, 'the editor runs on'); await Promise.all(jobs);
  const last = works(commandIn(app), work); await pause(150); editor.kill('SIGKILL'); await last;
});

let bad = 0; const lanes = [[], [], []]; parts.forEach((p, i) => lanes[i % 3].push(p));
await Promise.all(lanes.map(async (lane) => { for (const { title, fn } of lane) { const t = Date.now(); try { const more = await fn(); console.log(`PASS ${title} (${((Date.now() - t) / 1000).toFixed(0)} s)${more ? `: ${more}` : ''}`); } catch (e) { bad++; console.log(`FAIL ${title}\n${e.stack}`); } } }));
for (const m of mounted) execFileSync('hdiutil', ['detach', m, '-force'], { stdio: 'pipe' });
if (bad) process.exit(1);
console.log('PASS the command inside of the app');
