#!/usr/bin/env node
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { engine } from './lib/engine.mjs';
import { closest, errorText, listErrors, MslidesError } from './lib/errors.mjs';
import { baseOf, readDeck, sameFile, saveDeck } from './lib/files.mjs';
import { mergeAssets, mergeDeck } from './lib/merge.mjs';
import { checkBases, parseOps, prepareOps } from './lib/ops.mjs';
import { checkSchema } from './lib/schema-check.mjs';
import { outline, viewSlide } from './lib/view.mjs';

const home = path.dirname(fileURLToPath(import.meta.url));
const HELP = `mslides reads, makes and edits MathSlides decks (.mslides).

  mslides docs     [guide|format|layouts]       how to use it; start with "mslides docs guide"
  mslides outline  <file>                       number, id, layout, kind and title of every slide
  mslides show     <file> <slide…> [--full]     content of slides (number or id)
  mslides layouts                               layouts, their areas and how much fits
  mslides new      <ops.json> --out <file>      make a deck                  [--force] [--no-backup]
  mslides apply    <file> <ops.json>            edit a copy, <name>.ai.mslides
                     [--out <file>] [--in-place] [--force] [--no-backup] [--no-base]
  mslides validate <file> [slide…] [--info]     look for mistakes
  mslides render   <file> [slide…] --out <dir>  a PNG of every slide  [--scale 1] [--sheet]
  mslides schema                                JSON Schema of the file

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
  docs: { args: [0, 1], run: ([name = 'guide']) => {
    const files = { guide: 'AI_GUIDE.md', format: 'FORMAT_SPEC.md', layouts: 'LAYOUTS.md' };
    if (!Object.hasOwn(files, name)) usage(`there is no document "${name}"`, 'mslides docs guide, mslides docs format or mslides docs layouts');
    const file = ['docs', '../docs/ai'].map((d) => path.join(home, d, files[name])).find(existsSync), body = readFileSync(file, 'utf8');
    return { data: { file: path.resolve(file), text: body }, lines: [body.trimEnd()] };
  } },
};

const print = (s) => process.stdout.write(`${s}\n`);
async function main(argv) {
  const json = argv.includes('--json');
  try {
    const options = { json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, ...Object.fromEntries(['full', 'force', 'in-place', 'no-backup', 'no-base', 'info', 'sheet'].map((k) => [k, { type: 'boolean' }])), out: { type: 'string' }, scale: { type: 'string' } };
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
