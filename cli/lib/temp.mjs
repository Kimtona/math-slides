import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** A temporary folder that may hold parts of a deck: it also goes when the command is stopped with Ctrl+C. `stop` ends what still uses it. */
export function tempDir(name, stop) {
  const dir = mkdtempSync(path.join(tmpdir(), `${name}-`));
  const drop = () => { stop?.(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); };
  const signals = { SIGINT: () => process.exit(130), SIGTERM: () => process.exit(143) };
  process.once('exit', drop);
  for (const [s, f] of Object.entries(signals)) process.on(s, f);
  return { dir, remove() { process.off('exit', drop); for (const [s, f] of Object.entries(signals)) process.off(s, f); drop(); } };
}
