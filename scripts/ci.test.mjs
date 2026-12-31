/** The rules of CI itself (ci-tests.mjs, ci-reuse.mjs, the paths in the workflows). Run: node scripts/ci.test.mjs */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { divide, listProblems, problems, suite } from './ci-tests.mjs';
import { DAYS, JOB, refusal, WORKFLOW } from './ci-reuse.mjs';

const whole = suite(JSON.parse(readFileSync('package.json', 'utf8')).scripts.test), { tests, setup } = whole;
assert.ok(tests.length >= 50); assert.deepEqual(setup, ['npm run cli:build']); assert.deepEqual(listProblems(tests, readdirSync('tests')), []);
assert.throws(() => suite('node tests/a.mjs && node tests/a.mjs'), /twice/); assert.throws(() => suite('node tests/a.mjs && rm x'), /does not know/); assert.throws(() => suite('node tests/a.mjs; node tests/b.mjs'), /does not know/);
assert.match(listProblems(tests, [...readdirSync('tests'), 'forgotten.mjs']).join(), /forgotten\.mjs is not in npm test/); assert.match(listProblems([...tests, 'node tests/gone.mjs'], readdirSync('tests')).join(), /gone\.mjs is in npm test but does not exist/);
for (const of of [1, 2, 3, 4]) { const parts = divide(tests, of); assert.deepEqual(parts.flatMap((p) => p.tests).sort(), [...tests].sort(), 'every test exactly once'); assert.deepEqual(parts, divide([...tests], of)); }
assert.deepEqual(divide(tests, 1)[0].tests, tests, 'one part is npm test'); assert.equal(divide([...tests, 'node tests/new-one.mjs'], 3).flatMap((p) => p.tests).length, tests.length + 1, 'a test without a known time runs too');

const good = () => divide(tests, 3).map((p, i) => ({ shard: i + 1, of: 3, sha: 'x', setup: setup.map((command) => ({ command, ok: true })), tests: p.tests.map((command) => ({ command, ok: true })) }));
const says = (change, pattern) => { const r = good(); change(r); assert.match(problems(whole, r, 3, 'x').join('\n'), pattern); };
assert.deepEqual(problems(whole, good(), 3, 'x'), []);
says((r) => r.pop(), /part 3 of 3: 0 reports/); says((r) => r.push(r[0]), /part 1 of 3: 2 reports/); says((r) => r[1].tests.pop(), /did NOT run/); says((r) => r[1].tests.push(r[0].tests[0]), /ran 2 times/);
says((r) => { r[2].tests[0].ok = false; }, /FAILED in part 3/); says((r) => { r[0].sha = 'y'; }, /part 1 tested y/); says((r) => { r[0].setup[0].ok = false; }, /did not succeed/); says((r) => { r[0].setup = []; }, /did not succeed/); says((r) => r[0].tests.push({ command: 'node tests/other.mjs', ok: true }), /not in npm test/); says((r) => { r.length = 0; }, /did NOT run/);

const now = Date.parse('2027-01-01T00:00:00Z'), ask = { sha: 'abc', repo: 'o/r', id: 9, now }, job = { name: JOB, conclusion: 'success' };
const run = { id: 1, head_sha: 'abc', path: WORKFLOW, repository: { full_name: 'o/r' }, head_repository: { full_name: 'o/r' }, event: 'workflow_dispatch', run_attempt: 1, created_at: '2026-12-31T00:00:00Z' };
assert.equal(refusal(run, [job], ask), '');
for (const change of [{ head_sha: 'abd' }, { id: 9 }, { path: '.github/workflows/quick.yml' }, { head_repository: { full_name: 'fork/r' } }, { head_repository: null }, { event: 'pull_request' }, { run_attempt: 2 }, { created_at: new Date(now - (DAYS + 1) * 86400e3).toISOString() }, { created_at: undefined }]) assert.ok(refusal({ ...run, ...change }, [job], ask), JSON.stringify(change));
for (const jobs of [[], [{ ...job, conclusion: 'failure' }], [{ ...job, conclusion: 'skipped' }], [{ ...job, conclusion: null }], [{ name: 'tests', conclusion: 'success' }], [job, job]]) assert.ok(refusal(run, jobs, ask), JSON.stringify(jobs));

// The workflows skip the same files, and only files that no test, build or package reads.
const list = (f) => readFileSync(`.github/workflows/${f}`, 'utf8').match(/ paths:.*\n((?: +- '.*'\n)+)/)[1].match(/'.*'/g).map((s) => s.slice(1, -1)), rules = list('release.yml');
assert.deepEqual(list('quick.yml'), rules); assert.equal(rules[0], '**'); assert.ok(rules.slice(1).every((r) => r.startsWith('!')));
const glob = (r) => new RegExp(`^${r.replace(/[.]/g, '\\.').replace(/\*\*/g, '§').replace(/\*/g, '[^/]*').replace(/§/g, '.*')}$`), skipped = (file) => rules.slice(1).some((r) => glob(r.slice(1)).test(file));
for (const f of ['README.md', 'CHANGELOG.md', 'HANDOFF.md', 'CLAUDE.md', 'docs/PROJECT_STATUS.md', 'docs/index.html', 'docs/readme/logo.png', '.github/ISSUE_TEMPLATE/config.yml']) assert.ok(skipped(f), f);
for (const f of ['docs/ai/AI_GUIDE.md', 'docs/ai/LAYOUTS.md', 'docs/ai/examples/gradient-descent/ops.json', 'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts', 'index.html', 'src/main.tsx', 'cli/site/FONTS.txt', 'tests/table.mjs', 'scripts/ci-tests.mjs', '.github/workflows/release.yml', 'build/icons/x.png', 'electron/main.cjs', 'src/notes.md', 'docs/new/thing.json']) assert.ok(!skipped(f), f);
console.log('PASS ci rules');
