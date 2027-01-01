/**
 * Publishing from the app (docs/PROJECT_STATUS.md, "The publishing window"). All of it is done by the command `mslides`, in a process of its
 * own. The page can only ask for one of the ACTIONS below: it never gives a command, an option or the path of a file, and what it does give is
 * checked here. Nothing goes online but by `publish`, `upload` and `unpublish`, and those need the version that the user has seen.
 *
 * What is kept: userData/publish.json has the folder of the archive, the upload that is under way, and why the last one failed. What was confirmed and sent is known to
 * the archive itself (cli/lib/upload.mjs). Copies of the deck are in a private temporary folder until the app quits.
 */
const { app, dialog, ipcMain, protocol, shell, BrowserWindow } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MINUTE = 60_000;
const TEST = process.env.MATHSLIDES_TEST_HIDDEN === '1', PACE = TEST ? 0.02 : 1; // tests do not wait for minutes, and never open a browser
const SCHEME = 'mslides-preview';
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/, VERSION = /^[0-9a-f]{10}$/;
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

// ---------- the command ----------
const inApp = path.join(process.resourcesPath ?? '', 'bin/mslides'), inSource = path.join(__dirname, '../cli/mslides.mjs');
const commandPath = () => (app.isPackaged ? inApp : inSource);
/** The command is a part of the app for macOS only; from the source it works everywhere. */
const available = () => fs.existsSync(commandPath());
const running = new Set();
/** Runs `mslides`. `stays`: an upload is not stopped when the app quits; its result is looked up the next time. */
function mslides(args, { limit = 4 * MINUTE, stays = false, started } = {}) {
  const env = { ...process.env, PATH: [process.env.PATH, '/usr/bin', '/bin', '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(path.delimiter) };
  delete env.MSLIDES_SITE; // the archive is always named
  const [program, before] = app.isPackaged ? [inApp, []] : [process.execPath, [inSource]];
  if (!app.isPackaged) env.ELECTRON_RUN_AS_NODE = '1';
  return new Promise((resolve) => {
    const failed = (code, message) => resolve({ ok: false, errors: [{ code, message }] });
    const child = spawn(program, [...before, ...args, '--json'], { env, cwd: os.tmpdir(), stdio: ['ignore', 'pipe', 'pipe'], detached: stays }), out = [];
    let said = '', late = false;
    const timer = setTimeout(() => { late = true; child.kill(); }, limit);
    if (!stays) running.add(child);
    started?.(child);
    child.stdout.on('data', (d) => out.push(d)); child.stderr.on('data', (d) => { said = (said + d).slice(-2000); });
    child.on('error', (e) => { clearTimeout(timer); running.delete(child); failed('no-command', e.message); });
    child.on('close', () => {
      clearTimeout(timer); running.delete(child);
      let answer;
      try { answer = JSON.parse(Buffer.concat(out).toString('utf8')); } catch { /* stopped, or broken */ }
      if (answer) resolve(answer); else failed(late ? 'late' : 'stopped', said || 'the command ended without an answer');
    });
  });
}
/** One command of the archive after the other. An upload runs beside them: it does not hold the archive. */
let line = Promise.resolve();
const inLine = (work) => { const turn = line.then(work, work); line = turn.catch(() => {}); return turn; };

// ---------- what is kept ----------
const stateFile = () => path.join(app.getPath('userData'), 'publish.json');
function state() { try { const s = JSON.parse(fs.readFileSync(stateFile(), 'utf8')); return s && typeof s === 'object' ? s : {}; } catch { return {}; } }
function keep(change) {
  const file = stateFile(), tmp = `${file}.${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, JSON.stringify({ ...state(), ...change }), { mode: 0o600 }); fs.renameSync(tmp, file); } finally { fs.rmSync(tmp, { force: true }); }
}
let work = null; // the private folder: the deck as it was last given, its drawing, and the archive that is used before there is one
const own = (name) => path.join(work ??= fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mslides-app-')), name);
const drawn = () => { fs.mkdirSync(own('drawn'), { recursive: true, mode: 0o700 }); return own('drawn'); };
const deckFile = () => own('deck.mslides'), trial = () => own('archive');
const write = (file, text) => { fs.rmSync(file, { force: true }); fs.writeFileSync(file, text, { mode: 0o600, flag: 'wx' }); };
const isArchive = (dir) => typeof dir === 'string' && (fs.existsSync(path.join(dir, 'data/archive.json')) || fs.existsSync(path.join(dir, '.next/ready')));
const archive = () => { const { site } = state(); return isArchive(site) ? site : null; };
/** Before something is connected, drafts are made in an archive that only exists until the app quits. */
async function anyArchive() {
  if (archive()) return archive();
  if (!isArchive(trial())) { const r = await mslides(['site', 'init', trial()]); if (!r.ok) throw r; }
  return trial();
}
/** The trial archive becomes the real one, as it is: a draft in it stays valid, and what was seen stays what is confirmed. */
function adopt() {
  const home = app.getPath('home');
  let place;
  for (let i = 1; ; i++) { place = path.join(home, `MathSlides Archive${i > 1 ? ` ${i}` : ''}`); if (!fs.lstatSync(place, { throwIfNoEntry: false })) break; }
  try { fs.renameSync(trial(), place); } catch (e) { if (e.code !== 'EXDEV') throw e; fs.cpSync(trial(), place, { recursive: true, errorOnExist: true, force: false }); fs.rmSync(trial(), { recursive: true, force: true }); }
  keep({ site: place });
  return place;
}

// ---------- the preview ----------
/** mslides-preview://<name>/ shows one folder of the archive in the window, read only. Nothing listens on the network. */
const roots = new Map();
const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', json: 'application/json', txt: 'text/plain; charset=utf-8', webp: 'image/webp', svg: 'image/svg+xml', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf' };
protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
function serve({ url }) {
  const none = () => new Response('', { status: 404 });
  try {
    const { host, pathname } = new URL(url), root = roots.get(host), base = root && fs.realpathSync(root);
    if (!base) return none();
    let file = path.join(base, decodeURIComponent(pathname));
    if (fs.statSync(file).isDirectory()) { if (!pathname.endsWith('/')) return Response.redirect(`${SCHEME}://${host}${pathname}/`, 301); file = path.join(file, 'index.html'); }
    if (!fs.realpathSync(file).startsWith(base + path.sep)) return none();
    return new Response(fs.readFileSync(file), { headers: { 'content-type': TYPES[path.extname(file).slice(1)] ?? 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
  } catch { return none(); }
}
const show = (name, folder) => { roots.set(name, folder); return `${SCHEME}://${name}/`; };

// ---------- what the page may give ----------
const wrong = (what) => { throw { ok: false, errors: [{ code: 'usage', message: `${what} is not possible` }] }; };
const textOf = (v, what, max = 2000) => (typeof v === 'string' && v.length <= max && !v.includes('\0') ? v : wrong(what));
const versionOf = (v) => (VERSION.test(v) ? v : wrong('the version')), slugOf = (v) => (typeof v === 'string' && SLUG.test(v) ? v : wrong('the address'));
/** https://github.com/<owner>/<name>, as people copy it, as the address for git and the address of the web site. */
function github(v) {
  const m = /^(?:https:\/\/)?(?:www\.)?github\.com\/([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(textOf(v, 'the repository').trim());
  if (!m) wrong('the repository');
  const [, owner, name] = m, host = `${owner.toLowerCase()}.github.io`;
  return { remote: `https://github.com/${owner}/${name}.git`, url: name.toLowerCase() === host ? `https://${host}/` : `https://${host}/${name}/` };
}

// ---------- publishing: one job at a time; it goes on when the window is closed ----------
/** { kind: publish | upload | unpublish | look, slug, title, version, step: confirm | look | upload | web | done | failed, at, slow, error } */
let job = null, tell = () => {};
const say = (change) => { job = { ...job, ...change }; tell(job); return job; };
const busy = () => !!job && !['web', 'done', 'failed'].includes(job.step);
function begin(kind, { slug, title, version }) { if (busy()) wrong('a second publication at the same time'); return say({ id: (job?.id ?? 0) + 1, kind, slug, title, version, step: 'confirm', at: null, slow: false, only: false, error: null }); }
const failed = (r) => {
  const { step, version } = job, error = r.errors?.[0] ?? { code: 'internal', message: String(r?.message ?? r) };
  // Also a failure before anything was sent, e.g. without a connection, is still to be seen after the app was closed.
  if (step !== 'confirm') keep({ failed: { site: archive(), version, code: error.code, message: error.message } });
  return say({ step: 'failed', at: step, error });
};
async function send(dir, version) {
  say({ step: 'upload', version });
  keep({ running: { slug: job.slug, title: job.title, kind: job.kind, version } }); // should the app be closed now, the result is looked up when it starts
  const r = await mslides(['site', 'push', '--confirm', version, '--site', dir], { limit: 15 * MINUTE, stays: true });
  keep({ running: null });
  return r.ok ? arrived(dir) : failed(r);
}
function arrived(dir) { keep({ failed: null }); const now = say({ step: 'web', slow: false }); void watch(dir, now.id); return now; }
/** Waits until the web site shows it. Nothing depends on it: the upload is done. */
async function watch(dir, id) {
  const start = Date.now(), mine = () => job?.id === id && job.step === 'web';
  for (let pause = 4000; mine(); pause = Math.min(30_000, pause * 1.5)) {
    await wait(pause * PACE);
    if (!mine()) return;
    const r = await mslides(['site', 'status', '--web', '--site', dir], { limit: 2 * MINUTE });
    if (!mine()) return;
    if (r.ok && r.web.state === 'live') { say({ step: 'done' }); return; }
    if (Date.now() - start > 3 * MINUTE * PACE && !job.slow) say({ slow: true });
    if (Date.now() - start > 20 * MINUTE * PACE) return;
  }
}
/** Did an upload arrive whose answer is not known? `again`: if not, send it once more. */
async function look(dir, version, again) {
  say({ step: 'look' });
  for (const end = Date.now() + 15 * MINUTE; ;) {
    const r = await mslides(['site', 'status', '--site', dir], { limit: 3 * MINUTE });
    if (!r.ok) { keep({ running: null }); return failed(r); }
    const { state: is, problem, failed: was } = r.upload;
    if (is === 'uploading' && Date.now() < end) { await wait(2000 * (TEST ? 0.2 : 1)); continue; }
    keep({ running: null });
    if (is === 'uploaded') return arrived(dir);
    if (problem) return failed({ errors: [problem] });
    if (['online-changed', 'online-unknown'].includes(is)) return failed({ errors: [{ code: is, message: 'what is online was not sent from here' }] });
    return again ? send(dir, version) : failed({ errors: [{ code: was?.code ?? 'interrupted', message: 'the upload did not arrive' }] });
  }
}
/** From here on the page is answered by events; an unexpected fault ends the job as well. */
const go = (promise) => { promise.catch((e) => { keep({ running: null }); failed(e); }); return { ok: true, job }; };

let draft = null, drawing = null, asked = 0; // the draft of this app, the command that is making one, and how many were asked for
const needArchive = () => archive() ?? wrong('this without an archive');
async function discard() { const d = draft; draft = null; if (d) { await mslides(['site', 'draft', 'discard', d.version, '--site', d.dir]); roots.delete(`draft-${d.version}`); } }

const ACTIONS = {
  /** What is published, as far as this computer knows. Asks nobody. */
  async overview() {
    if (!available()) return { ok: true, available: false };
    const dir = archive();
    if (!dir) return { ok: true, available: true, site: null, job };
    const r = await inLine(() => mslides(['site', 'list', '--site', dir]));
    if (!r.ok) return { ...r, available: true };
    const { title, remote, url, decks, retiredDecks, version, upload, waiting } = r, github = /^https:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?$/.exec(remote)?.[1] ?? null;
    const was = state().failed, failure = was && was.site === dir && was.version === version ? { code: was.code, message: was.message } : null;
    return { ok: true, available: true, job, site: { failure, dir, title, url, connected: !!remote && !!url, github, decks, retired: retiredDecks, version, upload, waiting, live: show('live', path.join(dir, 'public')) } };
  },
  /** When the app starts: an upload that was under way when it was closed. */
  async resume() {
    const { running: was } = state(), dir = archive();
    if (!was || busy()) return { ok: true, job: null };
    if (!dir) { keep({ running: null }); return { ok: true, job: null }; }
    begin(was.kind === 'unpublish' ? 'unpublish' : 'upload', was);
    return go(look(dir, was.version, false));
  },
  /** Has the deck changed since it was published? */
  async status({ text }) {
    const dir = needArchive();
    return inLine(() => { write(deckFile(), textOf(text, 'the deck', 1 << 29)); return mslides(['status', deckFile(), '--drawn', drawn(), '--site', dir]); });
  },
  /** The page as it would be. Without `text` the slides are the ones of the last time. */
  async draft({ text, file, info, allow }, win) {
    const args = [];
    for (const k of ['title', 'category', 'date', 'tags', 'event', 'abstract']) if (info[k] !== undefined) args.push(`--${k}=${textOf(info[k], k)}`);
    if (info.slug !== undefined) args.push(`--slug=${textOf(info.slug, 'the address', 200)}`);
    if (info.update !== undefined) args.push(`--update=${slugOf(info.update)}`);
    if (info.isNew) args.push('--new');
    if (!Array.isArray(allow) || !allow.every((a) => /^[a-z-]+:[0-9a-f]{8}$/.test(a))) wrong('what is allowed');
    if (allow.length) args.push(`--allow=${allow.join()}`);
    const turn = ++asked;
    drawing?.kill(); // only the newest one counts
    return inLine(async () => {
      if (text !== undefined) write(deckFile(), textOf(text, 'the deck', 1 << 29)); else if (!fs.existsSync(deckFile())) wrong('a draft without a deck');
      if (turn !== asked) return wrong('an older draft');
      const dir = await anyArchive();
      const r = await mslides(['publish', deckFile(), '--draft', '--show-blocked', `--source=${file ? textOf(file, 'the file') : ''}`, '--drawn', drawn(), '--site', dir, ...args], { started: (c) => { drawing = c; } });
      drawing = null;
      if (!r.ok) return r;
      const old = draft, { version } = r.draft;
      draft = { dir, version, slug: r.draft.slug };
      if (old && (old.version !== version || old.dir !== dir)) { roots.delete(`draft-${old.version}`); await mslides(['site', 'draft', 'discard', old.version, '--site', old.dir]); }
      const seen = win.webContents.mainFrame.frames.find((f) => f.url.startsWith(`${SCHEME}://draft-`)); // where the user is in the preview
      return { ok: true, draft: r.draft, at: seen ? new URL(seen.url).hash : '', preview: show(`draft-${version}`, path.join(dir, '.mslides/drafts', version, 'public')) };
    });
  },
  /** Confirms the draft that was seen, and uploads it. `only`: without the upload. `text`: the deck as it is now. */
  async publish({ version, text, title, only }) {
    versionOf(version);
    if (draft?.version !== version) wrong('a draft that was not shown');
    if (!archive() && !only) wrong('this before it is connected');
    const { dir, slug } = draft, now = own('now.mslides');
    begin('publish', { version, slug, title: textOf(title, 'the title') });
    return go((async () => {
      const place = dir === trial() ? adopt() : dir;
      draft.dir = place;
      roots.set(`draft-${version}`, path.join(place, '.mslides/drafts', version, 'public')); // the window goes on showing it
      const r = await inLine(() => { write(now, textOf(text, 'the deck', 1 << 29)); return mslides(['site', 'draft', 'confirm', version, '--deck', now, '--site', place]); });
      if (!r.ok) return failed(r);
      draft = null;
      roots.set(`draft-${version}`, path.join(place, 'public')); // the same bytes, in their new place
      return only ? say({ step: 'done', only: true }) : send(place, version);
    })());
  },
  /** Sends what was confirmed before: after a failure, or when it was only confirmed. `check`: first look whether it has arrived already. */
  async upload({ version, slug, title, kind, check }) {
    const dir = needArchive();
    begin(kind === 'unpublish' ? 'unpublish' : 'upload', { version: versionOf(version), slug: slugOf(slug), title: textOf(title, 'the title') });
    return go(check ? look(dir, version, true) : send(dir, version));
  },
  /** Takes a deck out of the archive, and off the web site when it is there. */
  async unpublish({ slug, title, online }) {
    const dir = needArchive();
    begin('unpublish', { version: null, slug: slugOf(slug), title: textOf(title, 'the title') });
    return go((async () => {
      const r = await inLine(async () => { const d = await mslides(['unpublish', slug, '--draft', '--site', dir]); return d.ok ? mslides(['site', 'draft', 'confirm', d.draft.version, '--site', dir]) : d; });
      if (!r.ok) return failed(r);
      return online ? send(dir, r.version) : say({ step: 'done', version: r.version });
    })());
  },
  /** Tries the place in the trial archive first: a wrong address changes nothing. */
  async connect({ repository }) {
    const { remote, url } = github(repository), had = archive();
    return inLine(async () => {
      const dir = had ?? await anyArchive(), set = (r, u) => mslides(['site', 'set', `--remote=${r}`, `--url=${u}`, '--site', dir]), { settings: before } = await mslides(['site', 'set', '--site', dir]);
      const done = await set(remote, url), r = done.ok ? await mslides(['site', 'check', '--site', dir], { limit: 3 * MINUTE }) : done;
      if (!r.ok || !r.ready) { if (before) await set(before.remote, before.url); return r; }
      if (!had) { adopt(); if (draft) draft.dir = archive(); }
      return r;
    });
  },
  async check() { const dir = needArchive(); return inLine(() => mslides(['site', 'check', '--site', dir], { limit: 3 * MINUTE })); },
  async online() { const dir = needArchive(); return inLine(() => mslides(['site', 'status', '--web', '--site', dir], { limit: 2 * MINUTE })); },
  /** An archive from before, e.g. one made with the command. The page gets to see what is in it, then asks to use it. */
  async chooseArchive(_input, win) {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
    if (canceled || !filePaths[0]) return { ok: true, canceled: true };
    offered = null;
    if (!isArchive(filePaths[0])) return { ok: false, errors: [{ code: 'no-site', message: `${filePaths[0]} is not an archive` }] };
    const r = await inLine(() => mslides(['site', 'list', '--site', filePaths[0]]));
    if (!r.ok) return r;
    offered = filePaths[0];
    return { ok: true, dir: offered, decks: r.decks.length, url: r.url };
  },
  /** The look at what is online is written down in the archive; without a connection it happens later. */
  async useArchive() { if (!offered || busy()) wrong('this archive'); await inLine(discard); keep({ site: offered, running: null, failed: null }); const dir = offered; offered = null; job = null; await inLine(() => mslides(['site', 'status', '--site', dir], { limit: MINUTE })); return { ok: true }; },
  /** Opens one of a few fixed addresses in the browser. */
  async open({ what, slug }) {
    const { site } = await ACTIONS.overview();
    const url = what === 'new-repository' ? 'https://github.com/new' : what === 'page' && site?.url ? `${site.url}${slugOf(slug)}/` : what === 'site' && site?.url ? site.url : what === 'rules' && site?.github ? `https://github.com/${site.github}/settings/rules` : wrong('this address');
    if (!/^https?:\/\//.test(url)) wrong('this address');
    if (!TEST) await shell.openExternal(url);
    return { ok: true, url };
  },
  async command() { return { ok: true, path: commandPath() }; },
  /** The window was closed: its draft is not needed any more. */
  async close() { drawing?.kill(); if (!busy()) await inLine(discard); return { ok: true }; },
};
let offered = null;

function setUp() {
  protocol.handle(SCHEME, serve);
  ipcMain.handle('publish', async (event, name, input) => {
    if (event.senderFrame !== event.sender.mainFrame || !Object.hasOwn(ACTIONS, name)) return { ok: false, errors: [{ code: 'usage', message: 'there is no such action' }] };
    tell = (now) => { if (!event.sender.isDestroyed()) event.sender.send('publish-job', now); };
    try { return await ACTIONS[name](input && typeof input === 'object' ? input : {}, BrowserWindow.fromWebContents(event.sender)); } catch (e) { return e?.errors ? e : { ok: false, errors: [{ code: e?.code === 'ENOSPC' ? 'cannot-write' : 'internal', message: String(e?.message ?? e) }] }; }
  });
  app.on('will-quit', () => { for (const c of running) c.kill(); if (work) fs.rmSync(work, { recursive: true, force: true }); });
}
module.exports = { setUp, ACTIONS: Object.keys(ACTIONS) };
