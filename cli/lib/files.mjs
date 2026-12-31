import { createHash, randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import path from 'node:path';
import fileLock from './fileLock.cjs';
import { MslidesError } from './errors.mjs';

const { takeLock } = fileLock;

export const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
/** Short fingerprint of a slide as it is in the file: what `show` prints as "base". */
export const baseOf = (slide) => sha(JSON.stringify(slide)).slice(0, 10);

/** Reads a deck. `sha` = the exact bytes that were read: nothing is saved over a file that differs from them. */
export function readDeck(file) {
  if (!file) throw new MslidesError('usage', 'no file is given', 'Name the .mslides file, e.g. mslides outline talk.mslides');
  let bytes;
  try { bytes = fs.readFileSync(file); } catch (e) {
    throw e.code === 'ENOENT' ? new MslidesError('file-not-found', `there is no file ${file}`, 'Check the path; paths are relative to the current folder.') : new MslidesError('cannot-read', `${file} cannot be read (${e.code ?? e.message})`, 'Check that it is a file you may read.');
  }
  let data;
  try { data = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')); } catch (e) { throw new MslidesError('not-a-deck', `${file} is not a .mslides file: ${e.message}`, 'If an edit broke it, a copy <name>.backup-N.mslides beside it may still be good.'); }
  if (data?.format !== 'mathslides' || !data.deck) throw new MslidesError('not-a-deck', `${file} is not a .mslides file`, 'Give a file saved by MathSlides or made with "mslides new".');
  if (data.version !== 1) throw new MslidesError('newer-format', `${file} has format version ${data.version}; this mslides knows version 1`, 'Use a newer mslides.');
  if (!Array.isArray(data.deck.slides) || !data.deck.slides.length || data.deck.slides.some((s) => !s || typeof s.id !== 'string' || !Array.isArray(s.elements))) throw new MslidesError('not-a-deck', `${file} has no readable slides`, 'If an edit broke it, a copy <name>.backup-N.mslides beside it may still be good.');
  data.assets ??= {};
  return { data, sha: sha(bytes), path: path.resolve(file) };
}

const real = (file) => { try { return fs.realpathSync(file); } catch { return path.join(fs.realpathSync(path.dirname(path.resolve(file))), path.basename(file)); } };
export const sameFile = (a, b) => { try { return real(a) === real(b); } catch { return path.resolve(a) === path.resolve(b); } };
const shaOf = (file) => { try { return sha(fs.readFileSync(file)); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };

/** Only one program at a time saves a file: another mslides, or the app that has it open (the rules are in electron/fileLock.cjs). */
export function lock(target) {
  const { release, busy } = takeLock(target);
  if (!release) throw new MslidesError('locked', `another program is saving ${target}`, `Wait and try again. If no mslides and no MathSlides is running, delete ${busy}.`);
  return release;
}

function backup(target, expected) {
  const { dir, name } = path.parse(target);
  for (let i = 1; ; i++) {
    const copy = path.join(dir, `${name}.backup-${i}.mslides`);
    try { fs.copyFileSync(target, copy, fs.constants.COPYFILE_EXCL); } catch (e) { if (e.code === 'EEXIST') continue; throw e; }
    if (shaOf(copy) === expected) return copy;
    fs.rmSync(copy, { force: true });
    throw changed(target);
  }
}
const changed = (file) => new MslidesError('changed-while-working', `${file} was changed by someone else while mslides was working; nothing was written`, 'Read the slides again (outline, show) and repeat the edit on the new version.');

/**
 * Saves a deck so that the target is always either the old file or the complete new one.
 * `expected`: sha of the bytes the edit is based on (null = there must be no file yet). It is compared twice: before the work of
 * saving, and right before the new file takes the place of the old one. `keep`: copy the old file to <name>.backup-N.mslides.
 * `beforeSwap` lets a test change the file at the worst moment.
 */
export function saveDeck(file, data, { expected = null, keep = true, beforeSwap } = {}) {
  let target;
  try { target = real(file); } catch { throw new MslidesError('cannot-write', `there is no folder ${path.dirname(path.resolve(file))}`, 'Create it first, or choose another --out.'); }
  const text = JSON.stringify(data), temp = `${target}.${process.pid}-${randomBytes(3).toString('hex')}.tmp`;
  let unlock = () => {}, copy = null, done = false;
  try {
    unlock = lock(target);
    if (shaOf(target) !== expected) throw changed(target);
    const mode = expected ? fs.statSync(target).mode : undefined;
    if (expected) fs.accessSync(target, fs.constants.W_OK); // a rename would also replace a write-protected file
    const fd = fs.openSync(temp, 'wx', mode);
    try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    if (shaOf(temp) !== sha(text)) throw new MslidesError('cannot-write', 'the new file could not be written completely', 'Check the free space of the disk.');
    if (expected && keep) copy = backup(target, expected);
    beforeSwap?.({ temp, copy });
    if (shaOf(target) !== expected) throw changed(target);
    fs.renameSync(temp, target);
    done = true;
    return { file: target, backup: copy };
  } catch (e) {
    if (e instanceof MslidesError) throw e;
    throw new MslidesError('cannot-write', `${target} cannot be written (${e.code ?? e.message})`, 'Nothing was changed. Check the permissions and the free space, or choose another --out.');
  } finally {
    fs.rmSync(temp, { force: true });
    if (!done && copy) fs.rmSync(copy, { force: true });
    unlock();
  }
}
