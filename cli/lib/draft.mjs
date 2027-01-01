import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import path from 'node:path';
import { MslidesError } from './errors.mjs';
import { readDeck, sha } from './files.mjs';
import { privateDir } from './private.mjs';
import { buildSite, listFiles, manifestOf, replaceSite, versionOf, withArchive } from './site.mjs';
import { deckKey } from './status.mjs';

/**
 * A draft is the whole archive as it would be after a change, made beside it: <archive>/.mslides/drafts/<version>/{public,data,draft.json}.
 * The archive is not touched before the draft is confirmed. The name of a draft is the fingerprint of its public files, the same one that
 * "site push --confirm" asks for: what was seen in the preview, what is confirmed and what is sent are the same bytes, or it stops.
 */
const stop = (code, message, fix) => { throw new MslidesError(code, message, fix); };
const draftsDir = (dir) => path.join(dir, '.mslides/drafts');
const stateOf = (dir) => sha(fs.readFileSync(path.join(dir, 'data/archive.json')));
const copyAll = (from, to) => { for (const f of listFiles(from)) { fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true }); fs.copyFileSync(path.join(from, f), path.join(to, f), fs.constants.COPYFILE_FICLONE); } };
/** Does a folder hold exactly what the draft says? */
const intact = (folder, d) => { try { return versionOf(manifestOf(path.join(folder, 'public'))) === d.version && versionOf(manifestOf(path.join(folder, 'data'))) === d.data; } catch { return false; } };

/** Gives publishDeck and unpublishDeck a `save` that makes a draft. `about({ site, result })`: what to remember with it. */
export const draftOf = (about) => (dir, change) => withArchive(dir, () => {
  privateDir(dir);
  const all = draftsDir(dir), base = stateOf(dir);
  fs.mkdirSync(all, { recursive: true, mode: 0o700 });
  // What an interrupted command left, and drafts of an archive that is not like that any more. Nobody can confirm them.
  for (const name of fs.readdirSync(all)) if (read(dir, name)?.base !== base) fs.rmSync(path.join(all, name), { recursive: true, force: true });
  const own = path.join(all, `.new-${randomBytes(4).toString('hex')}`);
  try {
    const { site, result } = buildSite(dir, own, change), version = versionOf(site.files), place = path.join(all, version);
    const draft = { format: 'mslides-draft', version, data: versionOf(manifestOf(path.join(own, 'data'))), base, made: new Date().toISOString(), ...about({ site, result }) };
    fs.writeFileSync(path.join(own, 'draft.json'), `${JSON.stringify(draft, null, 1)}\n`);
    fs.rmSync(place, { recursive: true, force: true });
    fs.renameSync(own, place);
    return { site, result, draft };
  } catch (e) { fs.rmSync(own, { recursive: true, force: true }); throw e; }
});

function read(dir, name) {
  if (!/^[0-9a-f]{10}$/.test(name)) return null;
  try { const d = JSON.parse(fs.readFileSync(path.join(draftsDir(dir), name, 'draft.json'), 'utf8')); return d.format === 'mslides-draft' && d.version === name ? d : null; } catch { return null; }
}
/** All drafts, the newest first. `stale`: the archive has changed since. */
export function listDrafts(dir) {
  let names;
  try { names = fs.readdirSync(draftsDir(dir)); } catch { return []; }
  const now = stateOf(dir);
  return names.map((n) => read(dir, n)).filter(Boolean).sort((a, b) => (a.made < b.made ? 1 : -1)).map((d) => ({ ...d, stale: d.base !== now }));
}
/** One draft, whole and unchanged. Without a version: the only one there is. */
export function openDraft(dir, version) {
  const drafts = listDrafts(dir), d = version === undefined ? (drafts.length === 1 ? drafts[0] : null) : drafts.find((x) => x.version === version);
  if (!d) stop('no-draft', version === undefined ? (drafts.length ? 'there are several drafts' : 'there is no draft') : `there is no draft ${version}`, drafts.length ? `Name one of them: ${drafts.map((x) => `${x.version} (${x.slug})`).join(', ')}` : 'Make one: mslides publish <file> --draft');
  const folder = path.join(draftsDir(dir), d.version);
  if (!intact(folder, d)) stop('draft-changed', `the files of draft ${d.version} are not the ones that were made`, 'Discard it and make a new one: mslides site draft discard');
  return { draft: d, folder };
}

/**
 * Is the deck still the one the draft was made from? Speaker notes do not count: they are not published. `deck`: a file with the deck as it
 * is now, when the draft was made from a copy and not from the file of the deck (the app does so: it may have changes that are not saved).
 */
function checkSource({ source }, deck) {
  if (!source) return;
  let now;
  try { now = readDeck(deck ?? source.file); } catch { stop('deck-changed', `${deck ?? (source.file || 'the deck')} cannot be read any more`, 'Make a new draft from the file, where it is now.'); }
  if (now.sha !== source.sha && deckKey(now.data) !== source.key) stop('deck-changed', 'the deck was changed after the preview; nothing was published', 'Make a new draft and look at it: mslides publish <file> --draft');
}

/** The draft becomes the archive, all of it or nothing. Online nothing changes. `beforeSwap` is for tests. */
export function confirmDraft(dir, version, { beforeSwap, deck } = {}) {
  return withArchive(dir, () => {
    const folder = path.join(draftsDir(dir), version), known = read(dir, version);
    if (known && versionOf(manifestOf(path.join(dir, 'data'))) === known.data) { fs.rmSync(folder, { recursive: true, force: true }); return { draft: known, already: true }; } // stopped right after it was done
    const { draft } = openDraft(dir, version);
    if (draft.stale) stop('archive-changed', 'the archive was changed after this draft was made; nothing was published', 'Make a new draft and look at it again.');
    checkSource(draft, deck);
    const open = JSON.parse(fs.readFileSync(path.join(folder, 'data/archive.json'), 'utf8')).decks.flatMap((d) => d.review.filter((f) => f.level === 'stop'));
    if (open.length) stop('blocked', `the draft has ${open.length === 1 ? 'something' : `${open.length} things`} that must not go online: ${open[0].n ? `slide ${open[0].n}: ` : ''}${open[0].message}`, 'Correct the deck and make a new draft. If everyone may see it: --allow <id>, for each of them.');
    replaceSite(dir, (next) => {
      for (const half of ['public', 'data']) copyAll(path.join(folder, half), path.join(next, half));
      if (!intact(next, draft)) stop('cannot-write', 'the draft could not be copied completely', 'Nothing was changed. Check the free space of the disk.');
    }, beforeSwap);
    try { fs.rmSync(folder, { recursive: true, force: true }); } catch { /* it is done; the next draft clears this one away */ }
    return { draft, already: false };
  });
}

/** One draft, or all of them. */
export function discardDrafts(dir, version) {
  return withArchive(dir, () => {
    const names = listDrafts(dir).map((d) => d.version), gone = version === undefined ? names : names.filter((n) => n === version);
    if (version !== undefined && !gone.length) stop('no-draft', `there is no draft ${version}`, names.length ? `There are: ${names.join(', ')}` : 'Nothing has to be discarded.');
    if (version === undefined) fs.rmSync(draftsDir(dir), { recursive: true, force: true }); else fs.rmSync(path.join(draftsDir(dir), version), { recursive: true, force: true });
    return gone;
  });
}
