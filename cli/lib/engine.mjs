import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MslidesError } from './errors.mjs';
import { tempDir } from './temp.mjs';

const home = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIMIT = 180_000;
/** Run by Electron instead of Node.js: this is the command inside of the app, and the same program is the engine. */
const inApp = !!process.versions.electron, REINSTALL = 'Install MathSlides again.';

/** The built page: next to the command when it is installed, in dist-cli when it runs from the source. */
export function page() {
  const found = ['page', '../dist-cli/page'].map((p) => path.join(home, p, 'index.html')).find(existsSync);
  if (!found) throw new MslidesError('not-built', 'the engine page is missing', inApp ? REINSTALL : 'Run "npm run cli:build" in the MathSlides folder.');
  return found;
}
/** Any Electron will do: MSLIDES_ELECTRON, the one that runs this already, or the package next to the command. */
function electron() {
  if (process.env.MSLIDES_ELECTRON) return process.env.MSLIDES_ELECTRON;
  if (inApp) return process.execPath;
  const require = createRequire(import.meta.url), fix = 'Run "npm install" in the folder of mslides (this needs the internet once), or set MSLIDES_ELECTRON to an Electron program.';
  let home;
  try { home = path.dirname(require.resolve('electron/package.json')); } catch { throw new MslidesError('no-electron', 'Electron is not installed', fix); }
  if (!existsSync(path.join(home, 'path.txt'))) { // it fetches its program when it is first used; its messages must not get into our answer
    process.stderr.write('mslides: fetching Electron, only this once …\n');
    if (spawnSync(process.execPath, [path.join(home, 'install.js')], { stdio: ['ignore', 2, 2] }).status !== 0) throw new MslidesError('no-electron', 'the program of Electron could not be fetched', fix);
  }
  return require('electron');
}

/** Runs one call of cli/engine/main.tsx in a hidden window that has its own temporary profile. */
export async function engine(call, { file, args, shots, scale, sheet, srgb } = {}) {
  let child;
  const program = electron(), temp = tempDir('mslides', () => child?.kill('SIGKILL')), { dir } = temp, jobFile = path.join(dir, 'job.json');
  try {
    writeFileSync(jobFile, JSON.stringify({ page: page(), call, file, args, shots, scale, sheet, srgb }));
    let log = '', late = false;
    await new Promise((resolve, reject) => {
      const p = child = spawn(program, [path.join(home, 'engine.cjs')], { env: { ...process.env, MSLIDES_JOB: jobFile, MSLIDES_PROFILE: path.join(dir, 'profile') }, stdio: ['ignore', 'ignore', 'pipe'] });
      const timer = setTimeout(() => { late = true; p.kill('SIGKILL'); }, LIMIT);
      p.stderr.on('data', (d) => { log = (log + d).slice(-2000); });
      p.on('error', (e) => { clearTimeout(timer); reject(new MslidesError('no-electron', `Electron does not start: ${e.message}`, inApp ? REINSTALL : 'Reinstall it, or set MSLIDES_ELECTRON to an Electron program.')); });
      p.on('close', () => { clearTimeout(timer); child = null; resolve(); });
    });
    if (!existsSync(`${jobFile}.answer`)) throw new MslidesError('engine-failed', late ? 'the engine did not answer in time' : 'the engine stopped without an answer', 'Try again. In a sandbox, Electron must be allowed to start.', { details: log.trim() || undefined });
    const { value, problem } = JSON.parse(readFileSync(`${jobFile}.answer`, 'utf8'));
    if (problem) { const { code, message, fix, stack, ...where } = problem; throw new MslidesError(code, message, fix, { ...where, details: stack }); }
    return value;
  } finally { temp.remove(); }
}
