/** The lock beside a file that is being saved: `<file>.lock` with the number of the process that holds it.
 *
 * The app (electron/main.cjs) and the command (cli/lib/files.mjs) use this one module, so that both keep the same rules:
 *
 * 1. The lock appears together with its owner. It is written under another name first and then linked, which either makes it as a
 *    whole or fails because there is one. Nobody ever sees a lock that is there but has no owner yet.
 *    (File systems without links, e.g. of USB sticks, get it in two steps. A lock without an owner is therefore respected as well.)
 * 2. Only its owner removes a lock. A lock may be gone the moment after it was seen; then it is simply free.
 * 3. A lock whose owner is no longer running is removed only by the program that holds the lock of that lock (`<file>.lock.lock`), and
 *    only after looking again. Otherwise two could see the same dead lock, and the slower one would remove the new lock of the faster.
 */
const fs = require('node:fs');
const { randomBytes } = require('node:crypto');

const NO_LINKS = ['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EPERM', 'EINVAL', 'EMLINK'];
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** Makes the file with the number of this process in it. false: there is one already. */
function make(file) {
  const own = `${file}.${process.pid}-${randomBytes(3).toString('hex')}`;
  try {
    fs.writeFileSync(own, String(process.pid), { flag: 'wx' });
    fs.linkSync(own, file);
    return true;
  } catch (e) {
    if (e.code === 'EEXIST') return false;
    if (!NO_LINKS.includes(e.code)) throw e;
  } finally { fs.rmSync(own, { force: true }); }
  let fd;
  try { fd = fs.openSync(file, 'wx'); } catch (e) { if (e.code === 'EEXIST') return false; throw e; }
  try { fs.writeFileSync(fd, String(process.pid)); } catch (e) { fs.rmSync(file, { force: true }); throw e; } finally { fs.closeSync(fd); } // a full disk leaves no lock behind
  return true;
}
/** The number in the lock, 0 if there is none in it, null if the lock is gone. */
function ownerOf(file) {
  try { return Number(fs.readFileSync(file, 'utf8')) || 0; } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
const free = (file) => { if (ownerOf(file) === process.pid) fs.rmSync(file, { force: true }); };

/** Takes the lock of `target` without waiting: { release } or, if another program has it, { busy: the file in the way }. */
function takeLock(target) {
  const file = `${target}.lock`;
  for (;;) { // goes round only when a lock has just been released or a dead one was removed
    if (make(file)) return { release: () => free(file) };
    const owner = ownerOf(file);
    if (owner === null) continue;
    if (!owner || alive(owner)) return { busy: file };
    const sweep = takeLock(file); // the same rules once more, so that a program that dies right here leaves nothing that stays in the way
    if (!sweep.release) return sweep;
    try { const now = ownerOf(file); if (now && !alive(now)) fs.rmSync(file, { force: true }); } finally { sweep.release(); }
  }
}

module.exports = { takeLock };
