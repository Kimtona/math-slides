/**
 * The full test suite of CI, spread over several machines. The one list of tests is the `test` script in package.json; this file only
 * says how it is divided. Nothing is tried again: a test that fails once fails the run.
 *
 *   node scripts/ci-tests.mjs run <shard> <of> <report.json>   runs one part and writes what happened
 *   node scripts/ci-tests.mjs verify <of> <folder>             the reports together must be the whole suite, each test once and passed
 *   node scripts/ci-tests.mjs quick                            the tests that need no Electron (Quick CI, Linux)
 *   node scripts/ci-tests.mjs plan <of>                        shows the division
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** Files in tests/ that are parts of other tests. Everything else there has to be in `npm test`. */
const HELPERS = ['cli-command.mjs', 'electron-env.mjs', 'publish-app.mjs', 'site-deck.mjs', 'site-steps.mjs', 'site-view.cjs', 'tmp-utils.mjs'];

/** Needs no Electron and no macOS. */
const QUICK = ['tmp-cleanup', 'current-slide', 'layout-engine', 'layout-compat', 'layout-remap', 'slide-split', 'typography', 'design-tokens', 'block-line-size', 'line-snap', 'user-prefs-model', 'link-url', 'image-radius-model', 'quick-draw-model', 'table-model', 'math-leaf-color', 'config-model', 'cli-model', 'file-lock'].map((t) => `node tests/${t}.mjs`);

/** Seconds on a CI machine. Only for an even division: a wrong or missing number makes a part longer, never a test disappear. */
const SECONDS = { 'rich-text': 274, table: 142, 'layout-editing': 113, 'file-conflicts': 110, 'layout-stability': 88, 'math-leaf-drag': 75, 'color-opacity': 57, 'cli-site-view': 54, 'cli-draft': 150, 'cli-upload': 90, 'publish-gui': 120, 'publish-trouble': 90, 'window-size': 30, 'cli-preview': 30, 'config-sizes': 46, 'cli-edit': 41, 'markdown-divider': 38, hyperlinks: 37, 'design-ui': 36, 'layout-anchor': 33, 'cli-site': 32, 'layout-drag': 31, 'opacity-links': 31, 'user-prefs': 27, 'layout-ui': 27, config: 26, 'file-lock': 16, settings: 25, 'image-radius': 23, links: 22, 'layout-overflow': 20, 'saved-colors': 20, 'layout-export': 19, caption: 19, 'math-favorites': 19, 'emoji-tool': 15, integration: 15, 'math-leaf-color-ui': 15, 'cli-gui': 12, 'color-opacity-build': 11, 'links-build': 8 };
const nameOf = (test) => test.match(/^node tests\/([\w-]+)\.mjs$/)?.[1];
const cost = (test) => SECONDS[nameOf(test)] ?? (QUICK.includes(test) ? 1 : 30);

/** The commands of `npm test`: tests, and what prepares something for them (every part does that itself). */
export function suite(script) {
  const all = script.split('&&').map((s) => s.trim()), tests = all.filter(nameOf), setup = all.filter((c) => !nameOf(c));
  const unknown = setup.filter((c) => !/^npm run [\w:-]+$/.test(c)), twice = tests.filter((t, i) => tests.indexOf(t) !== i);
  if (unknown.length) throw new Error(`npm test has a command this script does not know: ${unknown.join(', ')}`);
  if (twice.length) throw new Error(`npm test runs a test twice: ${twice.join(', ')}`);
  return { tests, setup };
}

/** Longest first, always to the part with the least work; then in the order of `npm test`. The same on every machine. */
export function divide(tests, of) {
  const parts = Array.from({ length: of }, () => ({ seconds: 0, tests: [] }));
  for (const t of [...tests].sort((a, b) => cost(b) - cost(a) || (a < b ? -1 : 1))) {
    const part = parts.reduce((a, b) => (b.seconds < a.seconds ? b : a));
    part.tests.push(t); part.seconds += cost(t);
  }
  for (const p of parts) p.tests.sort((a, b) => tests.indexOf(a) - tests.indexOf(b));
  return parts;
}

/** What is wrong with the reports of all parts (nothing = the whole suite ran, each test exactly once, and passed). */
export function problems({ tests, setup }, reports, of, sha) {
  const found = [], count = new Map();
  for (let i = 1; i <= of; i++) { const n = reports.filter((r) => r.shard === i).length; if (n !== 1) found.push(`part ${i} of ${of}: ${n} reports`); }
  for (const r of reports) {
    if (r.of !== of || !(r.shard >= 1 && r.shard <= of)) found.push(`a report of part ${r.shard} of ${r.of}`);
    if (r.sha !== sha) found.push(`part ${r.shard} tested ${r.sha}, not ${sha}`);
    for (const c of setup) if (!r.setup.some((s) => s.command === c && s.ok)) found.push(`part ${r.shard}: "${c}" did not succeed`);
    for (const t of r.tests) { count.set(t.command, (count.get(t.command) ?? 0) + 1); if (t.ok !== true) found.push(`FAILED in part ${r.shard}: ${t.command}`); }
  }
  for (const t of tests) { const n = count.get(t) ?? 0; if (n !== 1) found.push(`${n ? `ran ${n} times` : 'did NOT run'}: ${t}`); }
  for (const t of count.keys()) if (!tests.includes(t)) found.push(`not in npm test: ${t}`);
  return found;
}

/** The list itself: every file exists, and no test file was forgotten. */
export function listProblems(tests, files) {
  const listed = tests.map((t) => `${nameOf(t)}.mjs`);
  return [...listed.filter((f) => !files.includes(f)).map((f) => `tests/${f} is in npm test but does not exist`), ...files.filter((f) => /\.[cm]?js$/.test(f) && !listed.includes(f) && !HELPERS.includes(f)).map((f) => `tests/${f} is not in npm test`), ...QUICK.filter((t) => !tests.includes(t)).map((t) => `${t} is in the quick list but not in npm test`)];
}

const seconds = (since) => Math.round((Date.now() - since) / 100) / 10;
function run(command) {
  console.log(`\n=== ${command}`);
  const since = Date.now(), r = spawnSync(command, { shell: true, stdio: 'inherit' }), ok = r.status === 0;
  console.log(`=== ${ok ? 'ok' : `FAILED (${r.signal ?? r.status})`} ${command} ${seconds(since)} s`);
  return { command, ok, seconds: seconds(since) };
}
const summary = (text) => { console.log(text); if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`); };

function main([what, ...args]) {
  const { tests, setup } = suite(JSON.parse(readFileSync('package.json', 'utf8')).scripts.test), wrong = listProblems(tests, readdirSync('tests'));
  if (wrong.length) { console.error(wrong.join('\n')); return 1; }
  if (what === 'plan') { divide(tests, Number(args[0])).forEach((p, i) => console.log(`part ${i + 1}: about ${p.seconds} s, ${p.tests.length} tests\n  ${p.tests.map(nameOf).join(' ')}`)); return 0; }
  if (what === 'quick') { const done = QUICK.map(run), bad = done.filter((t) => !t.ok); summary(`${done.length} quick tests, ${bad.length} failed${bad.map((t) => `\n- ${t.command}`).join('')}`); return bad.length ? 1 : 0; }
  if (what === 'run') {
    const [shard, of] = args.map(Number), part = divide(tests, of)[shard - 1], report = { shard, of, sha: process.env.GITHUB_SHA ?? '', setup: [], tests: [] };
    if (!part || !args[2]) throw new Error('run <shard> <of> <report.json>');
    const save = () => writeFileSync(args[2], JSON.stringify(report, null, 1)); // after every test: a machine that dies leaves what it did
    save();
    for (const c of setup) { report.setup.push(run(c)); save(); }
    for (const t of part.tests) { report.tests.push(run(t)); save(); }
    const bad = [...report.setup, ...report.tests].filter((t) => !t.ok);
    console.log(`\npart ${shard} of ${of}: ${report.tests.length} tests, ${bad.length} failed`);
    return bad.length ? 1 : 0;
  }
  if (what === 'verify') {
    const of = Number(args[0]), files = existsSync(args[1]) ? readdirSync(args[1], { recursive: true }).filter((f) => String(f).endsWith('.json')) : [];
    const reports = files.map((f) => JSON.parse(readFileSync(path.join(args[1], String(f)), 'utf8'))).sort((a, b) => a.shard - b.shard), found = problems({ tests, setup }, reports, of, process.env.GITHUB_SHA ?? '');
    summary(`### Full tests: ${found.length ? 'NOT PASSED' : `all ${tests.length} tests ran once and passed`}\n${found.map((f) => `- ${f}`).join('\n')}\n`);
    summary(`| Part | Tests | Seconds |\n|---|---|---|\n${reports.map((r) => `| ${r.shard} | ${r.tests.length} | ${Math.round([...r.setup, ...r.tests].reduce((n, t) => n + t.seconds, 0))} |`).join('\n')}\n`);
    summary(`<details><summary>Every test</summary>\n\n${reports.flatMap((r) => r.tests.map((t) => `- ${t.ok ? 'ok' : '**FAILED**'} ${nameOf(t.command)} ${t.seconds} s (part ${r.shard})`)).join('\n')}\n</details>`);
    return found.length ? 1 : 0;
  }
  throw new Error('run | verify | quick | plan');
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
