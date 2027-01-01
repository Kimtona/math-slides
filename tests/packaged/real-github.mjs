/**
 * The publishing window with the real GitHub and GitHub Pages. By hand only, before a release, and only with a repository made for it:
 *   node tests/packaged/real-github.mjs <part> <owner>/<repository> <deck> <folder for what stays: archive, pictures> [<archive>]
 *     first    the repository is empty: connect, publish. GitHub Pages is turned on by this script if it did not turn itself on; it says so.
 *     later    goes on with the archive of `first`: update, signed out, refused, uploaded from a second copy
 *     last     goes on after that: a repository that takes nothing, take down
 *     adopt    a copy of an archive from before there were records, on a branch of its own: update its deck, take it down, all others stay
 *     edited   with MATHSLIDES_APP (packaged): a deck, e.g. one made by an AI, is edited with mouse and keyboard, saved, and published
 * It signs in as the git of this Mac does, with the PATH of an app from the Finder. What is changed on GitHub beside uploads is done with gh.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { mslides, mslidesEnv } from '../cli-command.mjs';
import { devServer, launch, pause, place } from '../publish-app.mjs';

const [part, repository, deck, out, given] = process.argv.slice(2), [owner, name] = repository.split('/'), address = `https://${owner.toLowerCase()}.github.io/${name}/`, t0 = Date.now(), log = (...w) => console.log(`${String(Math.round((Date.now() - t0) / 1000)).padStart(4)} s `, ...w);
assert.ok(name && !/\.github\.io$/i.test(name), 'never a real site');
const gh = (...a) => execFileSync('gh', ['api', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }), has = (...a) => { try { return gh(...a); } catch { return null; } };
const here = await place('real-github'), dev = await devServer(here), file = here.at('example.mslides'), archive = here.at('home/MathSlides Archive'); assert.ok(['first', 'later', 'last', 'adopt', 'edited'].includes(part)); fs.copyFileSync(deck, file); process.env.MATHSLIDES_TEST_OUTPUT = path.join(out, 'pictures');
const wait = async (fn, what, ms) => { for (const end = Date.now() + ms; Date.now() < end; await pause(2000)) { const v = await fn(); if (v) return v; } throw new Error(`waited ${ms / 1000} s: ${what}`); };
const get = async (p) => { const r = await fetch(`${address}${p}?${Date.now()}`, { redirect: 'manual' }); return { status: r.status, body: await r.text() }; };
const cli = (...a) => { try { return JSON.parse(execFileSync(...mslides(...a, '--json'), { encoding: 'utf8', env: mslidesEnv(), maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] })); } catch (e) { return JSON.parse(e.stdout); } };
const branch = part === 'adopt' ? 'copy' : 'main', commit = (b = branch) => JSON.parse(gh(`repos/${repository}/commits/${b}`)), source = (b) => gh('-X', has(`repos/${repository}/pages`) ? 'PUT' : 'POST', `repos/${repository}/pages`, '-f', `source[branch]=${b}`, '-f', 'source[path]=/');
if (['later', 'last', 'edited'].includes(part)) { fs.cpSync(path.join(out, 'archive'), archive, { recursive: true }); fs.writeFileSync(here.at('data/publish.json'), JSON.stringify({ site: archive })); }
if (part === 'adopt') { // as if it had been uploaded long ago: online, but nothing here remembers it
  const old = here.at('old archive'); fs.cpSync(given, old, { recursive: true }); fs.rmSync(path.join(old, '.mslides'), { recursive: true, force: true });
  assert.ok(cli('site', 'set', '--remote', `https://github.com/${repository}.git`, '--url', address, '--branch', branch, '--site', old).ok); const v = cli('site', 'push', '--site', old).version; assert.equal(cli('site', 'push', '--confirm', v, '--site', old).sent, true); fs.rmSync(path.join(old, '.mslides'), { recursive: true });
  const o = JSON.parse(fs.readFileSync(path.join(old, 'data/archive.json'), 'utf8')); assert.ok(o.decks.every((d) => !('content' in d))); fs.writeFileSync(here.at('dialogs.json'), JSON.stringify([old])); source(branch); log(`a copy of an old archive with ${o.decks.length} decks is online`);
}
const app = await launch(here, { file, url: dev.url, realTime: true, env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' } }), step = () => app.js(`document.querySelector('[data-step]')?.dataset.step ?? null`), code = () => app.js(`document.querySelector('[data-step]')?.dataset.code ?? null`), side = () => app.text('.pub .side');
const finish = async (what) => { const since = Date.now(); assert.notEqual(await wait(async () => { const s = await step(); return ['web', 'done', 'failed'].includes(s) && s; }, 'uploaded', 120000), 'failed', await side()); log(`${what}: uploaded after ${Math.round((Date.now() - since) / 1000)} s`); return since; };
const live = async (what, since) => { await wait(async () => (await step()) === 'done', `${what} on the web site`, 900000); log(`${what}: the window says it is online after ${Math.round((Date.now() - since) / 1000)} s`); };
const refused = async (wanted) => { await wait(async () => (await step()) === 'failed', 'a failure', 120000); assert.equal(await code(), wanted); await app.picture(wanted); log(`${wanted}:`, (await side()).replace(/\s+/g, ' ')); };
const edit = async (body) => { await app.js(`window.store.getState().live((d) => { ${body} })`); await pause(700); }, update = async () => { await wait(async () => (await app.menu())[0][1] === '수정됨', 'changed', 60000); await app.menu('웹 게시 업데이트…'); await app.ready(); };
const keep = () => { fs.rmSync(path.join(out, 'archive'), { recursive: true, force: true }); fs.cpSync(archive, path.join(out, 'archive'), { recursive: true }); };
const takeDown = async (slug) => { const was = commit(); await app.menu('게시 관리…'); await app.click('[data-act=unpublish]'); await app.click('[data-act=unpublish-really]'); await wait(async () => commit().sha !== was.sha, 'taken down', 120000); const t = Date.now(); await wait(async () => (await get(`${slug}/`)).status === 404, '404', 900000); log(`taken down: 404 after ${Math.round((Date.now() - t) / 1000)} s; the replaced commit can still be read by its number: ${!!has(`repos/${repository}/git/commits/${was.sha}`)}; its page too: ${(await fetch(`https://raw.githubusercontent.com/${repository}/${was.sha}/${slug}/index.html`)).status}`); };
const PARTS = {
  async first() {
    await app.menu('웹에 게시…'); await app.see('.pub iframe', 'no preview', 90000); await app.ready(); await app.click('[data-cat=Lecture]'); await app.ready();
    await app.click('[data-act=publish]'); await app.see('#pub-repo'); await app.type('#pub-repo', `https://github.com/${repository}`); await app.click('[data-act=connect]'); await app.see('[data-act=continue]', 'not connected', 60000); assert.ok(await app.has('[data-note=pages]')); await app.picture('connected');
    assert.equal(has(`repos/${repository}/branches/main`), null, 'connecting sends nothing'); await app.click('[data-act=continue]'); await pause(1500); await app.ready();
    const slug = /\/([a-z0-9-]+)\/?\s*(주소 바꾸기)?$/.exec((await app.text('.pub .where')).trim())[1], seen = await app.inside('fetch(location.pathname).then((r) => r.text())');
    await app.click('[data-act=publish]'); let since = await finish('first publication'); await pause(8000); const auto = has(`repos/${repository}/pages`); log(`GitHub Pages turned itself on: ${!!auto}`);
    if (!auto) { await wait(async () => /Settings → Pages/.test(await side()), 'the window says what to do', 300000); await app.picture('pages-off'); gh('-X', 'POST', `repos/${repository}/pages`, '-f', 'source[branch]=main', '-f', 'source[path]=/'); log('Pages turned on by this script'); since = Date.now(); }
    await live('first publication', since); await app.picture('done'); assert.equal((await get(`${slug}/`)).body, seen, 'online is exactly what was seen'); log('online is byte for byte what was seen'); keep();
  },
  async later() {
    const slug = JSON.parse(fs.readFileSync(path.join(archive, 'data/archive.json'), 'utf8')).decks[0].slug, before = (await get(`${slug}/`)).body, second = here.at('second copy'); fs.cpSync(archive, second, { recursive: true });
    await edit(`d.slides[1].notes = 'PRIVATE-NOTE'; d.slides.splice(d.slides.length - 1, 1);`); await update(); await app.picture('update'); const seen = await app.inside('fetch(location.pathname).then((r) => r.text())'), first = commit(); await app.click('[data-act=publish]'); await live('update', await finish('update'));
    const now = (await get(`${slug}/`)).body; assert.equal(now, seen); assert.notEqual(now, before); assert.ok(!now.includes('PRIVATE-NOTE')); const c = commit(); assert.equal(c.parents.length, 0); log(`update: online is what was seen; the commit has no history and says ${c.commit.author.name} <${c.commit.author.email}>; the one before can still be read by its number: ${!!has(`repos/${repository}/git/commits/${first.sha}`)}`); await app.click('[data-act=end]');
    // a second copy of the archive, from before the update
    assert.ok(cli('site', 'set', '--intro', 'from the second copy', '--site', second).ok); const late = cli('site', 'push', '--site', second); assert.equal(late.errors[0].code, 'online-changed'); assert.equal(commit().sha, c.sha); log('a second copy that is behind: refused, nothing is replaced');
    // not signed in
    await edit(`d.slides.splice(d.slides.length - 1, 1);`); await update(); fs.writeFileSync(here.at('gitconfig'), '[credential]\n\thelper =\n'); await app.click('[data-act=publish]'); await refused('no-access'); assert.equal(commit().sha, c.sha);
    // signed in again, but the branch is protected
    fs.rmSync(here.at('gitconfig')); execFileSync('gh', ['api', '-X', 'PUT', `repos/${repository}/branches/main/protection`, '--input', '-'], { input: JSON.stringify({ required_status_checks: null, enforce_admins: true, required_pull_request_reviews: { required_approving_review_count: 1 }, restrictions: null }), stdio: ['pipe', 'ignore', 'pipe'] });
    await app.click('[data-act=retry]'); await pause(1500); await refused('server-refused'); assert.equal(commit().sha, c.sha); gh('-X', 'DELETE', `repos/${repository}/branches/main/protection`);
    await app.click('[data-act=retry]'); await pause(1500); await finish('again, without the protection'); assert.notEqual(commit().sha, c.sha); await app.click('[data-act=end]');
    keep();
  },
  async last() {
    const slug = JSON.parse(fs.readFileSync(path.join(archive, 'data/archive.json'), 'utf8')).decks[0].slug;
    // a repository nobody may write to
    gh('-X', 'PATCH', `repos/${repository}`, '-F', 'archived=true'); const check = cli('site', 'check', '--site', archive); log('archived repository, check:', check.ready, (check.steps ?? []).map((x) => `${x.what} ${x.state}${x.code ? ` (${x.code})` : ''}`).join(', '));
    await edit(`d.slides.splice(d.slides.length - 1, 1);`); await update(); await app.click('[data-act=publish]'); await wait(async () => (await step()) === 'failed', 'a failure', 120000); log(`archived repository, publishing: ${await code()}:`, (await side()).replace(/\s+/g, ' ')); gh('-X', 'PATCH', `repos/${repository}`, '-F', 'archived=false'); const free = Date.now(); await wait(async () => cli('site', 'check', '--site', archive).ready, 'GitHub takes uploads again', 120000); log(`GitHub says that it takes uploads again after ${Math.round((Date.now() - free) / 1000)} s`); await app.click('[data-act=retry]'); await pause(1500); await finish('again, writable'); await app.click('[data-act=end]');
    await takeDown(slug); keep();
  },
  async edited() {
    const was = JSON.parse(fs.readFileSync(file, 'utf8')), at = () => app.js(`(() => { const e = [...document.querySelectorAll('.slide-frame [data-el-id]')].filter((x) => x.innerText?.trim() && !x.querySelector('[data-el-id]')).sort((a, b) => parseFloat(getComputedStyle(b.querySelector('p,h1,h2') ?? b).fontSize) - parseFloat(getComputedStyle(a.querySelector('p,h1,h2') ?? a).fontSize))[0], r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, e.innerText.trim()]; })()`);
    const [x, y, words] = await at(); for (const n of [1, 2]) for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: n, x, y }); await pause(400);
    await app.key('ArrowRight', 'ArrowRight', { modifiers: 4, windowsVirtualKeyCode: 39 }); await app.send('Input.insertText', { text: ' (직접 수정)' }); await pause(300); await app.key('Escape', 'Escape', { windowsVirtualKeyCode: 27 }); await app.key('s', 'KeyS', { modifiers: 4, windowsVirtualKeyCode: 83 });
    await wait(async () => fs.readFileSync(file, 'utf8').includes('(직접 수정)'), 'saved', 15000); const now = JSON.parse(fs.readFileSync(file, 'utf8')), plain = (d) => d.deck.slides.map((z) => JSON.stringify(z.elements.map((e) => ({ ...e, h: 0 })))); log(`"${words}" edited in the app and saved; slides that changed in the file: ${plain(now).map((z, i) => (z === plain(was)[i] ? 0 : i + 1)).filter(Boolean).join(', ')} of ${now.deck.slides.length}`); await app.picture('edited');
    await app.menu('웹에 게시…'); await app.ready(); await app.click('[data-cat=Lecture]'); await app.ready(); await app.picture('preview'); const seen = await app.inside('fetch(location.pathname).then((r) => r.text())'), slug = /\/([a-z0-9-]+)\/?\s*(주소 바꾸기)?$/.exec((await app.text('.pub .where')).trim())[1]; assert.ok(seen.includes('(직접 수정)'));
    source('main'); await app.click('[data-act=publish]'); const since = await finish('published'); await wait(async () => (await get(`${slug}/`)).status === 200, 'online', 900000); assert.equal((await get(`${slug}/`)).body, seen); log(`${address}${slug}/ is online after ${Math.round((Date.now() - since) / 1000)} s, byte for byte what was seen`); await app.picture('published'); keep();
  },
  async adopt() {
    await app.menu('웹에 게시…'); await app.see('.pub iframe', 'no preview', 90000); await app.ready(); await app.js(`document.querySelector('[data-cat=Talk]').click()`); await app.ready(); await app.click('[data-act=publish]'); await app.see('#pub-repo'); await app.click('[data-act=old]'); await app.click('[data-act=use]'); await app.picture('looking'); await app.gone('.pub.card', 60000); await pause(300); await app.ready(); await app.click('[data-act=close]');
    const dir = JSON.parse(fs.readFileSync(here.at('data/publish.json'), 'utf8')).site, read = (f) => fs.readFileSync(path.join(dir, 'public', f)), list = () => JSON.parse(fs.readFileSync(path.join(dir, 'data/archive.json'), 'utf8')), before = list(), id = JSON.parse(fs.readFileSync(file, 'utf8')).deck.id, mine = before.decks.find((d) => d.deckId === id), files = before.files; assert.ok(mine);
    log('menu:', JSON.stringify(await app.menu())); await edit(`d.slides.splice(d.slides.length - 1, 1);`);
    // an entry from before has no record of its content: a difference is "unknown", and the menu says nothing about it
    await app.click('.export-menu > .tbtn'); await pause(8000); const state = await app.text('.pub-state'); log(`after a change the menu says: "${state}"`); assert.notEqual(state, '최신'); await app.clickText('.pub-items .menu-item', '웹 게시 업데이트…'); await app.ready(); await app.picture('update'); await app.click('[data-act=publish]'); await live('update', await finish('update of a deck from before'));
    const after = list(), differ = [...new Set([...Object.keys(files), ...Object.keys(after.files)])].filter((f) => files[f] !== after.files[f]); log(`files that differ: ${differ.length}, outside of ${mine.slug}/: ${differ.filter((f) => !f.startsWith(`${mine.slug}/`)).join(', ')}`);
    for (const d of after.decks.filter((x) => x.slug !== mine.slug)) assert.ok(!differ.some((f) => f.startsWith(`${d.slug}/`)), d.slug); await app.click('[data-act=end]');
    for (const d of after.decks) assert.equal((await get(`${d.slug}/`)).status, 200); log('every deck is online');
    await takeDown(mine.slug); for (const d of after.decks.filter((x) => x.slug !== mine.slug)) assert.equal((await get(`${d.slug}/`)).body, read(`${d.slug}/index.html`).toString('utf8')); log('the other decks are online, unchanged');
  },
};
try {
  await pause(1500); await app.see('.thumb-num'); if (part !== 'edited') await app.js(`(async () => { window.store = (await import('/src/store/store.ts')).useStore; })()`); await PARTS[part](); await app.quit(); log(`PASS ${part} with the real GitHub`);
} catch (e) { await app.picture('failed').catch(() => {}); log('side:', await side().catch(() => '')); if (fs.existsSync(archive)) keep(); throw e; } finally { app.child.kill('SIGKILL'); await dev.close(); here.close(); }
