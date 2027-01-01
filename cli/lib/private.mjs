import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import path from 'node:path';
import { MslidesError } from './errors.mjs';
import { redact } from './privacy.mjs';

/**
 * <archive>/.mslides: what concerns only this computer.
 *   drafts/<version>/   see draft.mjs
 *   upload.json         what was sent, when, and as which commit (upload.mjs)
 *   before.json         what the archive was before the first change that was made without an upload.json, see rememberBefore
 * It can not get online: only files of public/ with the name of a public file are ever sent. And should somebody put the whole archive
 * under git, the .gitignore in here keeps it out. Nobody else on this computer may read it. Older versions of mslides leave it alone.
 */
export function privateDir(dir) {
  const own = path.join(dir, '.mslides'), ignore = path.join(own, '.gitignore');
  fs.mkdirSync(own, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(own).isDirectory()) throw new MslidesError('site-damaged', `${own} is not a folder of this archive`, 'Remove it. Only drafts and the record of uploads are in it.');
  let text;
  try { text = fs.readFileSync(ignore, 'utf8'); } catch { /* new */ }
  if (text !== '*\n') fs.writeFileSync(ignore, '*\n');
  return own;
}

/** Writes a small file so that it is always the old one or the whole new one, also on the disk. */
export function writeWhole(file, text) {
  const temp = `${file}.${process.pid}-${randomBytes(3).toString('hex')}.tmp`;
  try {
    const fd = fs.openSync(temp, 'wx', 0o600);
    try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, { force: true }); }
}

/** The place an archive is uploaded to, as the records name it. */
export const placeOf = (site) => `${redact(site.remote)} ${site.branch}`;
const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
/**
 * An archive that was uploaded before mslides kept records (until the end of 2026) has no upload.json. While it is unchanged, what is online is recognised because it
 * is the same. So that this also works after a change, the version before the first change is written down. It is a hint, not a permission:
 * upload.mjs takes what is online for its own only if it is exactly that version, file by file.
 */
export function rememberBefore(dir, site, version) {
  const place = placeOf(site), own = path.join(dir, '.mslides');
  if (!site.remote || ['upload.json', 'before.json'].some((f) => read(path.join(own, f))?.place === place)) return;
  writeWhole(path.join(privateDir(dir), 'before.json'), `${JSON.stringify({ format: 'mslides-before', place, version }, null, 1)}\n`);
}
export function versionBefore(dir, site) { const b = read(path.join(dir, '.mslides/before.json')); return b?.format === 'mslides-before' && b.place === placeOf(site) ? b.version : null; }
/** From now on upload.json knows more. */
export const forgetBefore = (dir) => fs.rmSync(path.join(dir, '.mslides/before.json'), { force: true });
