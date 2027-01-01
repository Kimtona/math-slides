/**
 * Everything that stops a command. Written for a reader who can only see this text: what is wrong, where, and what to do.
 *   code       a fixed word to act on ("changed-since-read")
 *   message    what is wrong
 *   fix        what to do about it
 *   op, operation, field, line    where in the operations file (operations count from 1)
 *   slide, n, el                  which slide (id and number) and element
 *   deck                          the published deck it is about (its address)
 */
export class MslidesError extends Error {
  constructor(code, message, fix, where = {}) {
    super(message);
    Object.assign(this, { code, fix }, where);
  }
}
/** Several mistakes found at once (an operations file is checked as a whole). */
export class MslidesErrors extends Error {
  constructor(errors) { super(errors[0].message); this.errors = errors; }
}

const FIELDS = ['code', 'message', 'fix', 'op', 'operation', 'field', 'line', 'slide', 'n', 'el', 'deck', 'details'];
const plain = (e) => Object.fromEntries(FIELDS.filter((k) => e[k] !== undefined).map((k) => [k, e[k]]));
const DISK = { ENOSPC: 'the disk is full', EDQUOT: 'the disk is full', EACCES: 'it may not be written or read', EPERM: 'it may not be written or read', EROFS: 'it is write-protected', EIO: 'the disk does not answer' };
/** What the system says about a file, as an error somebody can act on. Everything is made beside the old files first, so those are still whole. */
const disk = (e) => (DISK[e?.code] && e.syscall ? new MslidesError('cannot-write', `${DISK[e.code]}${e.path ? `: ${e.path}` : ''}`, 'Nothing was changed. Check the free space and the permissions, then try again.') : e);
export const listErrors = (error, e = disk(error)) => (e instanceof MslidesErrors ? e.errors.map(plain)
  : [e instanceof MslidesError ? plain(e) : { code: 'internal', message: String(e?.stack ?? e), fix: 'This is a fault of mslides. Nothing was written. Please report it.' }]);

export function errorText(e) {
  const where = [
    e.op && `operation ${e.op}${e.operation ? ` (${e.operation})` : ''}`, e.field && `field ${e.field}`, e.line && `line ${e.line} of the text`,
    e.slide && `slide ${e.n ? `${e.n} (${e.slide})` : e.slide}`, e.el && `element ${e.el}`,
  ].filter(Boolean).join(', ');
  return [`error [${e.code}] ${e.message}`, where && `  where: ${where}`, e.fix && `  fix:   ${e.fix}`].filter(Boolean).join('\n');
}

/** The closest of the known words, for "did you mean". */
export function closest(word, known) {
  const distance = (a, b) => {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) row = row.reduce((next, _, j) => { next.push(j ? Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) : i); return next; }, []);
    return row[b.length];
  };
  const best = known.map((k) => [distance(word.toLowerCase(), k.toLowerCase()), k]).sort((x, y) => x[0] - y[0])[0];
  return best && best[0] <= Math.max(2, word.length / 3) ? best[1] : null;
}
