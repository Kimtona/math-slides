/** What goes wrong when something is published from the app, and what the user can do then. Run: node tests/publish-trouble.mjs (needs dist-cli/page). */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { deckOf, devServer, launch, pause, place, slide, until } from './publish-app.mjs';

const here = await place('publish-trouble'), dev = await devServer(here), { at, git, remote, web, cli } = here, file = at('talk.mslides'), site = at('site'), mode = (m) => fs.writeFileSync(at('mode'), m);
const save = (words, title = 'A talk', id = 'deck-one') => fs.writeFileSync(file, JSON.stringify(deckOf(id, title, [slide('a', title), slide('b', words)])));
// git as the command finds it; `mode` says how the network behaves
const real = execFileSync('/usr/bin/which', ['git'], { encoding: 'utf8' }).trim(); mode('ok');
fs.writeFileSync(at('bin/git'), `#!/bin/sh
mode=$(cat "${at('mode')}"); verb=; for a in "$@"; do case "$a" in ls-remote|fetch|push) verb=$a; break;; esac; done
if [ -n "$verb" ]; then case "$mode" in
  offline) echo "fatal: unable to access 'https://github.com/x/': Could not resolve host: github.com" >&2; exit 128;;
  login) echo "fatal: could not read Username for 'https://github.com': terminal prompts disabled" >&2; exit 128;;
  refused) [ $verb = push ] && { echo "remote: error: GH013: Repository rule violations found for refs/heads/main." >&2; exit 1; };;
  cut) [ $verb = push ] && { "${real}" "$@"; echo offline > "${at('mode')}"; echo "fatal: the remote end hung up unexpectedly" >&2; exit 128; };;
  slow) [ $verb = push ] && { touch "${at('pushing')}"; sleep 4; };;
esac; fi
exec "${real}" "$@"
`, { mode: 0o755 });
const env = { PATH: `${at('bin')}:/usr/bin:/bin:/usr/sbin:/sbin` };
cli('site', 'init', site, '--remote', remote, '--url', web.url); fs.writeFileSync(at('data/publish.json'), JSON.stringify({ site }));
const start = () => launch(here, { file, env, url: dev.url }), online = (f = 'a-talk/index.html') => { try { return git('--git-dir', remote, 'show', `main:${f}`); } catch { return ''; } };
save('Version 1');
let app = await start();
const open = async () => { await app.menu(/게시/.test((await app.menu())[0][0]) ? (await app.menu())[0][0] : ''); await app.ready(); }, code = () => app.js(`document.querySelector('[data-step]')?.dataset.code ?? null`), words = () => app.text('.pub .side');
const failed = async (wanted) => { await app.step('failed'); assert.equal(await code(), wanted); await app.picture(wanted); const t = await words(); assert.match(t, /이 Mac에 그대로 있습니다/); assert.ok(await app.has('.tech') && !(await app.js(`document.querySelector('.tech').open`)), 'technical words only when asked for'); return t; };
try {
  // ---------- offline: what was decided is kept, also over a restart ----------
  await until(() => app.js('!!document.querySelector(".toolbar")'), 'no app'); mode('offline');
  await open(); await app.click('[data-cat=Talk]'); await app.ready(); await app.click('[data-act=publish]'); assert.match(await failed('offline'), /웹사이트는 바뀌지 않았습니다/); assert.equal(online(), '');
  await app.click('[data-act=end]'); assert.deepEqual((await app.menu())[0], ['웹에 다시 게시…', '게시 안 됨']);
  await app.quit(); app = await start(); await until(async () => (await app.menu())[0][1] === '게시 안 됨', 'the failure is forgotten after a restart');
  await app.menu('웹에 다시 게시…'); await app.step('failed'); assert.match(await app.js(`document.querySelector('.pub iframe').src`), /^mslides-preview:\/\/live\/a-talk\//); mode('ok'); await app.click('[data-act=retry]'); await app.step('done'); assert.match(online(), /Version 1/); await app.click('[data-act=end]');

  // ---------- not signed in, refused ----------
  const update = async (v) => { await app.quit(); save(v); app = await start(); mode('ok'); await until(async () => (await app.menu())[0][0] === '웹 게시 업데이트…', 'not published'); };
  await update('Version 2'); await open(); mode('login'); await app.click('[data-act=publish]'); assert.match(await failed('no-access'), /gh auth login/);
  mode('refused'); await app.click('[data-act=retry]'); await until(async () => (await code()) === 'server-refused', 'not refused'); assert.match(await failed('server-refused'), /Settings → Rules/); assert.match(online(), /Version 1/);
  await app.click('[data-act=preview]'); await app.ready(); assert.equal(await app.text('[data-act=publish]'), '업데이트'); mode('ok'); await app.click('[data-act=publish]'); await app.step('done'); assert.match(online(), /Version 2/); await app.click('[data-act=end]');

  // ---------- the connection ends in the middle: first look, then send only if needed ----------
  await update('Version 3'); await open(); mode('cut'); await app.click('[data-act=publish]'); assert.match(await failed('upload-unknown'), /먼저 도착했는지 확인/); const sent = git('--git-dir', remote, 'rev-parse', 'main');
  mode('ok'); await app.click('[data-act=retry]'); await app.step('done'); assert.equal(git('--git-dir', remote, 'rev-parse', 'main'), sent, 'it had arrived, and was not sent again'); await app.click('[data-act=end]');

  // ---------- the app is closed while it uploads: the upload ends by itself, and the next start knows ----------
  await update('Version 4'); await open(); mode('slow'); await app.click('[data-act=publish]'); await until(() => fs.existsSync(at('pushing')), 'no upload'); assert.ok(JSON.parse(fs.readFileSync(at('data/publish.json'), 'utf8')).running);
  await app.quit(); app = await start(); await until(async () => /웹사이트에 표시되었습니다/.test(await app.text('.toast') ?? ''), 'nothing is said about the upload', 60000); assert.match(online(), /Version 4/); mode('ok'); assert.ok(!JSON.parse(fs.readFileSync(at('data/publish.json'), 'utf8')).running);

  // ---------- something else is online: nothing is replaced, and there is no button for it ----------
  const other = at('other'); fs.cpSync(site, other, { recursive: true });
  await update('Version 5'); cli('site', 'set', '--title', 'From elsewhere', '--site', other); const plan = cli('site', 'push', '--site', other); cli('site', 'push', '--confirm', plan.version, '--site', other); const theirs = git('--git-dir', remote, 'rev-parse', 'main');
  await open(); await app.click('[data-act=publish]'); assert.match(await failed('online-changed'), /지우지 않으려고 멈췄습니다/); assert.equal(git('--git-dir', remote, 'rev-parse', 'main'), theirs); assert.ok(!/덮어|강제/.test(await words()));
  fs.writeFileSync(at('dialogs.json'), JSON.stringify([at('home')])); 
  if (!process.env.MATHSLIDES_APP) { // the folder dialog is replaced in the source only
    await app.click('[data-act=retry]'); await app.see('.pub.card .warn'); assert.match(await app.text('.pub.card .warn'), /아카이브가 아닙니다/); fs.writeFileSync(at('dialogs.json'), JSON.stringify([other])); await app.clickText('.pub.card .plain', '폴더 선택…'); await until(async () => /발표 1개/.test(await app.text('.pub.card')), 'the archive is not shown'); await app.picture('archive'); await app.click('[data-act=use]'); await app.gone('.pub.card');
    if (await app.has('[data-act=preview]')) await app.click('[data-act=preview]');
    await app.ready(); await app.click('[data-act=publish]'); await app.step('done'); assert.match(online(), /Version 5/); assert.match(online('index.html'), /From elsewhere/, 'what was done elsewhere is still there'); await app.click('[data-act=end]');
  } else { await app.click('[data-act=end]'); fs.writeFileSync(at('data/publish.json'), JSON.stringify({ site: other })); cli('publish', file, '--site', other); }

  // ---------- a copy with another id (mslides apply makes such): the user says what it is ----------
  await app.quit(); save('Version 6', 'A talk', 'deck-copy'); app = await start(); await app.menu('웹에 게시…'); await app.see('.need-answer', undefined, 60000); assert.match(await app.text('.need-answer'), /같은 제목의 발표가 이미 게시되어 있습니다/); await app.picture('twin'); assert.ok(!(await app.has('[data-act=publish]')) && !(await app.has('[data-act=again]')), 'nothing can be published before that is decided');
  await app.click('[data-act=same-deck]'); await app.ready(); await until(async () => (await app.js(`document.querySelectorAll('.pub .ch').length`)) === 1, 'the change is not shown'); await app.click('[data-act=publish]'); await app.step('done'); assert.match(online(), /Version 6/); await app.click('[data-act=end]');

  // ---------- taking down without the network ----------
  mode('offline'); await app.menu('게시 관리…'); await app.click('[data-act=unpublish]'); await app.click('[data-act=unpublish-really]'); await app.see('.pub.card [role=alert]', undefined, 60000); assert.match(await app.text('.pub.card'), /아직 공개되어 있습니다/); await app.picture('unpublish-failed'); await app.click('[data-act=keep]');
  assert.ok((await app.menu()).some(([n, s]) => n === '게시 취소 마무리…' && s === '아직 공개됨')); mode('ok'); await app.menu('게시 취소 마무리…'); await app.click('[data-act=unpublish-really]'); await app.gone('.pub', 60000); await until(() => !online(), 'it is still online');
  await pause(300); await app.quit();
  console.log('PASS publishing: offline, signed out, refused, cut off, closed while uploading, changed elsewhere, a copy, taking down later');
} finally { app.child.kill('SIGKILL'); await dev.close(); here.close(); }
