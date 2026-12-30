/**
 * Everything that stops a command. Written for a reader who can only see this text: what is wrong, where, and what to do.
 *   code       a fixed word to act on ("changed-since-read")
 *   message    what is wrong
 *   fix        what to do about it
 *   op, operation, field, line    where in the operations file (operations count from 1)
 *   slide, n, el                  which slide (id and number) and element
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

const FIELDS = ['code', 'message', 'fix', 'op', 'operation', 'field', 'line', 'slide', 'n', 'el', 'details'];
const plain = (e) => Object.fromEntries(FIELDS.filter((k) => e[k] !== undefined).map((k) => [k, e[k]]));
export const listErrors = (e) => (e instanceof MslidesErrors ? e.errors.map(plain)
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
