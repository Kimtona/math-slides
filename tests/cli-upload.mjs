/** Uploads that fail, stop halfway or meet something else online. Only git folders and servers on this computer are used. */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { redact } from '../cli/lib/privacy.mjs';
import { listFiles } from '../cli/lib/site.mjs';
import { mslides, mslidesEnv } from './cli-command.mjs';
import { doc, p, t, text } from './site-deck.mjs';
import { makeTempDir } from './tmp-utils.mjs';

const dir = fs.realpathSync(makeTempDir('mathslides-cli-upload-')), at = (...f) => path.join(dir, ...f), TOKEN = `ghp_${'s3Cr'.repeat(9)}`;
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); }), until = async (f, what, ms = 20000) => { for (const s = Date.now(); Date.now() - s < ms;) { const v = await f(); if (v) return v; await pause(20); } throw new Error(`timed out: ${what}`); };
const start = (site, args, env = {}) => { const c = spawn(...mslides(...args, '--json'), { cwd: dir, env: mslidesEnv({ MSLIDES_SITE: site, GIT_CONFIG_GLOBAL: '/dev/null', ...env }) }); let out = '', err = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; }); c.end = new Promise((r) => { c.on('close', (exit, signal) => r({ exit, signal, text: out + err, ...(out ? JSON.parse(out) : {}) })); }); return c; };
const run = (site, args, env) => start(site, args, env).end;
const good = async (site, args, env) => { const r = await run(site, args, env); assert.equal(r.ok, true, `${args.join(' ')}: ${r.text}`); return r; };
const refused = async (code, site, args, env) => { const was = state(site), r = await run(site, args, env); assert.equal(r.errors?.[0].code, code, `${args.join(' ')}: ${r.text}`); assert.ok(r.errors[0].fix); assert.equal(state(site), was, 'what was confirmed here stays'); return r.errors[0]; };
const state = (s) => JSON.stringify(['data', 'public'].flatMap((h) => listFiles(path.join(s, h)).map((f) => [h, f, fs.readFileSync(path.join(s, h, f)).toString('base64')])));
const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } }).trim(), head = (remote) => git('--git-dir', remote, 'for-each-ref', '--format=%(objectname)', 'refs/heads/main');
const bare = (name) => { const r = at(name); git('init', '-q', '--bare', r); return r; }, hook = (remote, name, body) => { const f = path.join(remote, 'hooks', name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return () => fs.rmSync(f); };
const small = (id, title) => ({ format: 'mathslides', version: 1, deck: { version: 1, id, title, slides: [{ id: 'a', background: '#ffffff', notes: 'PRIVATE NOTE', elements: [text('title', 80, 60, 900, doc(p(t(title))))] }] }, assets: {} });
const copy = (from, name) => { fs.cpSync(from, at(name), { recursive: true }); return at(name); }, confirmAll = async (site, env) => good(site, ['site', 'push', '--confirm', (await good(site, ['site', 'push'], env)).version], env);
const intro = (site, x) => good(site, ['site', 'set', '--intro', x]), upload = async (site, env) => (await good(site, ['site', 'status'], env)).upload, record = (site) => JSON.parse(fs.readFileSync(path.join(site, '.mslides/upload.json'), 'utf8'));
const parts = []; const part = (name, fn) => parts.push([name, fn]);

const base = at('base'); // one archive with two decks, never uploaded; every part works on copies
fs.writeFileSync(at('one.mslides'), JSON.stringify(small('deck-one', 'First talk'))); fs.writeFileSync(at('two.mslides'), JSON.stringify(small('deck-two', 'Second talk')));
await good(base, ['site', 'init', 'base', '--url', 'https://slides.example.org/']); for (const f of ['one', 'two']) await good(base, ['publish', `${f}.mslides`, '--category', 'Talk', '--date', '2026-01']);
const place = async (name, remote = bare(`${name}.git`)) => { const site = copy(base, name); await good(site, ['site', 'set', '--remote', remote]); return { site, remote }; };

part('confirmed, uploaded and shown are three things', async () => {
  const { site, remote } = await place('stages'), web = at('web'); let serving = null; // the web site is a copy that is made later, like on GitHub Pages
  const server = http.createServer((q, r) => { const f = path.join(web, q.url.endsWith('/') ? `${q.url}index.html` : q.url); assert.equal(q.headers['user-agent'], 'mslides'); if (!serving || !fs.existsSync(f)) { r.writeHead(404); r.end('no'); } else r.end(fs.readFileSync(f)); });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); }); const url = `http://127.0.0.1:${server.address().port}/`; await good(site, ['site', 'set', '--url', url]);
  const deploy = () => { fs.rmSync(web, { recursive: true, force: true }); fs.mkdirSync(web); execFileSync('sh', ['-c', `git --git-dir "${remote}" archive main | tar -x -C "${web}"`]); serving = true; };
  const now = async () => { const s = await good(site, ['site', 'status']); return [s.upload.state, s.web.state]; };
  try {
    assert.deepEqual(await now(), ['never', 'unchecked']); assert.equal((await good(site, ['status', 'one.mslides'])).stage, 'confirmed');
    const d = await good(site, ['publish', 'one.mslides', '--event', 'E', '--draft']); assert.deepEqual(await now(), ['never', 'unchecked'], 'a draft is not even confirmed'); await good(site, ['site', 'draft', 'confirm', d.draft.version]);
    const sent = await good(site, ['site', 'push', '--confirm', d.draft.version]); assert.equal(sent.version, d.draft.version, 'the version of the preview is the version that is sent');
    assert.deepEqual(git('--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main').split('\n').sort(), listFiles(path.join(site, 'public')));
    for (const f of listFiles(path.join(site, 'public'))) assert.ok(execFileSync('git', ['--git-dir', remote, 'cat-file', 'blob', `main:${f}`]).equals(fs.readFileSync(path.join(site, 'public', f))), f);
    assert.deepEqual(await now(), ['uploaded', 'not-yet']); assert.equal((await good(site, ['status', 'one.mslides'])).stage, 'uploaded'); deploy(); assert.deepEqual(await now(), ['uploaded', 'live']);
    await good(site, ['publish', 'one.mslides', '--event', 'F']); assert.deepEqual(await now(), ['waiting', 'live']); const s = await good(site, ['site', 'status', '--local']); assert.deepEqual([s.waiting, s.web.state], [{ add: [], update: ['first-talk'], remove: [] }, 'unchecked']); assert.equal((await good(site, ['status', 'one.mslides'])).stage, 'confirmed'); assert.equal((await good(site, ['status', 'two.mslides'])).stage, 'uploaded');
    await confirmAll(site); await refused('other-version', site, ['site', 'push', '--confirm', d.draft.version]); assert.deepEqual(await now(), ['uploaded', 'not-yet'], 'the old page is not taken for the new one'); deploy(); assert.deepEqual(await now(), ['uploaded', 'live']);
    await good(site, ['unpublish', 'second-talk']); assert.equal((await good(site, ['status', 'two.mslides'])).stillOnline, true); await confirmAll(site); assert.equal((await good(site, ['status', 'two.mslides'])).stillOnline, false); assert.deepEqual(await now(), ['uploaded', 'not-yet']); deploy(); assert.deepEqual(await now(), ['uploaded', 'live']);
    server.closeAllConnections(); await new Promise((r) => { server.close(r); }); assert.deepEqual(await now(), ['uploaded', 'unreachable']);
    // nothing private is in the objects that were sent
    const all = execFileSync('sh', ['-c', `cd "${remote}" && git cat-file --batch-all-objects --batch`], { maxBuffer: 1 << 28 }).toString('latin1'); for (const w of ['PRIVATE NOTE', 'deck-one', dir, 'mslides-upload', 'mslides-draft', 'archive.json']) assert.ok(!all.includes(w), w);
  } finally { server.closeAllConnections(); server.close(); }
});

part('two computers', async () => {
  const { site: a, remote } = await place('two-a'); await confirmAll(a); const b = copy(a, 'two-b');
  await intro(a, 'from A'); await confirmAll(a); const fromA = head(remote); await intro(b, 'from B');
  await refused('online-changed', b, ['site', 'push']); await refused('online-changed', b, ['site', 'push', '--confirm', (await good(b, ['site', 'status', '--local'])).confirmed.version]); assert.equal(head(remote), fromA, 'what A sent stays'); assert.equal((await upload(b)).state, 'online-changed'); assert.ok(fs.readFileSync(path.join(b, 'public/index.html'), 'utf8').includes('from B'));
  // both at the same moment: each has looked and seen nothing new; the server takes one of them
  const c = copy(a, 'two-c'); await intro(a, 'A again'); await intro(c, 'C'); const gate = at('gate'), off = hook(remote, 'pre-receive', `touch "${gate}.$$"; i=0; while [ ! -e "${gate}" ] && [ $i -lt 400 ]; do sleep 0.05; i=$((i+1)); done`);
  const both = await Promise.all([a, c].map(async (s) => ({ s, v: (await good(s, ['site', 'push'])).version }))), going = both.map(({ s, v }) => start(s, ['site', 'push', '--confirm', v])); await until(() => fs.readdirSync(dir).filter((f) => /^gate\.\d+$/.test(f)).length === 2, 'both are sending'); fs.writeFileSync(gate, '');
  const ends = await Promise.all(going.map((g) => g.end)), winner = ends.findIndex((e) => e.ok); assert.deepEqual(ends.map((e) => e.errors?.[0].code ?? 'sent').sort(), ['online-changed', 'sent']); off();
  assert.equal(head(remote), record(both[winner].s).online.commit); assert.equal((await upload(both[1 - winner].s)).state, 'online-changed');
  // somebody edits the page on GitHub, or removes the branch
  const w = at('edit'); git('clone', '-q', '-b', 'main', remote, w); fs.appendFileSync(path.join(w, 'index.html'), '<!-- -->'); git('-C', w, '-c', 'user.name=x', '-c', 'user.email=x@localhost', 'commit', '-qam', 'x'); git('-C', w, 'push', '-q'); const edited = head(remote); await refused('online-changed', both[winner].s, ['site', 'push']); assert.equal(head(remote), edited);
  git('--git-dir', remote, 'update-ref', '-d', 'refs/heads/main'); assert.equal((await upload(both[winner].s)).state, 'online-empty'); await confirmAll(both[winner].s); assert.equal((await upload(both[winner].s)).state, 'uploaded', 'an empty branch takes nothing away from anyone');
});

const deckOnce = { format: 'mathslides', version: 1, deck: { version: 1, id: 'deck-at-once', title: 'At once', slides: [{ id: 'a', background: '#ffffff', notes: '', elements: [] }] }, assets: {} };
part('an archive from before there was a record', async () => {
  const { site, remote } = await place('older'); await confirmAll(site); fs.rmSync(path.join(site, '.mslides'), { recursive: true }); const list = path.join(site, 'data/archive.json'), s = JSON.parse(fs.readFileSync(list, 'utf8')); for (const d of s.decks) delete d.content; fs.writeFileSync(list, `${JSON.stringify(s, null, 1)}\n`);
  const behind = copy(site, 'older-behind'), online = head(remote); assert.equal((await upload(site)).state, 'uploaded', 'the same content: recognised'); assert.equal(record(site).online.commit, online); await intro(site, 'later'); assert.equal((await upload(site)).state, 'waiting'); await confirmAll(site);
  // changed at once, before anybody has asked what is online: what was there before the change is recognised, whatever it was changed with
  for (const [name, change] of [['older-change', (d) => intro(d, 'at once')], ['older-draft', async (d) => { const f = at('once.mslides'); fs.writeFileSync(f, JSON.stringify(deckOnce)); const r = await good(d, ['publish', f, '--draft', '--category', 'Talk', '--date', '2026-01']); await good(d, ['site', 'draft', 'confirm', r.draft.version]); }]]) {
    const { site: d, remote: r } = await place(name); await confirmAll(d); fs.rmSync(path.join(d, '.mslides'), { recursive: true }); const twin = copy(d, `${name}-twin`); await change(d); await intro(d, 'and once more'); await confirmAll(d); assert.equal((await upload(d)).state, 'uploaded');
    await intro(twin, 'too late'); const there = head(r); await refused('online-unknown', twin, ['site', 'push']); assert.equal(head(r), there, 'what the other copy sent stays');
  }
  await intro(behind, 'x'); const now = head(remote); await refused('online-unknown', behind, ['site', 'push']); assert.equal((await upload(behind)).state, 'online-unknown'); assert.equal(head(remote), now);
});

part('killed before, while and after it arrives', async () => {
  for (const [when, arrives] of [['pre-receive', true], ['pre-receive', false], ['post-receive', true]]) {
    const name = `killed-${when}-${arrives}`, { site, remote } = await place(name); await confirmAll(site); await intro(site, 'new'); const was = head(remote), here = at(`${name}.here`), go = at(`${name}.go`), plan = await good(site, ['site', 'push']);
    const off = hook(remote, when, `touch "${here}"; i=0; while [ ! -e "${go}" ] && [ $i -lt 400 ]; do sleep 0.05; i=$((i+1)); done; ${arrives ? 'exit 0' : 'exit 1'}`), c = start(site, ['site', 'push', '--confirm', plan.version]); await until(() => fs.existsSync(here), 'sending');
    assert.equal((await run(site, ['site', 'push'])).errors[0].code, 'uploading', 'one at a time'); assert.equal((await upload(site)).state, 'uploading');
    c.kill('SIGKILL'); await c.end; assert.equal(record(site).tries.at(-1).version, plan.version, 'written down before it was sent'); fs.writeFileSync(go, ''); await pause(600); off();
    // The server may have finished what the killed command began. Either way the truth is found out, and sending again is right.
    const there = head(remote) !== was; if (arrives) assert.ok(there, 'this one arrived'); else assert.ok(!there); const s = await upload(site); assert.equal(s.state, there ? 'uploaded' : 'waiting'); const again = await good(site, ['site', 'push', '--confirm', plan.version]); assert.equal(again.sent, !there, 'never twice'); assert.equal((await upload(site)).state, 'uploaded'); assert.equal(git('--git-dir', remote, 'rev-list', '--count', 'main'), '1');
  }
  // The command was killed, the archive was changed again, and only then does the server finish the old upload: it is still ours.
  const { site, remote } = await place('late'); await confirmAll(site); await intro(site, 'one'); const here = at('late.here'), go = at('late.go'), off = hook(remote, 'pre-receive', `touch "${here}"; i=0; while [ ! -e "${go}" ] && [ $i -lt 600 ]; do sleep 0.05; i=$((i+1)); done`), v = (await good(site, ['site', 'push'])).version, c = start(site, ['site', 'push', '--confirm', v]), was = head(remote);
  await until(() => fs.existsSync(here), 'sending'); c.kill('SIGKILL'); await c.end; await intro(site, 'two'); assert.equal((await upload(site)).state, 'waiting'); fs.writeFileSync(go, ''); await until(() => head(remote) !== was, 'the old upload arrives'); off();
  const s = await upload(site); assert.deepEqual([s.state, s.version], ['waiting', v]); await confirmAll(site); assert.equal((await upload(site)).state, 'uploaded'); assert.deepEqual(record(site).tries, []);
});

part('refused, cut off, no answer', async () => {
  const backend = path.join(git('--exec-path'), 'git-http-backend'), remote = bare('http.git'); git('--git-dir', remote, 'config', 'http.receivepack', 'true'); let mode = 'ok'; const seen = [], sockets = new Set();
  const server = http.createServer((q, r) => {
    const [name, query = ''] = q.url.split('?'), writes = query.includes('receive-pack') || name.endsWith('receive-pack'), post = q.method === 'POST'; seen.push([q.method, writes, q.headers.authorization]);
    if (mode === 'hang') return; if (writes && mode === 'readonly') { r.writeHead(403); r.end(); return; } if (mode === 'login' && !q.headers.authorization) { r.writeHead(401, { 'www-authenticate': 'Basic realm="x"' }); r.end(); return; } if (mode === 'login') { r.writeHead(401, { 'www-authenticate': 'Basic realm="x"' }); r.end(`bad token ${TOKEN}`); return; }
    if (writes && post && mode === 'cut-before') { q.socket.destroy(); return; }
    const c = spawn(backend, [], { env: { ...process.env, GIT_PROJECT_ROOT: dir, GIT_HTTP_EXPORT_ALL: '1', PATH_INFO: name.replace('/x/y.git', '/http.git'), QUERY_STRING: query, REQUEST_METHOD: q.method, CONTENT_TYPE: q.headers['content-type'] ?? '', REMOTE_USER: 'x', REMOTE_ADDR: '127.0.0.1', ...(q.headers['content-encoding'] ? { HTTP_CONTENT_ENCODING: q.headers['content-encoding'] } : {}), ...(q.headers['git-protocol'] ? { GIT_PROTOCOL: q.headers['git-protocol'] } : {}) } }), out = [];
    c.stdin.on('error', () => {}); q.pipe(c.stdin); c.stdout.on('data', (d) => out.push(d)); c.on('close', () => { if (writes && post && mode.startsWith('cut-after')) { if (mode === 'cut-after-gone') mode = 'dead'; q.socket.destroy(); return; } const b = Buffer.concat(out), i = b.indexOf('\r\n\r\n'), h = b.subarray(0, i).toString().split('\r\n').map((l) => l.split(': ')); r.writeHead(Number(h.find(([k]) => k === 'Status')?.[1].slice(0, 3) ?? 200), Object.fromEntries(h.filter(([k]) => k !== 'Status'))); r.end(b.subarray(i + 4)); });
  });
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); if (mode === 'dead') s.destroy(); }); await new Promise((r) => { server.listen(0, '127.0.0.1', r); }); const host = `127.0.0.1:${server.address().port}`;
  // For mslides this is github.com; git of this test sends it to the server above, with a token in the address, as some people set it up.
  const env = { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: `url.http://me:${TOKEN}@${host}/.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/', GIT_CONFIG_KEY_1: 'credential.helper', GIT_CONFIG_VALUE_1: '', GIT_TRACE_CURL: '1', GIT_TRACE: '1', NO_PROXY: '127.0.0.1' }, texts = [];
  const { site } = await place('http', 'https://github.com/x/y.git'), call = async (...a) => { const r = await run(site, a, env); texts.push(r.text); return r; }, check = async () => { const was = head(remote), n = seen.length, r = await call('site', 'check'); assert.equal(head(remote), was); assert.ok(!seen.slice(n).some(([m, w]) => m === 'POST' && w), 'the check sends nothing'); return Object.fromEntries(r.steps.map((s) => [s.what, s.state])); };
  try {
    assert.deepEqual(await check(), { git: 'ok', address: 'ok', archive: 'ok', reading: 'ok', repository: 'ok', writing: 'ok', rules: 'unconfirmed' }); mode = 'readonly'; assert.equal((await check()).writing, 'failed'); mode = 'login'; assert.equal((await check()).reading, 'failed'); mode = 'ok';
    const sendIt = async () => { const v = (await call('site', 'push')).version; return { v, set: (m) => { mode = m; }, go: () => call('site', 'push', '--confirm', v) }; };
    let s = await sendIt(); assert.equal((await s.go()).sent, true); const done = head(remote); await intro(site, 'n1');
    for (const [m, code] of [['readonly', 'no-access'], ['login', 'no-access'], ['cut-before', 'offline'], ['dead', 'offline']]) { s = await sendIt(); const kept = state(site); s.set(m); const r = await s.go(); assert.equal(r.errors?.[0].code, code, `${m}: ${r.text}`); assert.equal(state(site), kept); mode = 'ok'; assert.equal(head(remote), done); const u = await call('site', 'status'); assert.ok(['failed', 'waiting'].includes(u.upload.state), `${m}: ${u.upload.state}`); }
    s = await sendIt(); s.set('cut-after'); assert.equal((await s.go()).sent, true, 'it arrived although the answer was lost'); mode = 'ok'; assert.equal((await call('site', 'status')).upload.state, 'uploaded');
    await intro(site, 'n2'); s = await sendIt(); s.set('cut-after-gone'); let r = await s.go(); assert.equal(r.errors[0].code, 'upload-unknown'); r = await call('site', 'status'); assert.equal(r.upload.state, 'unknown'); assert.equal(r.upload.problem.code, 'offline'); mode = 'ok'; r = await call('site', 'status'); assert.equal(r.upload.state, 'uploaded', 'found out when the connection is back'); assert.equal((await s.go()).sent, false);
    // no answer at all: it ends by itself
    mode = 'hang'; const t0 = Date.now(); r = await call('site', 'push'); assert.equal(r.errors[0].code, 'offline'); assert.ok(Date.now() - t0 < 40000); mode = 'ok';
    // how git signs in is nowhere: not in an answer, not in a message, not in any file of the archive
    assert.ok(seen.some(([, , a]) => a), 'git did sign in'); const secret = [TOKEN, Buffer.from(`me:${TOKEN}`).toString('base64'), 's3Cr']; for (const x of [...texts, ...listFiles(site).map((f) => fs.readFileSync(path.join(site, f), 'latin1')), ...listFiles(remote).map((f) => fs.readFileSync(path.join(remote, f), 'latin1'))]) for (const w of secret) assert.ok(!x.includes(w), `${w} in ${x.slice(0, 300)}`);
  } finally { for (const x of sockets) x.destroy(); server.close(); }
  for (const u of [`https://${TOKEN}@github.com/x/y.git`, 'ssh://me:pw@example.org/x.git', `https://example.org/x.git?access_token=abc`, `https://example.org/${TOKEN}/x.git`]) await refused('usage', site, ['site', 'set', '--remote', u]); for (const u of ['git@github.com:x/y.git', 'ssh://git@github.com/x/y.git']) await good(site, ['site', 'set', '--remote', u]);
  const said = redact(`fatal: unable to access 'https://me:${TOKEN}@github.com/x/': token=abcdef, Authorization: Basic bWU6cHc= ${TOKEN}`); assert.ok(said.startsWith("fatal: unable to access 'https://github.com/x/': ")); for (const w of ['me:', 's3Cr', 'abcdef', 'bWU6cHc']) assert.ok(!said.includes(w), said); assert.equal(redact('password authentication was removed'), 'password authentication was removed');
});

part('the check says what it cannot know, and git is missing', async () => {
  const { site, remote } = await place('check'), steps = async (env) => Object.fromEntries((await good(site, ['site', 'check'], env)).steps.map((s) => [s.what, s.state])); assert.equal((await steps()).writing, 'unconfirmed', 'only GitHub is known to answer this without an upload'); assert.equal(head(remote), '');
  const empty = at('no-programs'); fs.mkdirSync(empty); const none = await good(site, ['site', 'check'], { PATH: empty }); assert.deepEqual([none.ready, none.steps.map((s) => [s.what, s.state])], [false, [['git', 'failed']]]); await refused('no-git', site, ['site', 'push'], { PATH: empty });
  await good(site, ['site', 'set', '--remote', at('nowhere.git')]); assert.equal((await steps()).reading, 'failed'); const other = bare('other.git'), w = at('other'); git('init', '-q', '-b', 'main', w); fs.writeFileSync(path.join(w, 'README.md'), 'x'); git('-C', w, 'add', '.'); git('-C', w, '-c', 'user.name=x', '-c', 'user.email=x@localhost', 'commit', '-qm', 'x'); git('-C', w, 'push', '-q', other, 'main'); await good(site, ['site', 'set', '--remote', other]); assert.equal((await steps()).repository, 'failed'); await refused('not-this-site', site, ['site', 'push']);
});

part('the record cannot be written', async () => {
  const { site, remote } = await place('no-record'); await confirmAll(site); await intro(site, 'n'); const v = (await good(site, ['site', 'push'])).version, was = head(remote), own = path.join(site, '.mslides'); fs.mkdirSync(path.join(own, 'x')); fs.chmodSync(own, 0o500);
  try { const r = await run(site, ['site', 'push', '--confirm', v]); assert.equal(r.errors[0].code, 'cannot-write', r.text); assert.equal(head(remote), was, 'not sent when it cannot be written down first'); } finally { fs.chmodSync(own, 0o700); }
  assert.equal((await good(site, ['site', 'push', '--confirm', v])).sent, true);
});

const wanted = process.argv.slice(2), lanes = [[], [], []]; let bad = 0; parts.filter(([n]) => !wanted.length || wanted.some((w) => n.includes(w))).forEach((x, i) => lanes[i % 3].push(x));
await Promise.all(lanes.map(async (lane) => { for (const [name, fn] of lane) { const s = Date.now(); try { await fn(); console.log(`PASS ${name} (${((Date.now() - s) / 1000).toFixed(0)} s)`); } catch (e) { bad++; console.log(`FAIL ${name}\n${e.stack.split('\n').slice(0, 14).join('\n').slice(0, 1800)}`); } } }));
if (bad) process.exit(1);
console.log('PASS uploads');
