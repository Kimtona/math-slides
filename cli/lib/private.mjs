import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import path from 'node:path';
import { MslidesError } from './errors.mjs';

/**
 * <archive>/.mslides: what concerns only this computer.
 *   drafts/<version>/   see draft.mjs
 *   upload.json         what was sent, when, and as which commit (upload.mjs)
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
