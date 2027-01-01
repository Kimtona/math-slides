/** What the publishing window of the app needs from `mslides`: which slides differ, a look at what must not go out, decisions one by one, and copies. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { inspect } from '../cli/lib/privacy.mjs';
import { compareSlides, listFiles } from '../cli/lib/site.mjs';
import { mslides, mslidesEnv } from './cli-command.mjs';
import { doc, p, t, text } from './site-deck.mjs';
import { makeTempDir } from './tmp-utils.mjs';

// ---------- which slides differ ----------
{
  const page = (id, n, of, body = id, link) => ({ id, title: id, html: `<div class="sheet"><p>${body}</p>${link ? `<a href="#${link}">x</a>` : ''}<div class="footer-num" style="color: red;">${n}/${of}</div></div>` });
  const old = [page('a', 1, 4, 'a', 4), page('b', 2, 4), page('c', 3, 4), page('d', 4, 4)], kinds = (now) => compareSlides(old, now).map((c) => `${c.kind} ${c.slide} ${c.n}`);
  assert.deepEqual(kinds(old), []);
  assert.deepEqual(kinds([page('a', 1, 5, 'a', 5), page('new', 2, 5), page('b', 3, 5), page('c', 4, 5), page('d', 5, 5)]), ['added new 2'], 'other numbers, also in links to slides, are no change');
  assert.deepEqual(kinds([page('a', 1, 4, 'a', 3), page('b', 2, 4), page('c', 3, 4), page('d', 4, 4)]), ['changed a 1'], 'a link that leads to another slide is one');
  assert.deepEqual(kinds([page('d', 1, 4), page('a', 2, 4, 'a', 1), page('b', 3, 4, '4/16 in the text'), page('c', 4, 4)]), ['moved d 1', 'changed b 3']);
  assert.deepEqual(kinds([page('a', 1, 3, 'a', 3), page('c', 2, 3), page('d', 3, 3)]), ['removed b 2']);
}
// ---------- every finding is one of its own ----------
{
  const long = `/Users/someone/${'folder/'.repeat(12)}`, slide = (id, s) => ({ id, title: '', text: s, html: '', links: [] }), look = (...s) => inspect({ slides: s.map(([id, x]) => slide(id, x)), meta: { title: 'T' } });
  const two = look(['a', `${long}one ${long}two`]); assert.equal(two.length, 2, 'two paths that begin alike are two findings'); assert.equal(two[0].message, two[1].message); assert.notEqual(two[0].id, two[1].id);
  assert.equal(look(['x', 'hi'], ['a', `${long}one`])[0].id, two[0].id, 'the same finding keeps its id when slides are added before it'); assert.notEqual(look(['b', `${long}one`])[0].id, two[0].id);
  const key = `ghp_${'x1'.repeat(15)}`; assert.ok(!JSON.stringify(look(['a', key])).includes(key), 'a secret is not repeated');
}

const dir = fs.realpathSync(makeTempDir('mathslides-cli-preview-')), at = (...f) => path.join(dir, ...f), site = at('site'), drawn = at('drawn');
const cli = (args, env = {}) => new Promise((resolve) => { execFile(...mslides(...args, '--json'), { cwd: dir, maxBuffer: 1 << 28, env: mslidesEnv({ MSLIDES_SITE: site, ...env }) }, (e, out) => resolve(JSON.parse(out))); });
const good = async (args, env) => { const r = await cli(args, env); assert.equal(r.ok, true, `${args.join(' ')}: ${JSON.stringify(r.errors)}`); return r; }, refused = async (code, args) => { const r = await cli(args); assert.equal(r.errors?.[0].code, code, `${args.join(' ')}: ${JSON.stringify(r)}`); return r.errors; };
const slide = (id, ...words) => ({ id, background: '#ffffff', notes: '', elements: words.map((w, i) => text(`${id}-${i}`, 80, 60 + i * 120, 1000, doc(p(t(w))))) });
const save = (name, slides, title = 'A talk') => { fs.writeFileSync(at(name), JSON.stringify({ format: 'mathslides', version: 1, deck: { version: 1, id: 'deck-a', title, slides } })); return name; };
const meta = ['--category', 'Talk', '--date', '2026-01'];
fs.mkdirSync(drawn); await good(['site', 'init', 'site']);

// ---------- look at it, decide one by one, confirm ----------
const paths = [slide('a', 'Title'), slide('b', 'data in /Users/someone/one'), slide('c', 'data in /Users/someone/two', 'mail a@example.org')];
save('copy.mslides', paths);
await refused('usage', ['publish', 'copy.mslides', ...meta, '--show-blocked']); await refused('usage', ['publish', 'copy.mslides', ...meta, '--source', 'x.mslides']);
await refused('local-path', ['publish', 'copy.mslides', ...meta, '--draft']);
const draft = (...more) => good(['publish', 'copy.mslides', ...meta, '--draft', '--show-blocked', '--source', at('Talk of mine.mslides'), '--drawn', drawn, ...more]);
let r = await draft(); const stops = r.review.filter((f) => f.level === 'stop'); assert.deepEqual(stops.map((f) => [f.code, f.n, f.text]), [['local-path', 2, '“/Users/someone/one”'], ['local-path', 3, '“/Users/someone/two”']]); assert.equal(r.draft.blocked, 2); assert.ok(fs.existsSync(r.draft.page));
assert.match((await refused('blocked', ['site', 'draft', 'confirm', r.draft.version, '--deck', 'copy.mslides']))[0].message, /slide 2/); assert.deepEqual((await good(['site', 'list'])).decks, []);
r = await draft('--allow', stops[0].id); assert.equal(r.draft.blocked, 1); await refused('blocked', ['site', 'draft', 'confirm', r.draft.version, '--deck', 'copy.mslides']);
const code = await good(['publish', 'copy.mslides', ...meta, '--draft', '--allow', 'local-path', '--drawn', drawn]); assert.equal(code.draft.blocked, 0, 'a kind can still be allowed as a whole');
r = await draft('--allow', stops.map((f) => f.id).join()); assert.equal(r.draft.blocked, 0);
// the deck as it is now is given by the app; without it the file of the deck counts, and there is none
await refused('deck-changed', ['site', 'draft', 'confirm', r.draft.version]); save('now.mslides', [...paths.slice(0, 2), slide('c', 'something else')]); await refused('deck-changed', ['site', 'draft', 'confirm', r.draft.version, '--deck', 'now.mslides']);
paths[0].notes = 'only for me'; save('now.mslides', paths); await good(['site', 'draft', 'confirm', r.draft.version, '--deck', 'now.mslides']);
const archive = JSON.parse(fs.readFileSync(path.join(site, 'data/archive.json'), 'utf8')); assert.equal(archive.decks[0].source, at('Talk of mine.mslides'));
for (const f of listFiles(site)) assert.ok(!fs.readFileSync(path.join(site, f)).includes('copy.mslides'), `${f} names the copy`);
for (const f of listFiles(path.join(site, 'public'))) assert.ok(!fs.readFileSync(path.join(site, 'public', f)).includes('Talk of mine'), `${f} names the file`);

// ---------- what an update changes, and other words without drawing the slides again ----------
save('copy.mslides', [paths[0], slide('new', 'One more'), ...paths.slice(1)]); const allowed = ['--allow', stops.map((f) => f.id).join()];
r = await draft(...allowed); assert.deepEqual(r.draft.changes, [{ kind: 'added', slide: 'new', n: 2, title: 'One more' }]); assert.deepEqual([r.changed, r.same], [{ added: 1, changed: 0, removed: 0 }, false]);
if (!process.env.MSLIDES_COMMAND) { const again = await good(['publish', 'copy.mslides', '--draft', '--source', '', '--event', 'A seminar', '--drawn', drawn, ...allowed], { MSLIDES_ELECTRON: '/usr/bin/false' }); assert.ok(fs.readFileSync(again.draft.page, 'utf8').includes('A seminar')); assert.equal((await good(['status', 'copy.mslides', '--drawn', drawn], { MSLIDES_ELECTRON: '/usr/bin/false' })).state, 'changed'); }
save('copy.mslides', paths); r = await draft(...allowed); assert.deepEqual([r.same, r.changes], [true, []]); assert.equal(fs.readdirSync(drawn).length, 1, 'only the last drawing is kept');
save('copy.mslides', paths, 'Another title'); r = await draft(...allowed); assert.deepEqual([r.same, r.changes], [false, []], 'only the title is different');

// ---------- what the app asks when it starts ----------
const list = await good(['site', 'list']); assert.deepEqual([list.decks[0].deckId, list.decks[0].review.filter((f) => f.level === 'allowed').map((f) => f.id), list.upload.state, list.waiting, list.url], ['deck-a', stops.map((f) => f.id), 'no-remote', null, '']);
save('twin.mslides', [slide('z', 'x')]); const twin = JSON.parse(fs.readFileSync(at('twin.mslides'), 'utf8')); twin.deck.id = 'deck-b'; fs.writeFileSync(at('twin.mslides'), JSON.stringify(twin)); assert.equal((await refused('maybe-update', ['publish', 'twin.mslides', ...meta, '--draft']))[0].deck, 'a-talk');
await refused('usage', ['site', 'status', '--local', '--web']); assert.equal((await good(['site', 'status', '--web'])).web.state, 'unchecked'); await refused('usage', ['site', 'draft', 'show', '--deck', 'x']);
console.log('mslides for the publishing window: OK');
