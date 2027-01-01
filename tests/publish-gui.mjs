/** The first publication, an update and taking a deck down, as a person does them in the app. Run: node tests/publish-gui.mjs (needs dist-cli/page). */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { listFiles } from '../cli/lib/site.mjs';
import { deckOf, devServer, launch, pause, place, slide, until } from './publish-app.mjs';

const here = await place('publish-gui'), { at, git, remote, web, cli } = here, dev = await devServer(here), file = at('My talk.mslides');
const first = deckOf('deck-one', '정답이 없는 자료 묶기', [slide('a', '정답이 없는 자료 묶기'), slide('b', 'Assign and update', 'from /Users/someone/data.csv'), slide('c', 'write to me@example.org')]);
fs.writeFileSync(file, JSON.stringify(first));
// github.com is a folder here, and tester.github.io is our own server
const LOCAL = `https://github.com/tester/tester.github.io.git`; fs.writeFileSync(at('gitconfig'), `[url "${remote}"]\n insteadOf = ${LOCAL}\n[url "${at('full.git')}"]\n insteadOf = https://github.com/tester/full.git\n[url "${at('nowhere.git')}"]\n insteadOf = https://github.com/tester/nowhere.git\n`);
fs.writeFileSync(at('web.mjs'), `const real = globalThis.fetch; globalThis.fetch = (u, o) => { const a = new URL(u); if (a.host !== 'tester.github.io') throw new Error('not in a test: ' + a); return real(${JSON.stringify(web.url)}.replace(/\\/$/, '') + a.pathname, o); };`);
const full = here.repository('full.git'); { const w = at('w'); git('init', '-q', '-b', 'main', w); fs.writeFileSync(path.join(w, 'README.md'), 'x'); git('-C', w, 'add', '.'); git('-C', w, '-c', 'user.name=x', '-c', 'user.email=x@example.org', 'commit', '-qm', 'x'); git('-C', w, 'push', '-q', full, 'main'); }
const online = () => git('--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main').split('\n'), archive = at('home/MathSlides Archive'), hash = (b) => createHash('sha256').update(b).digest('hex');
const start = () => launch(here, { file, url: dev.url, env: { NODE_OPTIONS: `--import ${pathToFileURL(at('web.mjs'))}` } });

let app = await start();
try {
  // The development server reloads the page once when it has found all packages.
  await pause(1500); await app.see('.thumb-num');
  await app.js(`(async () => { window.store = (await import('/src/store/store.ts')).useStore; window.publish = (await import('/src/store/publish.ts')).usePublish; })()`);
  const edit = (body) => app.js(`window.store.getState().mutate ? window.store.getState().mutate((d) => { ${body} }) : window.store.getState().live((d) => { ${body} })`);

  // ---------- nothing of it is in the way of editing ----------
  assert.ok(!/게시|웹/.test(await app.text('.toolbar')) && !(await app.has('.pub')));
  await until(() => app.js('window.publish.getState().available'), 'publishing is not available');
  assert.deepEqual(await app.menu(), [['웹에 게시…', ''], ['AI용 명령 복사', '']]); assert.ok(!fs.existsSync(at('data/publish.json')), 'nothing was made for somebody who does not publish');

  // ---------- the first publication: see it, decide, connect, publish ----------
  await app.menu('웹에 게시…'); await app.see('.pub iframe', 'no preview', 90000); await app.ready(); await app.picture('first');
  assert.match(await app.text('.pub .where'), /웹 주소는 게시할 때 정합니다/); assert.match(await app.inside('document.body.innerText'), /정답이 없는 자료 묶기/); assert.match(await app.inside('location.href'), /#2/, 'it opens at the slide that needs a decision');
  assert.match(await app.text('.pub .find'), /2번 슬라이드에 컴퓨터의 폴더 경로가 있습니다[^]*\/Users\/someone\/data\.csv/); assert.match(await app.text('.pub .soft'), /3번 슬라이드: 이메일 주소 “me@example.org”/);
  assert.equal(await app.js(`typeof window.native.publish`), 'function'); for (const bad of ['run', 'constructor', '__proto__']) assert.equal((await app.js(`window.native.publish(${JSON.stringify(bad)}, {})`)).ok, false);
  for (const [action, input] of [['publish', { version: 'x', text: '{}', title: '' }], ['publish', { version: '0123456789', text: '{}', title: '' }], ['draft', { text: '{}', info: { category: 'a\0b' }, allow: [] }], ['draft', { text: '{}', info: {}, allow: ['--new'] }], ['connect', { repository: 'ext::sh -c x' }], ['connect', { repository: 'https://example.org/a/b' }], ['open', { what: 'page', slug: '../x' }], ['open', { what: 'file:///etc' }], ['useArchive', {}]]) assert.equal((await app.js(`window.native.publish(${JSON.stringify(action)}, ${JSON.stringify(input)})`)).ok, false, `${action} ${JSON.stringify(input)}`);
  await app.click('[data-act=publish]'); assert.ok(await app.has('.find.need'), 'the path has to be decided first'); await app.click('[data-act=allow]'); await app.see('.find.ok'); await app.ready();
  await app.click('[data-act=publish]'); await app.see('.cat.ask'); assert.ok(!(await app.has('.pub.card')), 'nothing happens without a category');
  await app.click('[data-cat=Lecture]'); await app.ready(); await until(() => app.inside('document.documentElement.innerHTML.includes("Lecture")'), 'the category is not in the preview');
  // one more word for the library, without drawing the slides again
  await app.click('.pub .side .scroll details summary'); await app.type('.pub [name=event]', 'A seminar'); await until(async () => (await app.inside('document.documentElement.innerHTML')).includes('A seminar'), 'the event is not in the preview');
  assert.match(await app.inside('location.href'), /#2/, 'the preview stays at the slide'); await app.ready();
  await app.click('[data-act=publish]'); await app.see('#pub-repo'); assert.ok(!fs.existsSync(archive)); await app.picture('connect');
  assert.ok(await app.js(`document.querySelector('[data-act=connect]').disabled`)); await app.type('#pub-repo', 'https://example.org/x'); assert.match(await app.text('.pub.card'), /GitHub 저장소의 주소가 아닙니다/);
  await app.type('#pub-repo', 'https://github.com/tester/full'); await app.click('[data-act=connect]'); await app.see('.pub.card .warn', undefined, 60000); assert.match(await app.text('.pub.card .warn'), /이미 다른 내용이 있습니다/); assert.ok(!fs.existsSync(archive), 'a place that does not work is not kept');
  await app.type('#pub-repo', 'https://github.com/tester/nowhere'); await app.click('[data-act=connect]'); await until(async () => /찾을 수 없습니다/.test(await app.text('.pub.card .warn') ?? ''), 'no word about a repository that is not there', 60000);
  await app.type('#pub-repo', 'github.com/tester/tester.github.io'); assert.match(await app.text('.pub.card'), /웹 주소: tester\.github\.io/); await app.click('[data-act=connect]'); await app.see('[data-act=continue]', undefined, 60000);
  assert.ok(!(await app.has('[data-note=pages]')), 'GitHub turns the web site of this name on by itself'); const said = await app.text('.pub.card'); assert.match(said, /저장소의 보호 규칙: 확인되지 않음/); await app.picture('connected');
  assert.equal(git('--git-dir', remote, 'for-each-ref'), '', 'nothing was sent'); assert.ok(fs.existsSync(path.join(archive, 'data/archive.json')));
  await app.click('[data-act=continue]'); await until(async () => /tester\.github\.io\/slides-\d{4}-\d\d\//.test(await app.text('.pub .where') ?? ''), 'no address'); await app.ready();
  // the address, before it is fixed
  await app.click('[data-act=address]'); await app.type('.pub [name=slug]', 'Bad Address'); await app.see('.pub .scroll label .err', undefined, 60000); assert.match(await app.text('.pub .scroll label .err'), /소문자/);
  await app.type('.pub [name=slug]', 'clusters'); await until(async () => (await app.inside('location.href')).includes('/clusters/'), 'the address is not in the preview'); await app.ready();
  // what is seen is what goes online, byte by byte
  const pageSeen = await app.inside(`fetch(location.pathname).then((r) => r.text())`);
  web.shows = false; await app.click('[data-act=publish]'); await app.step('web'); await app.picture('uploaded');
  assert.equal(hash(git('--git-dir', remote, 'show', 'main:clusters/index.html')), hash(pageSeen.trim())); assert.ok(online().includes('clusters/t/3.webp')); assert.ok(online().every((f) => !/mslides|data\//.test(f)));
  for (const f of online()) assert.ok(!/My talk|mathslides-publish-gui|deck\.mslides/.test(git('--git-dir', remote, 'show', `main:${f}`)), `${f} tells about this computer`);
  await until(async () => /아직 이전 내용이 보입니다/.test(await app.text('[data-step]')), 'nothing is said when it takes long', 60000);
  web.shows = true; await app.step('done'); assert.match(await app.text('.pub .steps'), /웹사이트에 표시됨/); await app.picture('done'); assert.deepEqual([...web.agents], ['mslides']);
  await app.click('[data-act=end]'); await app.gone('.pub'); assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).deck.id, 'deck-one'); assert.equal(fs.readFileSync(file, 'utf8'), JSON.stringify(first), 'the file of the deck is not touched');
  const entry = JSON.parse(fs.readFileSync(path.join(archive, 'data/archive.json'), 'utf8')).decks[0]; assert.equal(entry.source, file);

  // ---------- an update shows what has changed ----------
  assert.deepEqual(await app.menu(), [['웹 게시 업데이트…', '최신'], ['게시 링크 복사', ''], ['게시 관리…', ''], ['AI용 명령 복사', '']]);
  await app.menu('웹 게시 업데이트…'); await app.ready(); assert.equal(await app.text('[data-act=publish]'), '바뀐 내용 없음'); assert.ok(await app.js(`document.querySelector('[data-act=publish]').disabled`)); assert.ok(await app.has('.find.ok'), 'what was allowed before stays allowed'); await app.click('[data-act=close]');
  await edit(`d.slides[0].notes = 'only for me';`); assert.equal((await app.menu())[0][1], '최신', 'speaker notes are no change');
  await edit(`d.slides[2].elements[0].doc.content[0].content[0].text = 'Better words'; const n = JSON.parse(JSON.stringify(d.slides[0])); n.id = 'new'; n.elements[0].id = 'new-0'; n.elements[0].doc.content[0].content[0].text = 'One more'; d.slides.splice(1, 0, n);`);
  assert.equal((await app.menu())[0][1], '수정됨');
  await app.menu('웹 게시 업데이트…'); await app.ready(); await app.picture('update');
  assert.deepEqual(await app.js(`[...document.querySelectorAll('.pub .ch b')].map((e) => e.textContent)`), ['2번 · 새 슬라이드', '4번 · 수정']); assert.match(await app.inside('location.href'), /#2/);
  assert.ok(await app.js(`[...document.querySelectorAll('.pub .ch img')].every((i) => i.complete && i.naturalWidth > 0)`), 'the pictures of the slides are there');
  await app.click('.pub .ch[data-n="4"]'); await app.click('[data-v=before]'); await until(async () => /example\.org/.test(await app.inside('document.querySelector("section[data-id=c]").innerText')), 'not the page that is online'); await app.click('[data-v=page]'); await until(async () => /Better words/.test(await app.inside('document.querySelector("section[data-id=c]")?.innerText ?? ""')), 'not the new page');
  await app.click('[data-v=list]'); await until(async () => /Lecture/.test(await app.inside('document.body.innerText')), 'no library'); await app.click('[data-v=page]');
  // changed while the window is open (an AI saves the file, and it is loaded)
  await edit(`d.slides[0].elements[0].doc.content[0].content[0].text = 'Changed behind the window';`); await app.see('.foot .warn'); await app.click('[data-act=again]'); await app.ready(); assert.equal((await app.js(`document.querySelectorAll('.pub .ch').length`)), 3);
  // closing the window does not stop it, and editing goes on
  await app.click('[data-act=publish]'); await app.click('[data-act=close]'); await app.gone('.pub'); await edit(`d.slides[0].notes = 'typed meanwhile';`); await until(async () => /웹사이트에 표시되었습니다/.test(await app.text('.toast') ?? ''), 'no message at the end', 90000); assert.match(git('--git-dir', remote, 'show', 'main:clusters/index.html'), /Changed behind the window/);

  // ---------- only confirmed, then together with another deck ----------
  await edit(`d.slides[0].elements[0].doc.content[0].content[0].text = 'Third version';`); await app.menu('웹 게시 업데이트…'); await app.ready(); assert.ok(!(await app.js(`document.querySelector('.foot details').open`)), 'the advanced option is closed'); await app.click('.foot summary'); await app.click('[data-act=only]'); await app.step('done'); await app.picture('only');
  assert.match(await app.text('.pub .side'), /아직 아무에게도 공개되지 않았습니다/); assert.doesNotMatch(git('--git-dir', remote, 'show', 'main:clusters/index.html'), /Third version/); await app.click('[data-act=end]'); assert.equal((await app.menu())[0][1], '이 Mac에만 있음');
  fs.writeFileSync(at('two.mslides'), JSON.stringify(deckOf('deck-two', 'Second deck', [slide('z', 'Second')]))); cli('publish', at('two.mslides'), '--category', 'Talk', '--date', '2026-01', '--site', archive);
  await app.menu('웹 게시 업데이트…'); await app.ready(); assert.match(await app.text('.foot .others'), /함께 공개됩니다[^]*Second deck \(새 자료\)/); await app.picture('others'); await app.clickText('.foot .link', '보기'); await until(async () => (await app.inside('location.href')).includes('/second-deck/'), 'the other deck is not shown');
  await app.click('[data-act=publish]'); await app.step('done'); assert.ok(online().includes('second-deck/index.html')); assert.match(git('--git-dir', remote, 'show', 'main:clusters/index.html'), /Third version/); await app.click('[data-act=end]');

  // ---------- managing, and taking it down ----------
  await app.menu('게시 관리…'); await app.see('[data-web=live]', undefined, 30000); await app.click('.pub.card details summary'); await app.click('[data-act=check]'); await until(async () => /보호 규칙: 확인되지 않음/.test(await app.text('.pub.card')), 'no result of the check', 60000); await app.picture('manage');
  await app.click('[data-act=unpublish]'); await app.see('[data-act=unpublish-really]'); assert.match(await app.text('.pub.card'), /완전히 지워진다는 보장은 없습니다/); await app.picture('unpublish'); await app.click('[data-act=keep]'); assert.ok(online().includes('clusters/index.html'));
  await app.menu('게시 관리…'); await app.click('[data-act=unpublish]'); await app.click('[data-act=unpublish-really]'); await app.gone('.pub', 60000); assert.ok(!online().some((f) => f.startsWith('clusters/')) && online().includes('second-deck/index.html'));
  assert.equal((await app.menu())[0][0], '웹에 게시…'); await app.menu('웹에 게시…'); await app.ready(); assert.match(await app.text('.pub .where'), /\/clusters\//, 'the address stays reserved for it');

  // ---------- the editor is as it was ----------
  await app.key('Escape', 'Escape'); await app.gone('.pub'); await app.key('t', 'KeyT'); assert.ok(await app.js('window.store.getState().editingId !== null'), 'the shortcuts of the editor work again');
  await app.key('Escape', 'Escape');
  const old = fs.readFileSync(file, 'utf8'); await app.key('s', 'KeyS', { modifiers: 4, windowsVirtualKeyCode: 83 }); await until(() => fs.readFileSync(file, 'utf8') !== old, 'the deck was not saved'); assert.ok(!/게시|publish|archive|github/i.test(fs.readFileSync(file, 'utf8')), 'nothing about publishing is in the file');
  await app.quit();
  assert.deepEqual(listFiles(at('home')).filter((f) => !f.startsWith('MathSlides Archive/')), []); assert.deepEqual(fs.readdirSync(path.join(archive, '.mslides')).filter((f) => f !== 'drafts').sort(), ['.gitignore', 'upload.json']);
  console.log('PASS the publishing window: first publication, update, only confirmed, together, managing, taking down');
} finally { app.child.kill('SIGKILL'); await dev.close(); here.close(); }
