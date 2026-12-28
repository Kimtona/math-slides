/** Design Benchmark: renders typical academic slides with the layout engine and next to them the v1.3.1 defaults, then checks the result.
 * Run: node scripts/design-benchmark.mjs <output folder>
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { makeTempDir } from '../tests/tmp-utils.mjs';

if (!process.argv[2]) { console.error('Usage: node scripts/design-benchmark.mjs <output folder>'); process.exit(2); }
const out = path.resolve(process.argv[2]);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const d of ['auto', 'v1.3.1']) mkdirSync(path.join(out, d), { recursive: true });
const profile = makeTempDir('mathslides-benchmark-');
const server = await createServer({ root, configLoader: 'runner', cacheDir: path.join(profile, 'vite'), logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
await server.listen();
const url = `http://127.0.0.1:${server.httpServer.address().port}/scripts/design-benchmark/index.html`;
const child = spawn(createRequire(import.meta.url)('electron'), [path.join(root, 'scripts/design-benchmark/capture.cjs')], { env: { ...process.env, BENCHMARK: JSON.stringify({ url, out, profile }) }, stdio: ['ignore', 'inherit', 'inherit'] });
const timer = setTimeout(() => child.kill(), 60_000);
const code = await new Promise((r) => child.on('exit', r));
clearTimeout(timer);
await server.close();
if (code !== 0) { console.error('render failed', code); process.exit(1); }
rmSync(path.join(out, 'sheet.html'), { force: true });

// ---------- automatic checks on what is really on screen ----------
const r = JSON.parse(readFileSync(path.join(out, 'report.json'), 'utf8')), t = r.tokens, E = 1.5;
const allowed = new Set([...Object.values(t.text).map((x) => x.size), ...Object.values(t.fit).flatMap((f) => f.steps), t.caption.size]);
const L = t.space.marginX, R = 1280 - L, T = t.space.marginTop, B = 720 - t.space.marginBottom;
function problems(els) {
  const p = [];
  for (const e of els) if (e.box.x < L - E || e.box.x + e.box.w > R + E || e.box.y < T - E || e.box.y + e.box.h > B + E) p.push(`outside margins: ${e.id}`);
  els.forEach((a, i) => els.slice(i + 1).forEach((b) => {
    if (a.box.x < b.box.x + b.box.w - E && b.box.x < a.box.x + a.box.w - E && a.box.y < b.box.y + b.box.h - E && b.box.y < a.box.y + a.box.h - E) p.push(`overlap: ${a.id} / ${b.id}`);
  }));
  return p;
}
let failed = 0;
const fail = (m) => { failed++; console.log('FAIL ' + m); };
if (!r.stable) fail('a second layout pass changed the deck');
const titles = new Set();
for (const s of r.samples) {
  const els = r.auto[s.id], found = problems(els), overflow = r.issues[s.id].length > 0;
  if (overflow !== s.expectOverflow) fail(`${s.id}: overflow reported=${overflow}, expected=${s.expectOverflow} ${JSON.stringify(r.issues[s.id])}`);
  if (!s.expectOverflow && found.length) fail(`${s.id}: ${found.join('; ')}`);
  const bad = [...new Set(els.flatMap((e) => e.sizes))].filter((z) => !allowed.has(z));
  if (bad.length) fail(`${s.id}: sizes outside the tokens: ${bad}`);
  if (!['title', 'title-left', 'section', 'takeaway', 'finish'].includes(s.preset)) { const b = els.find((e) => r.slots[e.id] === 'title').box; titles.add(`${b.x},${b.y}`); }
  console.log(`${s.id.padEnd(16)} auto: ${String(found.length).padStart(2)} problems${overflow ? ' (overflow flagged)' : ''}   v1.3.1: ${problems(r.legacy[s.id]).length}   sizes: ${[...new Set(els.flatMap((e) => e.sizes))].join(', ')}`);
}
if (titles.size !== 1) fail('titles start at different places: ' + [...titles].join(' | '));
console.log(failed ? `${failed} FAILED` : 'ALL PASS'); console.log('Output: ' + out);
process.exit(failed ? 1 : 0);
