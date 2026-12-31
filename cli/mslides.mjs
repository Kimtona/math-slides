#!/usr/bin/env node
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { engine, page } from './lib/engine.mjs';
import { closest, errorText, listErrors, MslidesError, MslidesErrors } from './lib/errors.mjs';
import { baseOf, readDeck, sameFile, saveDeck } from './lib/files.mjs';
import { mergeAssets, mergeDeck } from './lib/merge.mjs';
import { checkBases, parseOps, prepareOps } from './lib/ops.mjs';
import { preview } from './lib/preview.mjs';
import { checkSchema } from './lib/schema-check.mjs';
import { changeSite, findSite, initSite, openSite, planPublish, publishDeck, settings, unpublishDeck } from './lib/site.mjs';
import { tempDir } from './lib/temp.mjs';
import { upload } from './lib/upload.mjs';
import { outline, viewSlide } from './lib/view.mjs';

delete process.env.ELECTRON_RUN_AS_NODE; // set by the command inside of the app: only for this process, not for the engine or git
const home = path.dirname(fileURLToPath(import.meta.url));
const HELP = `mslides reads, makes and edits MathSlides decks (.mslides).

  mslides docs     [guide|format|layouts|publishing]  how to use it; start with "mslides docs guide"
  mslides outline  <file>                       number, id, layout, kind and title of every slide
  mslides show     <file> <slide…> [--full]     content of slides (number or id)
  mslides layouts                               layouts, their areas and how much fits
  mslides new      <ops.json> --out <file>      make a deck                  [--force] [--no-backup]
  mslides apply    <file> <ops.json>            edit a copy, <name>.ai.mslides
                     [--out <file>] [--in-place] [--force] [--no-backup] [--no-base]
  mslides validate <file> [slide…] [--info]     look for mistakes
  mslides render   <file> [slide…] --out <dir>  a PNG of every slide  [--scale 1] [--sheet]
  mslides schema                                JSON Schema of the file

An archive is a folder with a web page of your slides. Only "site push --confirm" sends anything online.
  mslides site init <folder>                    make an archive   [--title Slides] [--owner …] [--intro …] [--home <address>]
  mslides site set | list | rebuild             change its settings, show what is in it, make its pages again
  mslides site preview                          show it in the browser of this computer   [--port 4321]
  mslides site push                             show what would change online; --confirm <version> sends it
  mslides publish  <file>                       put a deck into the archive, or update it at the same address
                     --category Paper|Lecture|Research|Talk --date 2026-12
                     [--tags a,b] [--event …] [--abstract …] [--title …] [--slug …] [--update <slug>] [--new] [--allow <code>]
  mslides unpublish <slug>                      take a deck out of the archive
  --site <folder>, MSLIDES_SITE or the current folder says which archive

  --json   answer in JSON: {"ok": true, …} or {"ok": false, "errors": [{code, message, fix, …}]}
  <ops.json> can be - (standard input)
  Exit code: 0 done, 1 not done and nothing written, 2 validate found errors.`;
const usage = (message, fix = 'Run "mslides help".') => { throw new MslidesError('usage', message, fix); };

const readJson = (name) => JSON.parse(readFileSync(path.join(home, 'data', name), 'utf8'));
const pickSlides = (deck, wanted) => wanted.map((w) => deck.slides.find((s) => s.id === w) ?? (/^\d+$/.test(w) ? deck.slides[Number(w) - 1] : undefined)
  ?? (() => { throw new MslidesError('unknown-slide', `there is no slide ${w}`, `Give a number from 1 to ${deck.slides.length} or an id from "mslides outline".`); })());
const readOps = (file) => {
  if (!file) usage('no operations file is given', 'mslides apply talk.mslides ops.json');
  let source;
  try { source = readFileSync(file === '-' ? 0 : file, 'utf8'); } catch (e) { throw new MslidesError('file-not-found', `the operations file ${file} cannot be read (${e.code})`, 'Check the path.'); }
  return { ...parseOps(source, file === '-' ? 'the input' : file), dir: file === '-' ? process.cwd() : path.dirname(path.resolve(file)) };
};
/** Adds the slide number to what an error says about its place. */
const numbered = (deck) => (e) => { if (e instanceof MslidesError && e.slide && !e.n) { const n = deck?.slides.findIndex((s) => s.id === e.slide) + 1; if (n) e.n = n; } throw e; };

const LEVELS = ['error', 'warning', 'info'];
const tally = (findings) => Object.fromEntries(LEVELS.map((l) => [`${l}s`.replace('infos', 'notes'), findings.filter((f) => f.level === l).length]));
function findingLines(findings, info) {
  const shown = findings.filter((f) => info || f.level !== 'info'), t = tally(findings);
  return [
    ...shown.flatMap((f) => [`${f.level} [${f.code}] ${f.n ? `slide ${f.n} (${f.slide})` : 'file'}${f.el ? `, element ${f.el}` : ''}${f.with ? ` and ${f.with}` : ''}: ${f.message}`, ...(f.fix ? [`  fix: ${f.fix}`] : [])]),
    `${t.errors} errors, ${t.warnings} warnings, ${t.notes} notes${t.notes && !info ? ' ("mslides validate --info" shows them)' : ''}`,
  ];
}

/** Runs the operations and saves the result. `source` = the deck they are for, absent for a new one. */
async function edit({ source, spec, out, expected, inPlace, keep }) {
  const job = prepareOps(spec.ops, spec.dir, source?.data.deck);
  const r = await engine('apply', { file: source?.path, args: { ...job, fresh: !source } }).catch(numbered(source?.data.deck));
  const deck = source ? mergeDeck(source.data.deck, r.before, r.deck) : r.deck;
  if (source && !inPlace) deck.id = randomBytes(8).toString('base64url').slice(0, 10); // a copy is a document of its own
  const assets = mergeAssets(source?.data.assets ?? {}, r.assets, source?.data.deck ?? deck, deck), data = { ...(source?.data ?? { format: 'mathslides', version: 1 }), deck, assets };
  const known = new Set(source ? checkSchema(readJson('mslides.schema.json'), source.data, 1000).map((x) => x.path + x.message) : []);
  const bad = checkSchema(readJson('mslides.schema.json'), data, 1000).find((x) => !known.has(x.path + x.message));
  if (bad) throw new MslidesError('bad-result', `the result would not be a valid file: ${bad.path} ${bad.message}`, 'If you sent a "doc", correct it. Otherwise this is a fault of mslides: please report it.');
  const saved = saveDeck(out, data, { expected, keep });
  const changed = r.changed.map((id) => { const s = deck.slides.find((x) => x.id === id); return { n: deck.slides.indexOf(s) + 1, slide: id, base: baseOf(s) }; });
  return {
    data: { written: path.resolve(out), ...(saved.backup ? { backup: saved.backup } : {}), slides: deck.slides.length, changed, unchanged: deck.slides.length - changed.length, names: r.names, summary: tally(r.findings), findings: r.findings },
    lines: [
      `written: ${path.resolve(out)}`, ...(saved.backup ? [`backup of the old file: ${saved.backup}`] : []),
      `${deck.slides.length} slides, ${changed.length} new or changed, ${deck.slides.length - changed.length} untouched`,
      ...(source ? changed.map((c) => `  slide ${c.n}  ${c.slide}  base ${c.base}`) : []),
      ...(Object.keys(r.names).length && !source ? [`names: ${Object.entries(r.names).map(([k, v]) => `${k} = ${v}`).join(', ')}`] : []),
      ...findingLines(r.findings, false), 'Look at the slides: mslides render',
    ],
  };
}

// ---------- the archive ----------
const reviewLines = (list) => list.map((f) => `  ${f.level === 'allowed' ? 'allowed' : 'look at'} [${f.code}] ${f.n ? `slide ${f.n}: ` : ''}${f.message}`);
async function publish(file, flags) {
  const dir = findSite(flags.site), source = readDeck(file), { entry } = planPublish(openSite(dir), source.data.deck, flags), temp = tempDir('mslides');
  try {
    const shots = source.data.deck.slides.map((s, i) => ({ n: i + 1, slide: s.id, out: path.join(temp.dir, `${i + 1}.webp`), format: 'webp', scale: i ? 0.375 : 0.75 }));
    const engineResult = await engine('publish', { file: source.path, shots, srgb: true }).catch(numbered(source.data.deck));
    const allow = (flags.allow ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    const r = publishDeck(dir, { entry, engineResult, thumbs: shots.map((s) => readFileSync(s.out)), pageDir: path.dirname(page()), file, allow });
    if (r.stops) throw new MslidesErrors(r.stops.map((f) => new MslidesError(f.code, f.message, `${f.fix} If everyone may see it: --allow ${f.code}`, { slide: f.slide, n: f.n })));
    const { review, removed, updated, changed, links, site } = r, left = [removed.croppedPictures && `the hidden parts of ${removed.croppedPictures} cropped pictures`, removed.offSlide && `${removed.offSlide} elements beside the slides`].filter(Boolean);
    return {
      data: { site: dir, slug: entry.slug, title: entry.title, updated, ...(changed ? { changed } : {}), slides: engineResult.slides.length, page: path.join(dir, 'public', entry.slug, 'index.html'), leftOut: removed, links, review, online: false },
      lines: [
        `${updated ? 'updated' : 'published'} on this computer: "${entry.title}" at ${entry.slug}/ (${engineResult.slides.length} slides${changed ? `; ${changed.added} new, ${changed.changed} changed, ${changed.removed} removed` : ''})`,
        `left out: speaker notes${left.length ? `, ${left.join(', ')}` : ''}`,
        ...(review.length ? [`${review.length} to look at before it goes online:`, ...reviewLines(review)] : ['nothing private was found in the text']),
        ...(links.length ? [`links to other pages: ${links.join('  ')}`] : []),
        `The text inside pictures is not checked: look at every slide. mslides site preview --site ${JSON.stringify(dir)}`,
        ...(site.remote ? ['Nothing online has changed: that needs "mslides site push".'] : []),
      ],
    };
  } finally { temp.remove(); }
}
const SETTINGS = ['title', 'owner', 'intro', 'home', 'url', 'remote', 'branch'];
const SITE = {
  init: { flags: SETTINGS, run: (folder, flags) => { const dir = path.resolve(folder); initSite(dir, flags); return { data: { site: dir }, lines: [`made the archive ${dir}`, `public/ is the web page, data/ stays with you. Next: mslides publish <file> --site ${JSON.stringify(dir)} --category … --date …`] }; } },
  set: { flags: SETTINGS, run: (dir, site, flags) => {
    const s = settings(flags);
    if (Object.keys(s).length) changeSite(dir, (x) => { Object.assign(x, s); });
    const now = Object.fromEntries(SETTINGS.map((k) => [k, { ...site, ...s }[k]]));
    return { data: { site: dir, settings: now }, lines: Object.entries(now).map(([k, v]) => `${k.padEnd(7)} ${v || '-'}`) };
  } },
  list: { run: (dir, site) => ({
    data: { site: dir, decks: site.decks.map(({ slug, title, date, category, tags, event, abstract, slides, published, updated, review }) => ({ slug, title, date, category, tags, event, abstract, slides, published, updated, review })), retired: site.retired.map((r) => r.slug) },
    lines: site.decks.length ? [...site.decks].sort((a, b) => b.date.localeCompare(a.date)).map((d) => `${d.date.padEnd(10)}  ${d.category.padEnd(8)}  ${d.slug}  "${d.title}"  ${d.slides} slides`) : ['nothing is published yet'],
  }) },
  rebuild: { run: (dir) => { changeSite(dir, () => ({})); return { data: { site: dir }, lines: ['made the pages again; the slides are the same'] }; } },
  preview: { flags: ['port'], run: async (dir, site, flags) => {
    const port = Number(flags.port ?? 4321);
    if (!Number.isInteger(port) || port < 0 || port > 65535) usage(`--port ${flags.port} is not possible`, 'For example --port 4321');
    const url = `http://localhost:${(await preview(path.join(dir, 'public'), port)).address().port}/`;
    return { data: { site: dir, url }, lines: [`${url}  (only on this computer; Ctrl+C ends it)`] };
  } },
  push: { flags: ['confirm'], run: (dir, site, flags) => {
    const { sent, same, version, to, plan } = upload(dir, site, flags.confirm), review = site.decks.filter((d) => [...plan.add, ...plan.update].includes(d.slug) && d.review.length).map((d) => ({ slug: d.slug, findings: d.review }));
    const what = [...plan.add.map((s) => `  new      ${s}/`), ...plan.update.map((s) => `  changed  ${s}/`), ...plan.remove.map((s) => `  removed  ${s}/`), `  files: ${plan.files.added} new, ${plan.files.changed} changed, ${plan.files.removed} removed`];
    return { data: { site: dir, sent, version, to, plan, review }, lines: same ? [`${to.url} is up to date`] : sent ? [`sent to ${to.remote} (${to.branch}): soon at ${to.url}`, ...what]
      : [`This would change ${to.url} (${to.remote}, ${to.branch}), for everyone to see:`, ...what, ...review.flatMap((r) => [`${r.slug}/ has something to look at:`, ...reviewLines(r.findings)]), `Nothing was sent. To send exactly this: mslides site push --confirm ${version}`] };
  } },
};

// ---------- commands: each gives { data } for --json and { lines } for reading ----------
const COMMANDS = {
  outline: { args: [1, 1], run: ([file]) => {
    const data = outline(readDeck(file).data.deck);
    return { data, lines: [`${data.title}  (${data.slides.length} slides, design ${data.design})`, ...data.slides.map((s) => [String(s.n).padStart(3), s.id, s.layout, s.kind ?? '-', s.title].join('  '))] };
  } },
  show: { args: [2, Infinity], flags: ['full'], run: ([file, ...wanted], flags) => {
    const { deck } = readDeck(file).data, slides = pickSlides(deck, wanted).map((s) => viewSlide(deck, s, flags.full));
    return { data: { slides }, lines: [JSON.stringify(slides.length === 1 ? slides[0] : slides, null, 1)] };
  } },
  layouts: { args: [0, 0], run: () => {
    const layouts = readJson('layouts.json');
    return { data: { layouts }, lines: layouts.map((l) => `${l.id.padEnd(13)} ${l.areas.map((a) => `${a.name}${a.lines ? ` (${a.lines}${a.letters ? ` × ${a.letters}` : ' lines'})` : a.letters ? ` (1-2 × ${a.letters})` : ''}`).join(', ') || 'no areas: free elements only'}`).concat('(lines × Latin letters per line that fit; Korean letters are about twice as wide)') };
  } },
  new: { args: [1, 1], flags: ['out', 'force', 'no-backup'], run: async ([ops], flags) => {
    if (!flags.out) usage('"new" needs a place for the deck', 'mslides new ops.json --out talk.mslides');
    const old = existsSync(flags.out);
    if (old && !flags.force) throw new MslidesError('file-exists', `${flags.out} exists already`, 'Choose another name. --force replaces it (the old file is kept as a backup).');
    const spec = readOps(ops);
    return edit({ spec, out: flags.out, expected: old ? readDeck(flags.out).sha : null, keep: !flags['no-backup'] });
  } },
  apply: { args: [2, 2], flags: ['out', 'in-place', 'force', 'no-backup', 'no-base'], run: async ([file, ops], flags) => {
    if (flags.out && flags['in-place']) usage('--out and --in-place exclude each other', 'Use one of them.');
    const source = readDeck(file), inPlace = !!flags['in-place'], out = inPlace ? file : flags.out ?? file.replace(/(\.ai)?(\.mslides)?$/, '.ai.mslides');
    if (!inPlace && sameFile(out, file)) throw new MslidesError('would-overwrite', `the result would replace ${file} itself`, 'Give another --out. --in-place replaces it on purpose (the old file is kept as a backup).');
    const old = !inPlace && existsSync(out);
    if (old && !flags.force) throw new MslidesError('file-exists', `${out} exists already`, 'Choose another --out; to go on with that file, apply to it with --in-place. --force replaces it (the old file is kept as a backup).');
    const spec = readOps(ops);
    checkBases(spec.base, spec.ops, source.data.deck, baseOf, { required: !flags['no-base'] });
    return edit({ source, spec, out, inPlace, expected: inPlace ? source.sha : old ? readDeck(out).sha : null, keep: !flags['no-backup'] });
  } },
  validate: { args: [1, Infinity], flags: ['info'], run: async ([file, ...wanted], flags) => {
    const source = readDeck(file), only = wanted.length ? new Set(pickSlides(source.data.deck, wanted).map((s) => s.id)) : null;
    const schema = checkSchema(readJson('mslides.schema.json'), source.data).map(({ path: p, message }) => {
      const n = Number(/^\/deck\/slides\/(\d+)/.exec(p)?.[1]) + 1 || undefined, s = n && source.data.deck.slides[n - 1];
      return { level: 'error', code: 'schema', ...(s ? { slide: s.id, n } : {}), message: `${p} ${message}`, fix: 'The file was not written by MathSlides or mslides. Make this part again with an operation.' };
    });
    let found = [];
    try { found = await engine('validate', { file: source.path }); } catch (e) {
      if (!schema.length || !(e instanceof MslidesError) || e.code !== 'engine-failed') throw e;
      schema.push({ level: 'error', code: 'cannot-render', message: `the deck cannot be drawn: ${e.message}`, fix: 'Correct the errors above first.' });
    }
    const findings = [...schema, ...found].filter((f) => !only || !f.slide || only.has(f.slide)), summary = tally(findings);
    return { data: { summary, findings }, lines: findingLines(findings, flags.info), exit: summary.errors ? 2 : 0 };
  } },
  render: { args: [1, Infinity], flags: ['out', 'scale', 'sheet'], run: async ([file, ...wanted], flags) => {
    if (!flags.out) usage('"render" needs a folder for the pictures', 'mslides render talk.mslides --out shots');
    const scale = Number(flags.scale ?? 1);
    if (!(scale >= 0.25 && scale <= 4)) usage(`--scale ${flags.scale} is not possible`, 'Use 0.25 to 4; 1 = 1280 × 720.');
    const source = readDeck(file), { deck } = source.data, dir = path.resolve(flags.out);
    try { mkdirSync(dir, { recursive: true }); } catch (e) { throw new MslidesError('cannot-write', `the folder ${dir} cannot be made (${e.code})`, 'Choose another --out.'); }
    const shots = (wanted.length ? pickSlides(deck, wanted) : deck.slides).map((s) => { const n = deck.slides.indexOf(s) + 1; return { n, slide: s.id, out: path.join(dir, `${String(n).padStart(3, '0')}.png`) }; });
    const sheet = flags.sheet ? path.join(dir, 'overview.png') : undefined;
    await engine('mount', { file: source.path, shots, scale, sheet });
    return { data: { pictures: shots.map(({ n, slide, out }) => ({ n, slide, file: out })), ...(sheet ? { sheet } : {}) }, lines: [...shots.map((s) => s.out), ...(sheet ? [sheet] : [])] };
  } },
  schema: { args: [0, 0], run: () => { const schema = readJson('mslides.schema.json'); return { data: { schema }, lines: [JSON.stringify(schema, null, 1)] }; } },
  publish: { args: [1, 1], flags: ['site', 'title', 'date', 'category', 'tags', 'event', 'abstract', 'slug', 'update', 'new', 'allow'], run: ([file], flags) => publish(file, flags) },
  unpublish: { args: [1, 1], flags: ['site'], run: ([slug], flags) => {
    const dir = findSite(flags.site);
    openSite(dir);
    const { result } = unpublishDeck(dir, slug);
    return { data: { site: dir, removed: slug, title: result.title }, lines: [`"${result.title}" is out of the archive. Its address stays reserved for it. Your file is untouched.`, 'If it is online, it disappears there with the next "mslides site push".'] };
  } },
  site: { args: [1, 2], flags: ['site', 'title', 'owner', 'intro', 'home', 'url', 'remote', 'branch', 'port', 'confirm'], run: ([what, folder], flags) => {
    const own = Object.hasOwn(SITE, what) ? SITE[what] : usage(`there is no command "site ${what}"`, 'mslides site init, set, list, rebuild, preview or push');
    const other = Object.keys(flags).find((k) => k !== 'site' && !own.flags?.includes(k));
    if (other) usage(`"site ${what}" has no option --${other}`);
    if ((what === 'init') !== !!folder) usage(`"site ${what}" is used differently`, what === 'init' ? 'mslides site init <folder>' : `mslides site ${what} --site <folder>`);
    if (what === 'init') return own.run(folder, flags);
    const dir = findSite(flags.site);
    return own.run(dir, openSite(dir), flags);
  } },
  docs: { args: [0, 1], run: ([name = 'guide']) => {
    const files = { guide: 'AI_GUIDE.md', format: 'FORMAT_SPEC.md', layouts: 'LAYOUTS.md', publishing: 'PUBLISHING.md' };
    if (!Object.hasOwn(files, name)) usage(`there is no document "${name}"`, 'mslides docs guide, format, layouts or publishing');
    const file = ['docs', '../docs/ai'].map((d) => path.join(home, d, files[name])).find(existsSync), body = readFileSync(file, 'utf8');
    return { data: { file: path.resolve(file), text: body }, lines: [body.trimEnd()] };
  } },
};

const print = (s) => process.stdout.write(`${s}\n`);
async function main(argv) {
  const json = argv.includes('--json');
  try {
    const options = { json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, ...Object.fromEntries(['full', 'force', 'in-place', 'no-backup', 'no-base', 'info', 'sheet', 'new'].map((k) => [k, { type: 'boolean' }])), ...Object.fromEntries(['out', 'scale', 'site', 'title', 'date', 'category', 'tags', 'event', 'abstract', 'slug', 'update', 'allow', 'owner', 'intro', 'home', 'url', 'remote', 'branch', 'port', 'confirm'].map((k) => [k, { type: 'string' }])) };
    // Ids of slides may begin with "-". There are no short options but -h, so those are not options.
    const hide = (a) => (/^-[^-]/.test(a) && a !== '-h' ? `\0${a}` : a), bare = (a) => (typeof a === 'string' ? a.replace('\0', '') : a);
    let parsed;
    try { parsed = parseArgs({ args: argv.map(hide), options, allowPositionals: true }); } catch (e) { usage(bare(e.message).split('. ')[0], 'Run "mslides help". If it is the id of a slide, give the number of the slide instead.'); }
    const { json: _json, help, ...flags } = Object.fromEntries(Object.entries(parsed.values).map(([k, v]) => [k, bare(v)])), [name, ...args] = parsed.positionals.map(bare);
    if (!name || name === 'help' || help) { print(HELP); return 0; }
    const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : usage(`there is no command "${name}"`, `${closest(name, Object.keys(COMMANDS)) ? `Did you mean "${closest(name, Object.keys(COMMANDS))}"? ` : ''}Run "mslides help".`);
    const other = Object.keys(flags).find((k) => !command.flags?.includes(k));
    if (other) usage(`"${name}" has no option --${other}`);
    if (args.length < command.args[0] || args.length > command.args[1]) usage(`"${name}" is used differently`, HELP.split('\n').find((l) => l.startsWith(`  mslides ${name}`))?.trim());
    const { data, lines, exit = 0 } = await command.run(args, flags);
    print(json ? JSON.stringify({ ok: exit === 0, command: name, ...data }, null, 1) : lines.join('\n'));
    return exit;
  } catch (e) {
    const errors = listErrors(e);
    if (json) print(JSON.stringify({ ok: false, errors }, null, 1)); else process.stderr.write(`${errors.map(errorText).join('\n')}\n`);
    return 1;
  }
}
process.stdout.on('error', (e) => { if (e.code === 'EPIPE') process.exit(0); throw e; }); // … | head
process.exitCode = await main(process.argv.slice(2));
