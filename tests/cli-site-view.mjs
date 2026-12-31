/** The pages of an archive in a browser window: slides against the pictures of the app, themes, the viewer, the library, small screens. */
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { preview } from '../cli/lib/preview.mjs';
import { testDeck } from './site-deck.mjs';
import { mslides, mslidesEnv } from './cli-command.mjs';
import { makeTempDir } from './tmp-utils.mjs';

const root = path.join(import.meta.dirname, '..'), dir = makeTempDir('mathslides-site-view-'), at = (...p) => path.join(dir, ...p), example = path.join(root, 'docs/ai/examples/gradient-descent');
const cli = (...args) => { const p = spawnSync(...mslides(...args, '--json'), { cwd: dir, encoding: 'utf8', env: mslidesEnv({ MSLIDES_SITE: at('site') }) }), r = JSON.parse(p.stdout); assert.ok(r.ok, JSON.stringify(r.errors)); return r; };

const ops = fs.readdirSync(example).find((f) => f.endsWith('.json'));
cli('new', path.join(example, ops), '--out', 'gradient.mslides');
fs.writeFileSync(at('everything.mslides'), JSON.stringify(testDeck()));
cli('site', 'init', 'site', '--title', 'Slides', '--intro', 'A test.');
cli('publish', 'gradient.mslides', '--slug', 'gradient', '--category', 'Lecture', '--date', '2026-03', '--tags', 'optimization');
cli('publish', 'everything.mslides', '--slug', 'everything', '--category', 'Talk', '--date', '2024-01-15');
const slides = ['gradient', 'everything'].map((slug) => ({ slug, png: cli('render', `${slug}.mslides`, '--out', `png-${slug}`).pictures.map((p) => p.file) }));

const server = await preview(at('site/public'), 0), job = at('job.json');
fs.writeFileSync(job, JSON.stringify({ url: `http://localhost:${server.address().port}/`, profile: at('profile'), slides, decks: 2, category: { name: 'Lecture', count: 1 }, viewer: { slug: 'gradient', slides: slides[0].png.length, word: 'step', search: 'step' } }));
const p = spawn(createRequire(import.meta.url)('electron'), [path.join(root, 'tests/site-view.cjs')], { env: { ...process.env, SITE_JOB: job }, stdio: ['ignore', process.env.SITE_VERBOSE ? 'inherit' : 'ignore', 'ignore'] });
await new Promise((r) => { p.on('close', r); });
server.closeAllConnections(); server.close();
const results = JSON.parse(fs.readFileSync(`${job}.answer`, 'utf8')), bad = results.filter((r) => !r.ok);
assert.deepEqual(bad, [], `${bad.length} of ${results.length} checks failed`);
console.log(`PASS site pages: ${results.length} checks, ${slides.flatMap((s) => s.png).length} slides like the app`);
