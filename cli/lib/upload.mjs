import * as fs from 'node:fs';
import path from 'node:path';
import { MslidesError } from './errors.mjs';
import { lock, sha } from './files.mjs';
import { gitError, MINUTE, workshop } from './git.mjs';
import { hasPassword, redact } from './privacy.mjs';
import { forgetBefore, placeOf, privateDir, versionBefore, writeWhole } from './private.mjs';
import { checkPublic, manifestOf, openSite, versionOf, withArchive } from './site.mjs';
import { tempDir } from './temp.mjs';

/**
 * The only code of mslides that sends anything out. public/ becomes one commit without a history, so nothing that was taken down stays
 * readable in an older commit of the branch. The author of the commit is "mslides": the name and address of the user are not in it.
 * Without the right `confirm` nothing is sent; the answer says what would change.
 *
 * Because that commit has no history, git cannot tell by itself whether it may take the place of what is online. So mslides remembers the
 * commit it sent last (.mslides/upload.json), and the server replaces exactly that commit or nothing (--force-with-lease=<branch>:<commit>).
 * Anything else that is online was put there by someone else, and is never replaced. There is no option for it.
 *
 * upload.json: { online: { commit, version, at, files }, tries: [{ commit, version, at, files }], failed: { code, version, at } }, for one place.
 * A try is written down before it is sent. If the command dies, or the connection does, the branch tells later which one arrived.
 */
const stop = (code, message, fix) => { throw new MslidesError(code, message, fix); };
const recordFile = (dir) => path.join(dir, '.mslides/upload.json');
export function readRecord(dir, site) {
  const none = { place: placeOf(site), online: null, tries: [], failed: null };
  let r;
  try { r = JSON.parse(fs.readFileSync(recordFile(dir), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return none; if (!(e instanceof SyntaxError)) throw e; }
  return r?.format === 'mslides-upload' && r.place === none.place && Array.isArray(r.tries) ? r : none; // another place online: nothing is known about it
}
const writeRecord = (dir, r) => { privateDir(dir); writeWhole(recordFile(dir), `${JSON.stringify({ format: 'mslides-upload', ...r }, null, 1)}\n`); forgetBefore(dir); };
/** The files that tell whether a version has arrived on the web: the library, the search, and the page of every deck. */
const landmarks = (files) => Object.fromEntries(Object.entries(files).filter(([f]) => /^(?:index\.html|search\.json|[^/]+\/index\.html)$/.test(f)));
const now = () => new Date().toISOString();

function needPlace(site) {
  if (!site.remote) stop('no-remote', 'the archive has no place online yet', 'mslides site set --remote <git address> --url <web address>');
  if (hasPassword(site.remote)) stop('usage', 'the address of the repository contains a password or token', 'Set it without: mslides site set --remote <git address>. git signs in by itself.');
}
/** One upload, or one look at what is online, at a time. */
async function alone(dir, work) {
  const own = privateDir(dir);
  let free;
  try { free = lock(path.join(own, 'upload')); } catch (e) { throw e.code === 'locked' ? new MslidesError('uploading', 'another mslides is uploading this archive, or looking at what is online', e.fix) : e; }
  try { return await work(); } finally { free(); }
}

/** The files of the archive as a git tree, and proof that exactly those files are in it. */
async function pack(dir, shop) {
  await shop.git(['init', '-q']);
  const site = withArchive(dir, () => openLocked(dir));
  await shop.git(['add', '-f', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: Object.keys(site.files).join('\0') });
  const tree = await shop.git(['write-tree']);
  const after = withArchive(dir, () => openLocked(dir)); // changed while it was packed: then the tree may be a mixture
  if (versionOf(after.files) !== versionOf(site.files)) stop('archive-changed', 'the archive was changed meanwhile', 'Look at what would change (mslides site push) and confirm that version.');
  return { site, tree, version: versionOf(site.files) };
}
function openLocked(dir) { const site = JSON.parse(fs.readFileSync(path.join(dir, 'data/archive.json'), 'utf8')); checkPublic(dir, site); return site; }

/**
 * What is online, seen from here. Writes down what it finds out about earlier tries.
 *   empty      nothing is there          same      exactly these files
 *   ours       what was sent from here last, so it may be replaced
 *   changed    something else            unknown   an archive, but nothing says that it was sent from this folder
 */
async function look(dir, shop, { site, tree, version }) {
  const ref = `refs/heads/${site.branch}`, record = readRecord(dir, site), old = (await shop.git(['ls-remote', site.remote, ref], { limit: MINUTE / 3 })).split(/\s/)[0];
  const arrived = old && record.tries.find((t) => t.commit === old);
  if (arrived) { Object.assign(record, { online: arrived, tries: [], failed: null }); writeRecord(dir, record); }
  if (!old) return { old, record, is: 'empty' };
  await shop.git(['fetch', '-q', '--depth=1', '--no-tags', site.remote, `+${ref}:refs/online`]);
  const p = await shop.run(['show', 'refs/online:site.json']);
  let id;
  try { id = JSON.parse(p.out).id; } catch { /* not an archive */ }
  if (id !== site.id) stop('not-this-site', `the branch "${site.branch}" at ${redact(site.remote)} holds something other than this archive`, 'Its content would be lost. Use an empty repository, or a --branch of its own.');
  if (await shop.git(['rev-parse', 'refs/online^{tree}']) === tree) {
    if (record.online?.commit !== old) { Object.assign(record, { online: { commit: old, version, at: null, files: landmarks(site.files) }, tries: [], failed: null }); writeRecord(dir, record); }
    return { old, record, is: 'same' };
  }
  const before = record.online ? null : versionBefore(dir, site);
  if (before) { // uploaded before there were records, and changed since: exactly what it was before the change?
    const files = await filesOnline(shop);
    if (versionOf(files) === before) { Object.assign(record, { online: { commit: old, version: before, at: null, files: landmarks(files) } }); writeRecord(dir, record); }
  }
  return { old, record, is: record.online ? (record.online.commit === old ? 'ours' : 'changed') : 'unknown' };
}
/** The files that are online, each with its fingerprint. */
async function filesOnline(shop) {
  const temp = tempDir('mslides-online');
  try { await shop.git(['read-tree', 'refs/online']); await shop.git(['-c', 'core.symlinks=false', 'checkout-index', '-a', `--prefix=${temp.dir}/`]); return manifestOf(temp.dir); } finally { temp.remove(); }
}
const NOT_OURS = {
  changed: ['online-changed', 'what is online is not what was sent from here last: it was changed from another computer, another copy of this archive or by hand', 'Nothing was sent. If it came from another copy of the archive folder, go on with that copy: its data/ and .mslides/ belong together.'],
  unknown: ['online-unknown', 'this archive is online already, with other content, and nothing here says that it was sent from this folder', 'Nothing was sent. Go on with the copy of the archive folder it was sent from. To start again, use an empty repository or a --branch of its own.'],
};

async function planOf(shop, { site, tree }, { old }) {
  const lines = old ? (await shop.git(['-c', 'core.quotePath=false', 'diff-tree', '-r', '--no-renames', '--name-status', 'refs/online^{tree}', tree])).split('\n').filter(Boolean).map((l) => l.split('\t')) : Object.keys(site.files).map((f) => ['A', f]);
  const online = new Set(old ? (await shop.git(['ls-tree', '-d', '--name-only', 'refs/online'])).split('\n') : []), touched = new Set(lines.map(([, f]) => f.split('/')[0])), slugs = new Set(site.decks.map((d) => d.slug)), parts = new Set(['ui', 'r', 'fonts', 'assets']);
  const count = (k) => lines.filter(([x]) => x === k).length;
  return {
    add: site.decks.filter((d) => !online.has(d.slug)).map((d) => d.slug), update: site.decks.filter((d) => online.has(d.slug) && touched.has(d.slug)).map((d) => d.slug),
    remove: [...online].filter((s) => s && !slugs.has(s) && !parts.has(s)), files: { added: count('A'), changed: count('M'), removed: count('D') },
  };
}

export async function push(dir, confirm) {
  const site = openSite(dir);
  needPlace(site);
  if (!site.url) stop('no-url', 'the web address of the archive is not set', 'mslides site set --url https://… (it is needed for previews of links)');
  withArchive(dir, () => openLocked(dir)); // says what is wrong with the folder before anything else
  return alone(dir, () => send(dir, confirm));
}
async function send(dir, confirm) {
  const shop = workshop(path.join(dir, 'public'));
  try {
    const packed = await pack(dir, shop), { site, tree, version } = packed, to = { remote: redact(site.remote), branch: site.branch, url: site.url }, ref = `refs/heads/${site.branch}`;
    const seen = await look(dir, shop, packed), { old, record } = seen;
    if (NOT_OURS[seen.is]) stop(...NOT_OURS[seen.is]);
    const plan = await planOf(shop, packed, seen), answer = { site, version, to, plan };
    if (confirm !== undefined && confirm !== version) stop('other-version', `version ${confirm} was confirmed, but the archive is now ${version}`, 'Look at what would change (mslides site push) and confirm that version.');
    if (seen.is === 'same') return { ...answer, sent: false, same: true };
    if (confirm === undefined) return { ...answer, sent: false };
    const commit = await shop.git(['commit-tree', tree, '-m', 'Slides']), attempt = { commit, version, at: now(), files: landmarks(site.files) };
    record.tries = [...record.tries.slice(-9), attempt];
    writeRecord(dir, record); // first written down, then sent
    const r = await shop.run(['push', '-q', `--force-with-lease=${ref}:${old}`, site.remote, `${commit}:${ref}`], { limit: 10 * MINUTE });
    const note = (x) => { try { writeRecord(dir, x); } catch { /* e.g. a full disk. The try is written down, so the next look at the branch finds out the same. */ } };
    const finish = () => { note({ ...record, online: attempt, tries: [], failed: null }); return { ...answer, sent: true }; };
    if (r.ok) return finish();
    // Not every failure means that nothing arrived: the connection may have ended after the server was done. The branch knows.
    const error = gitError(r), is = await shop.run(['ls-remote', site.remote, ref], { limit: MINUTE / 3 }), there = is.out.split(/\s/)[0];
    if (is.ok && there === commit) return finish();
    note({ ...record, failed: { code: is.ok ? error.code : 'upload-unknown', version, at: now() } });
    const kept = 'What you confirmed stays in the archive on this computer.';
    if (!is.ok) stop('upload-unknown', `the connection ended, and it is not known whether the upload arrived (${error.message})`, `${kept} When you are online again: mslides site status. Then send it again if needed; nothing can be sent twice.`);
    if (there !== old) stop(NOT_OURS.changed[0], NOT_OURS.changed[1], `${kept} ${NOT_OURS.changed[2]}`);
    return stop(error.code, error.message, `${error.fix} Nothing online was changed. ${kept} To send it again: mslides site push --confirm ${version}`);
  } finally { shop.remove(); }
}

/** Which decks differ between the archive and what was sent last, without asking anyone. null: nothing was sent yet. */
export function waiting(site, record) {
  if (!record.online) return null;
  const was = record.online.files, page = (d) => `${d}/index.html`, decks = site.decks.map((d) => d.slug);
  return { add: decks.filter((d) => !was[page(d)]), update: decks.filter((d) => was[page(d)] && was[page(d)] !== site.files[page(d)]), remove: Object.keys(was).filter((f) => f.endsWith('/index.html')).map((f) => f.slice(0, -11)).filter((d) => !decks.includes(d)) };
}

/**
 * Three things that are not the same: confirmed on this computer, arrived in the repository, and shown by the web site. Sends nothing.
 * `ask`: true = the repository and the web site, 'web' = only the web site, false = nobody.
 */
export async function siteStatus(dir, { ask = true } = {}) {
  let site = openSite(dir), record = readRecord(dir, site), problem = null, is = null;
  const version = versionOf(site.files);
  if (ask === true && site.remote) {
    needPlace(site);
    try {
      await alone(dir, async () => { const shop = workshop(path.join(dir, 'public')); try { const packed = await pack(dir, shop); site = packed.site; is = (await look(dir, shop, packed)).is; } finally { shop.remove(); } });
    } catch (e) { if (!(e instanceof MslidesError)) throw e; problem = { code: e.code, message: e.message, fix: e.fix }; if (['not-this-site', 'uploading'].includes(e.code)) is = e.code; }
    record = readRecord(dir, site);
  }
  const same = record.online?.version === version, pending = record.tries.length > 0;
  const state = !site.remote ? 'no-remote' : is === 'uploading' ? 'uploading' : is === 'changed' ? 'online-changed' : is === 'unknown' ? 'online-unknown' : is === 'not-this-site' ? 'not-this-site'
    : is === 'same' ? 'uploaded' : is === 'empty' ? (record.failed ? 'failed' : record.online ? 'online-empty' : 'never') : !is && pending ? 'unknown' : same ? 'uploaded' : record.failed ? 'failed' : record.online ? 'waiting' : 'never';
  const web = !ask || !site.url ? 'unchecked' : record.online && ['uploaded', 'waiting', 'failed'].includes(state) ? await webState(site.url, record.online.files) : 'unchecked';
  return {
    confirmed: { version }, upload: { state, checked: !!is, ...(record.online ? { version: record.online.version, at: record.online.at, commit: record.online.commit } : {}), ...(record.failed && state === 'failed' ? { failed: record.failed } : {}), ...(problem ? { problem } : {}) },
    web: { state: web, ...(site.url ? { url: site.url } : {}) }, waiting: waiting(site, record),
  };
}

/** Does the web site show what was uploaded? Its pages are read like by a visitor, and nothing about this computer is told. */
async function webState(url, files) {
  const list = Object.entries(files), next = async () => {
    for (let x = list.pop(); x; x = list.pop()) {
      const r = await fetch(new URL(x[0].replace(/index\.html$/, ''), url), { headers: { 'user-agent': 'mslides', 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(MINUTE / 4) });
      if (sha(Buffer.from(await r.arrayBuffer())) !== x[1]) { list.length = 0; return false; }
    }
    return true;
  };
  try { return (await Promise.all(Array.from({ length: 6 }, next))).every(Boolean) ? 'live' : 'not-yet'; } catch { return 'unreachable'; }
}

/** Is everything there that an upload needs? Nothing is sent, and what could not be found out is called "unconfirmed". */
export async function checkConnection(dir) {
  const steps = [], add = (what, state, message, fix) => { steps.push({ what, state, message, ...(fix ? { fix } : {}) }); return state !== 'failed'; };
  const failed = (what, e) => { if (!(e instanceof MslidesError)) throw e; add(what, 'failed', e.message, e.fix); steps.at(-1).code = e.code; return false; };
  const site = openSite(dir);
  let shop;
  try { shop = workshop(path.join(dir, 'public')); add('git', 'ok', 'git is installed'); } catch (e) { failed('git', e); return steps; }
  try {
    try { needPlace(site); add('address', site.url ? 'ok' : 'failed', site.url ? `${redact(site.remote)} (${site.branch}) → ${site.url}` : 'the web address is not set', site.url ? undefined : 'mslides site set --url https://…'); } catch (e) { failed('address', e); return steps; }
    let packed, seen;
    try { packed = await pack(dir, shop); add('archive', 'ok', `version ${packed.version}, ${Object.keys(packed.site.files).length} files`); } catch (e) { failed('archive', e); return steps; }
    try { seen = await look(dir, shop, packed); } catch (e) { failed(e.code === 'not-this-site' ? 'repository' : 'reading', e); return steps; }
    add('reading', 'ok', 'the repository can be read');
    add('repository', NOT_OURS[seen.is] ? 'failed' : 'ok', { empty: 'the branch is empty: ready for the first upload', same: 'it has exactly this archive', ours: 'it has what was sent from here last' }[seen.is] ?? NOT_OURS[seen.is][1], NOT_OURS[seen.is]?.[2]);
    // A dry run signs in for writing and ends before anything is sent. GitHub refuses it without the right to write; other servers may only do so later.
    const ref = `refs/heads/${site.branch}`, commit = await shop.git(['commit-tree', packed.tree, '-m', 'Slides']), r = await shop.run(['push', '--dry-run', '-q', `--force-with-lease=${ref}:${seen.old}`, site.remote, `${commit}:${ref}`], { limit: MINUTE });
    const github = /^(?:https:\/\/github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])/i.test(site.remote);
    if (!r.ok) { const e = gitError(r); if (e.code !== 'offline') failed('writing', e); else add('writing', 'unconfirmed', `it is not known whether you may write there: ${e.message}`, e.fix); }
    else if (github) add('writing', 'ok', 'GitHub accepts this account for writing (nothing was sent)');
    else add('writing', 'unconfirmed', 'the server did not refuse, but only an upload shows whether you may write there');
    add('rules', 'unconfirmed', 'rules of the branch (protection, required reviews) show only when something is uploaded');
    return steps;
  } finally { shop.remove(); }
}
