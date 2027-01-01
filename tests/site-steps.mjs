/**
 * One change of an archive that is stopped at step N: before the Nth time it writes, copies, renames or removes something.
 *   node tests/site-steps.mjs <draft|confirm|unpublish> <archive> <N> <kill|full> [version]
 * kill: the process dies there, as with a forced quit. full: that step fails like on a full disk. N = 0: nothing is stopped. Prints the number of steps.
 */
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const [what, dir, n, how, version] = process.argv.slice(2);
let step = 0;
for (const name of ['writeFileSync', 'copyFileSync', 'renameSync', 'rmSync', 'mkdirSync', 'linkSync', 'openSync']) {
  const real = fs[name];
  let inside = false;
  fs[name] = (...a) => {
    const counts = !inside && String(a[0]).startsWith(dir) && !(name === 'openSync' && (a[1] ?? 'r') === 'r');
    if (counts && ++step === Number(n)) {
      if (how === 'kill') { process.kill(process.pid, 'SIGKILL'); for (;;); }
      if (name !== 'rmSync') throw Object.assign(new Error(`ENOSPC: no space left on device, ${name}`), { code: 'ENOSPC', syscall: name, path: String(a[0]) });
    }
    inside = true;
    try { return real(...a); } finally { inside = false; }
  };
}
syncBuiltinESMExports();
const { confirmDraft, draftOf } = await import('../cli/lib/draft.mjs'), { unpublishDeck } = await import('../cli/lib/site.mjs'), { listErrors } = await import('../cli/lib/errors.mjs');
try {
  if (what === 'confirm') confirmDraft(dir, version);
  else unpublishDeck(dir, 'second-talk', what === 'draft' ? draftOf(({ result }) => ({ kind: 'unpublish', slug: 'second-talk', title: result.title })) : undefined);
  console.log(JSON.stringify({ ok: true, steps: step }));
} catch (e) { console.log(JSON.stringify({ ok: false, steps: step, errors: listErrors(e) })); }
