/** Archives as a program sees them: publish, update, unpublish, what is kept private, damage, upload (to a git folder on this computer only). */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { inspect } from '../cli/lib/privacy.mjs';
import { preview } from '../cli/lib/preview.mjs';
import { changeSite, listFiles, openSite } from '../cli/lib/site.mjs';
import { doc, p, png, t, testDeck, text } from './site-deck.mjs';
import { makeTempDir } from './tmp-utils.mjs';

const root = path.join(import.meta.dirname, '..'), dir = makeTempDir('mathslides-cli-site-'), at = (...f) => path.join(dir, ...f), site = at('site'), pub = (...f) => path.join(site, 'public', ...f);
function cli(...args) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(root, 'cli/mslides.mjs'), ...args, '--json'], { cwd: dir, env: { ...process.env, MSLIDES_SITE: site, GIT_AUTHOR_NAME: 'SECRET Person', GIT_AUTHOR_EMAIL: 'SECRET@example.org' } });
    let out = '';
    c.stdout.on('data', (d) => { out += d; }); c.on('close', (exit) => resolve({ exit, ...JSON.parse(out) }));
  });
}
const good = async (...a) => { const r = await cli(...a); assert.equal(r.ok, true, JSON.stringify(r.errors)); return r; };
const refused = async (code, ...a) => { const before = snapshot(), r = await cli(...a); assert.equal(r.exit, 1, a.join(' ')); assert.equal(r.errors[0].code, code, JSON.stringify(r.errors)); assert.ok(r.errors.every((e) => e.message && e.fix)); assert.deepEqual(snapshot(), before, 'a refused command changes nothing'); return r.errors; };
const snapshot = () => (fs.existsSync(site) ? Object.fromEntries(listFiles(site).map((f) => [f, fs.readFileSync(path.join(site, f)).toString('base64').slice(-4000)])) : null);
const save = (name, x) => { fs.writeFileSync(at(name), JSON.stringify(x)); return name; };
const page = (slug) => fs.readFileSync(pub(slug, 'index.html'), 'utf8'), sections = (slug) => page(slug).match(/<section [\s\S]*<\/section>/)[0];
const small = (id, title, ...elements) => ({ format: 'mathslides', version: 1, deck: { version: 1, id, title, slides: [{ id: 'a', background: '#ffffff', notes: '', elements: [text('title', 80, 60, 900, doc(p(t(title)))), ...elements] }, { id: 'b', background: '#ffffff', notes: '', elements: [text('body', 80, 60, 900, doc(p(t('second slide'))))] }] }, assets: {} });

// ---------- the rules for text, without a window ----------
const look = (body, links = []) => inspect({ slides: [{ id: 's', title: '', text: body, html: '', links }], meta: { title: 'T' } }).map((f) => `${f.level}:${f.code}`);
for (const [body, found] of [
  ['see /Users/someone/talk.png', 'stop:local-path'], ['file:///tmp/x', 'stop:local-path'], ['C:\\Users\\someone\\x', 'stop:local-path'], [`ghp_${'a1B2'.repeat(9)}`, 'stop:secret'], ['-----BEGIN RSA PRIVATE KEY-----', 'stop:secret'], ['990101-1234567', 'stop:id-number'],
  ['mail someone@example.org', 'review:email'], ['010-1234-5678', 'review:phone'], ['+82 10-1234-5678', 'review:phone'], ['2021123456', 'review:student-id'],
]) assert.deepEqual(look(body), [found], body);
for (const body of ['x = 3.1415926535', '2017 to 2024', 'https://arxiv.org/abs/1706.03762', 'O(n^2) in 0.12 s', '1920x1080', 'a@b', 'and/or home/page']) assert.deepEqual(look(body), [], body);
for (const [href, found] of [['http://localhost:3000/', 'stop:local-link'], ['http://192.168.0.7/x', 'stop:local-link'], ['../notes.pdf', 'stop:local-link'], ['https://x.org/a?access_token=abc', 'stop:secret'], ['https://me:pw@x.org/', 'stop:secret'], ['https://docs.google.com/document/d/1', 'review:shared-link']]) assert.deepEqual(look('', [href]), [found], href);
assert.deepEqual(look('', ['https://example.org/tokens?page=2', 'mailto:']), []);
assert.ok(!JSON.stringify(inspect({ slides: [{ id: 's', title: '', text: `ghp_${'a1B2'.repeat(9)}`, html: '', links: [] }], meta: {} })).includes('a1B2a1B2'), 'a key is not repeated in the message');

// ---------- making an archive, and what a new deck needs ----------
save('all.mslides', testDeck()); save('one.mslides', small('deck-one', 'First talk'));
const bytes = fs.readFileSync(at('all.mslides'));
await refused('no-site', 'publish', 'one.mslides');
await good('site', 'init', 'site', '--title', 'My slides', '--home', 'https://example.org');
await refused('file-exists', 'site', 'init', 'site'); await refused('usage', 'site', 'set', '--home', 'javascript:alert(1)'); await refused('usage', 'site', 'set', '--remote', 'https://name:password@example.org/x.git');
await refused('needs-category', 'publish', 'one.mslides', '--date', '2026-01'); await refused('needs-date', 'publish', 'one.mslides', '--category', 'Talk'); await refused('needs-date', 'publish', 'one.mslides', '--category', 'Talk', '--date', '2026-02-30');
await refused('bad-slug', 'publish', 'one.mslides', '--category', 'Talk', '--date', '2026-01', '--slug', '../x'); await refused('bad-slug', 'publish', 'one.mslides', '--category', 'Talk', '--date', '2026-01', '--slug', 'assets');

const all = await good('publish', 'all.mslides', '--slug', 'all', '--category', 'talk', '--date', '2025-05', '--tags', 'b, a ,b', '--event', 'A <b>seminar</b>', '--abstract', 'What "it" is.');
assert.equal(all.updated, false); assert.equal(all.online, false); assert.deepEqual(all.review.map((r) => r.code), ['email']); assert.deepEqual(all.leftOut, { offSlide: 2, croppedPictures: 2 });
const one = await good('publish', 'one.mslides', '--category', 'Lecture', '--date', '2026-01-09');
assert.equal(one.slug, 'first-talk'); assert.deepEqual(one.review, []);
assert.ok(fs.readFileSync(at('all.mslides')).equals(bytes), 'the deck of the user is only read');

// ---------- nothing private is in what visitors get ----------
const everything = () => listFiles(pub()).map((f) => [f, fs.readFileSync(pub(f)).toString('latin1')]);
for (const [f, body] of everything()) for (const word of ['SECRET', 'deck-everything', 'deck-one', dir, path.basename(process.env.HOME ?? 'no-home-folder'), 'all.mslides', 'data-latex', 'inkscape', 'EXIF', 'ICCP', 'XMP ', 'local(']) assert.ok(!body.includes(word), `${f} contains ${word}`);
const html = page('all');
assert.ok(html.includes('A &lt;b&gt;seminar&lt;/b&gt;') && !html.includes('<b>seminar'), 'an entry is text, never HTML');
assert.ok(!/<script(?! defer src="\.\.\/ui\/)/.test(html) && !/ on\w+=/.test(html) && html.includes("default-src 'none'"));
assert.ok(!html.includes('.pdf') && !listFiles(pub()).some((f) => /\.(pdf|mslides|png|jpe?g|html\.bak)$/.test(f)), 'no PDF, no original pictures, no deck file');
assert.equal(new Set(html.match(/assets\/[0-9a-f]{24}\.webp/g)).size, 4, 'the same picture shown twice is one file'); // whole, cropped, at the edge, cut drawing
assert.ok(!/magenta|SECRET/.test(html)); assert.match(html, /aria-label="[^"]*\\frac/, 'equations can be read aloud');
assert.ok(!page('first-talk').includes('class="abs"') && !/<p>\s*<\/p>/.test(page('first-talk').split('<section')[0]), 'no event, no abstract: no empty line');
const data = JSON.parse(/id="decks">(.*?)<\/script>/s.exec(fs.readFileSync(pub('index.html'), 'utf8'))[1]);
assert.deepEqual(data.decks.map((d) => Object.keys(d)), [['slug', 'title', 'date', 'category', 'slides', 'tags', 'event'], ['slug', 'title', 'date', 'category', 'slides']]); assert.deepEqual(data.decks[0].tags, ['b', 'a']);
for (const f of html.matchAll(/(?:src|href)="\.\.\/([^"#]+)"/g)) assert.ok(fs.existsSync(pub(f[1])), f[1]);

// ---------- a deck that must not go out; words nobody sees ----------
save('path.mslides', small('deck-path', 'Paths', text('x', 80, 200, 900, doc(p(t('/Users/someone/data.csv'))))));
const [error] = await refused('local-path', 'publish', 'path.mslides', '--category', 'Talk', '--date', '2026-01'); assert.equal(error.n, 1);
assert.deepEqual((await good('publish', 'path.mslides', '--category', 'Talk', '--date', '2026-01', '--allow', 'local-path')).review.map((r) => r.level), ['allowed']);
await good('unpublish', 'paths');
const photo = `data:image/png;base64,${png(40, 40, () => [9, 99, 199]).toString('base64')}`, box = (id, x, y, w, h) => ({ id, type: 'shape', shape: 'rect', x, y, w, h, fill: '#ffffff', stroke: null, strokeWidth: 0, radius: 0 });
const hiding = small('deck-hiding', 'Hiding', text('white', 80, 200, 500, doc(p(t('white on white'))), {}, { color: '#ffffff' }), text('under', 80, 300, 300, doc(p(t('covered words')))), box('cover', 60, 280, 500, 120), { id: 'pic', type: 'image', assetId: 'ph', x: 700, y: 300, w: 200, h: 200 }, box('mask', 720, 320, 100, 40));
hiding.assets.ph = { id: 'ph', mime: 'image/png', width: 40, height: 40, dataUrl: photo };
save('hiding.mslides', hiding);
assert.deepEqual((await good('publish', 'hiding.mslides', '--category', 'Talk', '--date', '2026-01')).review.map((r) => r.code).sort(), ['covered-picture', 'covered-text', 'invisible-text']);

// ---------- update: same address, other decks stay as they are, byte for byte ----------
const others = { page: sections('all'), css: /r\/(\w+)\//.exec(page('all'))[1], thumb: fs.readFileSync(pub('all/t/2.webp')) };
const later = small('deck-one', 'First talk, better', text('more', 80, 200, 900, doc(p(t('new line')))));
later.deck.slides.push({ id: 'c', background: '#ffffff', notes: '', elements: [text('body', 80, 60, 900, doc(p(t('third'))))] }); later.deck.slides.splice(1, 1);
save('one.mslides', later);
const update = await good('publish', 'one.mslides');
assert.deepEqual([update.updated, update.slug, update.title, update.changed], [true, 'first-talk', 'First talk, better', { added: 1, changed: 1, removed: 1 }]);
assert.equal(sections('all'), others.page); assert.ok(fs.readFileSync(pub('all/t/2.webp')).equals(others.thumb)); assert.ok(page('all').includes(others.css));
await refused('address-is-fixed', 'publish', 'one.mslides', '--slug', 'other');
save('copy.mslides', { ...later, deck: { ...later.deck, id: 'deck-copy' } }); // what "mslides apply" makes: a copy with an id of its own
await refused('maybe-update', 'publish', 'copy.mslides', '--category', 'Lecture', '--date', '2026-02'); await refused('unknown-deck', 'publish', 'copy.mslides', '--update', 'nothing');
const taken = await good('publish', 'copy.mslides', '--update', 'first-talk', '--event', 'A seminar'); assert.equal(taken.slug, 'first-talk'); assert.ok(page('first-talk').includes('<p>A seminar</p>'));
await good('publish', 'copy.mslides', '--event', ''); assert.ok(!page('first-talk').includes('A seminar'), 'an empty value takes the entry away');
assert.equal((await good('site', 'list')).decks.length, 3);
save('noid.mslides', { ...later, deck: { ...later.deck, id: undefined, title: 'Old file' } }); await good('publish', 'noid.mslides', '--category', 'Paper', '--date', '2020-01'); await refused('maybe-update', 'publish', 'noid.mslides', '--category', 'Paper', '--date', '2020-01'); await good('unpublish', 'old-file');

// ---------- two changes at once, an interrupted change, files touched by hand ----------
save('two.mslides', small('deck-two', 'Second talk')); save('three.mslides', small('deck-three', 'Third talk'));
const both = await Promise.all(['two', 'three'].map((f) => cli('publish', `${f}.mslides`, '--category', 'Talk', '--date', '2026-03')));
for (const [i, f] of ['two', 'three'].entries()) if (!both[i].ok) { assert.equal(both[i].errors[0].code, 'locked'); await good('publish', `${f}.mslides`, '--category', 'Talk', '--date', '2026-03'); }
assert.equal((await good('site', 'list')).decks.length, 5);
const calm = snapshot(); assert.throws(() => changeSite(site, () => { throw new Error('stop'); })); assert.deepEqual(snapshot(), calm);
fs.mkdirSync(path.join(site, '.next/public'), { recursive: true }); fs.writeFileSync(path.join(site, '.next/public/half'), ''); openSite(site); assert.deepEqual(snapshot(), calm, 'an unfinished change is thrown away');
assert.throws(() => changeSite(site, (s) => { s.title = 'Finished later'; }, { beforeSwap: () => { throw new Error('power cut'); } })); assert.equal(openSite(site).title, 'Finished later'); assert.ok(!fs.existsSync(path.join(site, '.next')), 'a finished change is completed');

// ---------- the preview is for this computer only ----------
const server = await preview(pub(), 0), port = server.address().port, get = (url, headers) => new Promise((r) => { http.get({ port, host: '127.0.0.1', path: url, headers }, (a) => { a.resume(); a.on('end', () => r([a.statusCode, a.headers.location])); }); });
assert.equal(server.address().address, '127.0.0.1'); assert.equal((await get('/'))[0], 200); assert.deepEqual(await get('/all'), [301, '/all/']); assert.equal((await get('/nothing/'))[0], 404);
for (const url of ['/../data/archive.json', '/%2e%2e/data/archive.json', '/..%2fdata/archive.json']) assert.equal((await get(url))[0], 404, url);
assert.equal((await get('/', { host: 'evil.example' }))[0], 400); server.closeAllConnections(); server.close();

// ---------- stopped with Ctrl+C: nothing changes and no part of the deck stays in the temporary folder ----------
{
  const before = snapshot(), own = at('tmp'); fs.mkdirSync(own);
  const c = spawn(process.execPath, [path.join(root, 'cli/mslides.mjs'), 'publish', 'one.mslides', '--update', 'first-talk'], { cwd: dir, env: { ...process.env, MSLIDES_SITE: site, TMPDIR: own }, stdio: 'ignore' });
  for (let i = 0; i < 100 && fs.readdirSync(own).length < 2; i++) await new Promise((r) => { setTimeout(r, 20); });
  const end = new Promise((r) => { c.on('close', r); }); c.kill('SIGINT');
  assert.equal(await end, 130); assert.deepEqual(fs.readdirSync(own).filter((f) => f.startsWith('mslides')), []); assert.deepEqual(snapshot(), before);
}

// ---------- upload: nothing leaves without the right word, and then one commit without a name ----------
const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim(), remote = at('online.git');
git('init', '-q', '--bare', remote);
await refused('no-remote', 'site', 'push'); await good('site', 'set', '--remote', remote, '--url', 'https://slides.example.org');
const plan = await good('site', 'push'); assert.equal(plan.sent, false); assert.equal(plan.plan.add.length, 5); assert.deepEqual(plan.review.map((r) => r.slug).sort(), ['all', 'hiding']); assert.equal(git('--git-dir', remote, 'for-each-ref'), '', 'looking sends nothing');
await refused('other-version', 'site', 'push', '--confirm', 'yes'); assert.equal(git('--git-dir', remote, 'for-each-ref'), '');
fs.writeFileSync(pub('private.txt'), 'x'); await refused('site-changed', 'site', 'push', '--confirm', plan.version); await good('site', 'rebuild'); assert.ok(!fs.existsSync(pub('private.txt')));
assert.equal((await good('site', 'push', '--confirm', plan.version)).sent, true);
assert.deepEqual(git('--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main').split('\n').sort(), listFiles(pub())); assert.equal(git('--git-dir', remote, 'log', '--format=%an %ae %cn %ce %s', 'main'), 'mslides mslides@localhost mslides mslides@localhost Slides');
assert.ok(page('all').includes('<meta property="og:image" content="https://slides.example.org/all/t/1.webp">'));
const nothing = await good('site', 'push'); assert.deepEqual(nothing.plan.files, { added: 0, changed: 0, removed: 0 });

// ---------- unpublish: the deck and only its files go, here and online; the address is not given to another deck ----------
const files = new Set(listFiles(pub())); await good('unpublish', 'all'); await refused('unknown-deck', 'unpublish', 'all');
const left = listFiles(pub()); assert.ok(!left.some((f) => f.startsWith('all/')) && ![...files].filter((f) => f.startsWith('assets/')).every((f) => left.includes(f)) && !left.some((f) => f.includes('Serif')), 'its pictures and fonts are gone');
assert.ok(!fs.readFileSync(pub('search.json'), 'utf8').includes('Pythagoras') && !JSON.stringify(everything()).includes('Every element')); assert.ok(page('hiding').includes('<img'), 'the pictures of the others stay');
save('four.mslides', small('deck-four', 'Fourth')); await refused('slug-retired', 'publish', 'four.mslides', '--slug', 'all', '--category', 'Talk', '--date', '2026-01');
const gone = await good('site', 'push'); assert.deepEqual([gone.plan.add, gone.plan.update, gone.plan.remove], [[], [], ['all']]); await good('site', 'push', '--confirm', gone.version);
assert.equal(git('--git-dir', remote, 'rev-list', '--count', 'main'), '1'); assert.ok(!git('--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main').includes('all/index.html'), 'no older version stays in the branch');
assert.equal((await good('publish', 'all.mslides', '--category', 'Talk', '--date', '2025-05')).slug, 'all', 'the same deck gets its address back');

const foreign = at('foreign.git'); git('init', '-q', '--bare', foreign); git('--git-dir', remote, 'push', '-q', foreign, 'main:main');
git('clone', '-q', '-b', 'main', foreign, 'work'); fs.writeFileSync(at('work/site.json'), '{"id":"another"}'); git('-C', 'work', '-c', 'user.name=x', '-c', 'user.email=x@localhost', 'commit', '-qam', 'x'); git('-C', 'work', 'push', '-q');
await good('site', 'set', '--remote', foreign); await refused('not-this-site', 'site', 'push');
console.log('PASS archives: publish, update, unpublish, privacy, recovery, upload');
