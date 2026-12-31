/**
 * Files opened from the Finder while the engine works always reach the editor, whether it is running or not.
 *   node tests/packaged/open-files.mjs "/Applications/MathSlides Trial.app"     (scripts/trial-build.mjs)
 * ONLY FOR CI: it opens windows and uses the ordinary data folder of the trial app.
 */
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { makeTempDir } from '../tmp-utils.mjs';

if (!process.env.CI) { console.error('This test opens many windows. It is for CI.'); process.exit(1); }
const app = path.resolve(process.argv[2]), run = promisify(execFile), top = fs.realpathSync(makeTempDir('mathslides-open-')), pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const command = path.join(app, 'Contents/Resources/bin/mslides'), editor = path.join(app, 'Contents/MacOS', path.basename(app, '.app')), list = path.join(os.homedir(), 'Library/Application Support/math-slides-trial/native-files.json');
execFileSync('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-f', app]);
const received = () => { try { return JSON.parse(fs.readFileSync(list, 'utf8')); } catch { return []; } };
const pids = () => { try { return execFileSync('pgrep', ['-xf', `${editor}.*`], { encoding: 'utf8' }).trim().split('\n').filter(Boolean); } catch { return []; } };
const deck = path.join(top, 'deck.mslides'); await run(command, ['new', path.join(import.meta.dirname, '../../docs/ai/examples/gradient-descent/ops.json'), '--out', deck]);
const TIMES = 24, late = []; let cold = 0;
for (let i = 0; i < TIMES; i++) {
  if (i % 4 === 0) { for (const p of pids()) try { process.kill(Number(p)); } catch { /* gone */ } for (let n = 0; n < 100 && pids().length; n++) await pause(50); cold++; }
  const file = path.join(top, `talk ${i}.mstrial`); fs.copyFileSync(deck, file);
  const job = run(command, ['render', deck, '1', '--out', path.join(top, `p${i}`)]); await pause((i * 137) % 1400);
  await run('open', [file]); const t = Date.now(); while (!received().includes(file) && Date.now() - t < 30000) await pause(50);
  if (!received().includes(file)) late.push(`${i} (${(i * 137) % 1400} ms after the start of the engine, editor ${i % 4 ? 'running' : 'closed'})`);
  await job;
}
for (const p of pids()) try { process.kill(Number(p)); } catch { /* gone */ }
assert.deepEqual(late, [], 'did not reach the editor');
console.log(`PASS ${TIMES} files opened while the engine worked, ${cold} of them with the editor closed: all reached the editor`);
