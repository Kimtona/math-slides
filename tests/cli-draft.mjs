/** Drafts of a publication: what was seen is what is confirmed, and until then the archive does not change, whatever happens. */
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { listDrafts } from '../cli/lib/draft.mjs';
import { listFiles, openSite, versionOf } from '../cli/lib/site.mjs';
import { mslides, mslidesEnv } from './cli-command.mjs';
import { doc, p, png, t, testDeck, text } from './site-deck.mjs';
import { makeTempDir } from './tmp-utils.mjs';

const exec = promisify(execFile), dir = fs.realpathSync(makeTempDir('mathslides-cli-draft-')), at = (...f) => path.join(dir, ...f), site = at('site');
const cli = (...args) => new Promise((resolve) => { execFile(...mslides(...args, '--json'), { cwd: dir, maxBuffer: 1 << 28, env: mslidesEnv({ MSLIDES_SITE: site }) }, (e, out) => resolve({ exit: e?.code ?? 0, ...JSON.parse(out) })); });
const good = async (...a) => { const r = await cli(...a); assert.equal(r.ok, true, `${a.join(' ')}: ${JSON.stringify(r.errors)}`); return r; };
const hash = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
/** Every byte of the archive itself, without the private folder. */
const state = (s = site) => JSON.stringify(['data', 'public'].flatMap((half) => listFiles(path.join(s, half)).map((f) => [half, f, hash(path.join(s, half, f))])));
const refused = async (code, ...a) => { const was = state(), r = await cli(...a); assert.equal(r.errors?.[0].code, code, `${a.join(' ')}: ${JSON.stringify(r)}`); assert.ok(r.errors.every((e) => e.message && e.fix)); assert.equal(state(), was, 'a refused command changes nothing'); return r.errors; };
const save = (name, x) => { fs.writeFileSync(at(name), JSON.stringify(x)); return name; }, load = (name) => JSON.parse(fs.readFileSync(at(name), 'utf8'));
const small = (id, title, ...more) => ({ format: 'mathslides', version: 1, deck: { version: 1, id, title, slides: [{ id: 'a', background: '#ffffff', notes: 'n', elements: [text('title', 80, 60, 900, doc(p(t(title)))), ...more] }, { id: 'b', background: '#ffffff', notes: '', elements: [text('body', 80, 60, 900, doc(p(t('second'))))] }] }, assets: {} });
const meta = ['--category', 'Talk', '--date', '2026-01'];

save('one.mslides', small('deck-one', 'First talk')); save('two.mslides', small('deck-two', 'Second talk')); save('all.mslides', testDeck());
await good('site', 'init', 'site'); await good('publish', 'one.mslides', ...meta); await good('publish', 'two.mslides', ...meta);

// ---------- a draft leaves the archive alone; preview, confirmation and archive are the same bytes ----------
{
  let was = state();
  save('one.mslides', small('deck-one', 'First talk', text('more', 80, 200, 900, doc(p(t('new line'))))));
  const made = await good('publish', 'one.mslides', '--draft'), v = made.draft.version;
  assert.equal(state(), was); assert.deepEqual([made.updated, made.changed, made.online], [true, { added: 0, changed: 1, removed: 0 }, false]); assert.ok(made.page.includes(`.mslides/drafts/${v}/public/first-talk/`)); assert.match(v, /^[0-9a-f]{10}$/);
  const seen = spawn(...mslides('site', 'draft', 'preview', '--port', '0', '--json'), { cwd: dir, env: mslidesEnv({ MSLIDES_SITE: site }) });
  const shown = await new Promise((r) => { let out = ''; seen.stdout.on('data', (d) => { out += d; try { r(JSON.parse(out)); } catch { /* more comes */ } }); });
  const before = Object.fromEntries(await Promise.all(listFiles(path.join(site, '.mslides/drafts', v, 'public')).map(async (f) => [f, createHash('sha256').update(Buffer.from(await (await fetch(shown.url + f)).arrayBuffer())).digest('hex')])));
  seen.kill(); assert.equal(shown.version, v); assert.ok(shown.page.endsWith('/first-talk/'));
  await refused('no-draft', 'site', 'draft', 'confirm', '0000000000'); await refused('usage', 'site', 'draft', 'confirm');
  const done = await good('site', 'draft', 'confirm', v); assert.deepEqual([done.already, done.online], [false, false]);
  assert.deepEqual(Object.fromEntries(listFiles(path.join(site, 'public')).map((f) => [f, hash(path.join(site, 'public', f))])), before, 'every file that was seen in the preview, and no other'); assert.equal(versionOf(openSite(site).files), v);
  assert.deepEqual((await good('site', 'draft')).drafts, []); await refused('no-draft', 'site', 'draft', 'confirm', v);

  // the same as without a draft; only the time differs
  const plain = at('plain'); await good('site', 'init', 'plain'); for (const f of ['one', 'two']) await good('publish', `${f}.mslides`, ...meta, '--site', plain);
  const pages = (s) => listFiles(path.join(s, 'public')).filter((f) => f !== 'site.json').map((f) => [f, hash(path.join(s, 'public', f))]); assert.deepEqual(pages(site), pages(plain));

  // take a deck out, as a draft: cancel, then really
  was = state(); const out = await good('unpublish', 'second-talk', '--draft'); assert.equal(state(), was); assert.deepEqual((await good('site', 'draft', 'discard')).discarded, [out.draft.version]); assert.equal(state(), was); assert.deepEqual(fs.readdirSync(path.join(site, '.mslides')), ['.gitignore']);
  const again = await good('unpublish', 'second-talk', '--draft'); assert.equal(again.draft.version, out.draft.version, 'the same change is the same version'); await good('site', 'draft', 'confirm', again.draft.version); assert.deepEqual((await good('site', 'list')).retired, ['second-talk']);
  await good('publish', 'two.mslides', ...meta);
  await refused('local-path', 'publish', save('path.mslides', small('deck-path', 'Paths', text('x', 80, 200, 900, doc(p(t('/Users/someone/x')))))), ...meta, '--draft'); assert.deepEqual((await good('site', 'draft')).drafts, [], 'what must not go out is no draft either');
}

// ---------- something changes between the preview and the confirmation ----------
{
  const change = (f) => { const d = load('one.mslides'); f(d); save('one.mslides', d); };
  let v = (await good('publish', 'one.mslides', '--event', 'x', '--draft')).draft.version;
  change((d) => { d.deck.slides[0].notes = 'only for me'; }); await good('site', 'draft', 'confirm', v); // speaker notes are not published
  v = (await good('publish', 'one.mslides', '--event', 'y', '--draft')).draft.version; change((d) => { d.deck.slides[1].elements[0].doc.content[0].content[0].text = 'edited later'; }); await refused('deck-changed', 'site', 'draft', 'confirm', v);
  fs.renameSync(at('one.mslides'), at('moved.mslides')); await refused('deck-changed', 'site', 'draft', 'confirm', v); fs.renameSync(at('moved.mslides'), at('one.mslides'));
  v = (await good('publish', 'one.mslides', '--event', 'y', '--draft')).draft.version; await good('site', 'set', '--intro', 'changed meanwhile'); await refused('archive-changed', 'site', 'draft', 'confirm', v); assert.equal((await good('site', 'draft', 'show', v)).draft.stale, true);
  v = (await good('publish', 'one.mslides', '--event', 'y', '--draft')).draft.version; assert.equal((await good('site', 'draft')).drafts.length, 1, 'a draft that is out of date goes when a new one is made');
  // somebody touches the files of the draft: pages, a file more, the private half, a link to somewhere else
  const folder = path.join(site, '.mslides/drafts', v), index = path.join(folder, 'public/index.html'), body = fs.readFileSync(index), list = path.join(folder, 'data/archive.json'), data = fs.readFileSync(list);
  fs.appendFileSync(index, '<!-- -->'); await refused('draft-changed', 'site', 'draft', 'confirm', v); await refused('draft-changed', 'site', 'draft', 'preview', v); fs.writeFileSync(index, body);
  fs.writeFileSync(path.join(folder, 'public/more.txt'), 'x'); await refused('draft-changed', 'site', 'draft', 'confirm', v); fs.rmSync(path.join(folder, 'public/more.txt'));
  fs.writeFileSync(list, data.toString().replace('changed meanwhile', 'other')); await refused('draft-changed', 'site', 'draft', 'confirm', v); fs.writeFileSync(list, data);
  // two drafts at the same time: the second one is refused after the first was confirmed
  const w = (await good('unpublish', 'second-talk', '--draft')).draft.version; await refused('no-draft', 'site', 'draft', 'show'); await good('site', 'draft', 'confirm', v); await refused('archive-changed', 'site', 'draft', 'confirm', w); await good('site', 'draft', 'discard', w);
}

// ---------- it stays on this computer ----------
{
  await good('publish', 'one.mslides', '--event', 'z', '--draft'); const own = path.join(site, '.mslides');
  assert.equal(fs.statSync(own).mode & 0o777, 0o700); assert.ok(!fs.readdirSync(site).includes('drafts'));
  // the whole archive put under git by hand: nothing of the private folder gets into it
  const git = (...a) => exec('git', a, { cwd: site }); await git('init', '-q'); await git('add', '-A'); const { stdout } = await git('ls-files'); assert.ok(stdout.includes('public/index.html')); assert.ok(!stdout.includes('.mslides')); fs.rmSync(path.join(site, '.git'), { recursive: true });
  // and a file that is no web page is not sent, even if it is in the list of the archive
  await good('site', 'draft', 'discard'); const { checkPublic } = await import('../cli/lib/site.mjs'), s = openSite(site), odd = path.join(site, 'public/upload.json'); fs.writeFileSync(odd, '{}'); assert.throws(() => checkPublic(site, { files: { ...s.files, 'upload.json': hash(odd) } }), { code: 'not-public' }); fs.rmSync(odd);
  const page = path.join(site, 'public/index.html'), real = at('elsewhere.html'); fs.renameSync(page, real); fs.symlinkSync(real, page); assert.throws(() => checkPublic(site, s), { code: 'not-public' }, 'a link is not followed'); fs.rmSync(page); fs.renameSync(real, page); checkPublic(site, s);
}

// ---------- has a deck changed since it was published? Only what visitors see counts ----------
{
  const photo = (c) => `data:image/png;base64,${png(40, 40, (x) => (x < 20 ? [9, 99, 199] : c)).toString('base64')}`, deck = () => { const d = small('deck-state', 'State', { id: 'pic', type: 'image', assetId: 'ph', x: 700, y: 300, w: 100, h: 200, crop: { x: 0, y: 0, w: 0.5, h: 1 } }, text('off', 2000, 60, 300, doc(p(t('beside the slide'))))); d.assets.ph = { id: 'ph', mime: 'image/png', width: 40, height: 40, dataUrl: photo([1, 2, 3]) }; return d; };
  const now = async (f) => { const d = deck(); f?.(d); save('state.mslides', d); return (await good('status', 'state.mslides')).state; };
  assert.equal(await now(), 'not-published'); await good('publish', 'state.mslides', ...meta); const first = await good('status', 'state.mslides'); assert.deepEqual([first.state, first.stage, first.slug], ['current', 'confirmed', 'state']);
  const same = { notes: (d) => { d.deck.slides[0].notes = 'other'; }, 'an unused picture': (d) => { d.assets.zz = { ...d.assets.ph, id: 'zz' }; }, 'a measured height': (d) => { d.deck.slides[0].elements[0].h = 77; }, 'an element beside the slide': (d) => { d.deck.slides[0].elements[2].doc.content[0].content[0].text = 'moved'; }, 'the hidden part of a picture': (d) => { d.assets.ph.dataUrl = photo([200, 0, 0]); }, 'the order in the file': (d) => { d.deck = Object.fromEntries(Object.entries(d.deck).reverse()); } };
  const other = { text: (d) => { d.deck.slides[1].elements[0].doc.content[0].content[0].text = 'x'; }, title: (d) => { d.deck.title = 'Other'; }, place: (d) => { d.deck.slides[0].elements[0].x += 5; }, background: (d) => { d.deck.slides[1].background = '#eeeeee'; }, 'the visible part of a picture': (d) => { d.deck.slides[0].elements[1].crop.x = 0.5; }, order: (d) => { d.deck.slides.reverse(); }, 'one slide less': (d) => { d.deck.slides.pop(); } };
  for (const [name, f] of Object.entries(same)) assert.equal(await now(f), 'current', name);
  for (const [name, f] of Object.entries(other)) assert.equal(await now(f), 'changed', name);
  // published by an older mslides: no memory of the deck, but the slides themselves are there
  const list = path.join(site, 'data/archive.json'), kept = fs.readFileSync(list, 'utf8'), old = JSON.parse(kept); for (const d of old.decks) delete d.content; fs.writeFileSync(list, JSON.stringify(old));
  assert.equal(await now(), 'current'); assert.equal(await now(other.text), 'unknown', 'an older version may have drawn it differently'); fs.writeFileSync(list, kept);
  const copy = deck(); copy.deck.id = 'a-copy'; save('copy.mslides', copy); const c = await good('status', 'copy.mslides'); assert.deepEqual([c.state, c.similar], ['not-published', 'state']); save('state.mslides', deck());
}

// ---------- stopped at every single step ----------
const steps = async (...a) => { const r = await exec(process.execPath, [path.join(import.meta.dirname, 'site-steps.mjs'), ...a.map(String)]).catch((e) => e); return r.stdout ? JSON.parse(r.stdout) : { killed: r.signal }; };
const clone = (name) => { const to = at(name); fs.cpSync(site, to, { recursive: true, mode: fs.constants.COPYFILE_FICLONE }); return to; };
const pool = async (jobs, work) => { const q = [...jobs]; await Promise.all(Array.from({ length: 4 }, async () => { while (q.length) await work(q.shift()); })); };
await good('site', 'draft', 'discard');
const before = state(), tally = {}, count = (k) => { tally[k] = (tally[k] ?? 0) + 1; };
{
  const trial = clone('trial'), made = await steps('draft', trial, 0, 'none'), version = listDrafts(trial)[0].version, ready = clone('ready'); fs.cpSync(path.join(trial, '.mslides'), path.join(ready, '.mslides'), { recursive: true });
  const confirmed = clone('confirmed'); fs.cpSync(path.join(trial, '.mslides'), path.join(confirmed, '.mslides'), { recursive: true }); const whole = await steps('confirm', confirmed, 0, 'none', version), after = state(confirmed);
  assert.ok(made.steps > 20 && whole.steps > 20 && after !== before);
  const jobs = [['draft', made.steps], ['confirm', whole.steps]].flatMap(([what, n]) => ['kill', 'full'].flatMap((how) => Array.from({ length: n }, (_, i) => [what, how, i + 1])));
  await pool(jobs, async ([what, how, n]) => {
    const name = `${what}-${how}-${n}`, s = at(name); fs.cpSync(what === 'draft' ? site : ready, s, { recursive: true, mode: fs.constants.COPYFILE_FICLONE });
    const r = await steps(what, s, n, how, version); if (how === 'kill') assert.equal(r.killed, 'SIGKILL', name); else if (!r.ok) assert.ok(['cannot-write', 'interrupted'].includes(r.errors[0].code), `${name}: ${JSON.stringify(r.errors)}`);
    if (what === 'draft') assert.equal(state(s), before, `${name}: a draft never touches the archive`);
    openSite(s); // what the next command does first
    const end = state(s); assert.ok(end === before || (what === 'confirm' && end === after), `${name}: the old archive or the new one, never a mixture`);
    if (!r.killed && !r.ok && r.errors[0].code === 'cannot-write') assert.equal(end, before, `${name}: "nothing was changed" is true`); if (r.ok && what === 'confirm') assert.equal(end, after);
    // and it goes on from there
    if (what === 'draft') { const again = await steps('draft', s, 0, 'none'); assert.equal(again.ok, true, name); assert.deepEqual(fs.readdirSync(path.join(s, '.mslides/drafts')), [version], `${name}: nothing half-made stays`); }
    const last = end === after && !fs.existsSync(path.join(s, '.mslides/drafts', version, 'draft.json')) ? { ok: true } : await steps('confirm', s, 0, 'none', version); assert.equal(last.ok, true, `${name}: ${JSON.stringify(last)}`); assert.equal(state(s), after); assert.deepEqual(fs.readdirSync(s).filter((f) => !['data', 'public', '.mslides'].includes(f) && !/^archive\.lock(\.lock)?\.\d+-\w+$/.test(f)), [], name); // a lock that was not yet one (electron/fileLock.cjs) is in nobody's way
    count(`${what} ${how}: ${end === before ? 'old' : 'new'}`); fs.rmSync(s, { recursive: true });
  });
}

// ---------- the whole command, killed while it makes a draft, and a disk that is really full ----------
await pool([150, 400, 700, 1000, 1300, 1600], async (ms) => {
  const s = clone(`late-${ms}`), c = spawn(...mslides('publish', 'one.mslides', '--event', 'k', '--draft'), { cwd: dir, env: mslidesEnv({ MSLIDES_SITE: s }), stdio: 'ignore' }), end = new Promise((r) => { c.on('close', r); });
  await Promise.race([end, new Promise((r) => { setTimeout(r, ms); })]); c.kill('SIGKILL'); await end; assert.equal(state(s), before); await good('publish', 'one.mslides', '--event', 'k', '--draft', '--site', s); assert.equal(state(s), before);
});
if (process.platform === 'darwin') {
  const image = at('small.dmg'), disk = at('disk'); await exec('hdiutil', ['create', '-quiet', '-size', '12m', '-fs', 'HFS+', '-volname', 'mslides-draft', image]); const device = (await exec('hdiutil', ['attach', '-nobrowse', '-mountpoint', disk, image])).stdout.match(/\/dev\/disk\d+/)[0];
  try {
    const s = path.join(disk, 'site'); fs.cpSync(site, s, { recursive: true }); const v = (await good('publish', 'one.mslides', '--event', 'full', '--draft', '--site', s)).draft.version, fill = path.join(disk, 'fill'), fd = fs.openSync(fill, 'w');
    for (const size of [1 << 20, 1 << 14, 1 << 10]) try { for (;;) fs.writeSync(fd, Buffer.alloc(size)); } catch (e) { assert.equal(e.code, 'ENOSPC'); } fs.closeSync(fd);
    for (const a of [['site', 'draft', 'confirm', v], ['unpublish', 'second-talk', '--draft'], ['publish', 'one.mslides', '--event', 'more', '--draft']]) { const r = await cli(...a, '--site', s); assert.equal(r.errors?.[0].code, 'cannot-write', `${a.join(' ')}: ${JSON.stringify(r)}`); assert.match(r.errors[0].message, /full/); assert.equal(state(s), before); }
    fs.rmSync(fill); await good('site', 'draft', 'confirm', v, '--site', s); assert.notEqual(state(s), before);
  } finally { await exec('hdiutil', ['detach', '-force', device]); }
}
console.log(`PASS drafts: same bytes, changes in between, private, what counts as changed, stopped at every step (${Object.entries(tally).map(([k, n]) => `${k} ${n}`).join(', ')})`);
