#!/usr/bin/env node
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { engine, page } from './lib/engine.mjs';
import { closest, errorText, listErrors, MslidesError, MslidesErrors } from './lib/errors.mjs';
import { confirmDraft, discardDrafts, draftOf, listDrafts, openDraft } from './lib/draft.mjs';
import { baseOf, readDeck, sameFile, saveDeck } from './lib/files.mjs';
import { mergeAssets, mergeDeck } from './lib/merge.mjs';
import { checkBases, parseOps, prepareOps } from './lib/ops.mjs';
import { preview } from './lib/preview.mjs';
import { redact } from './lib/privacy.mjs';
import { checkSchema } from './lib/schema-check.mjs';
import { changeSite, findSite, initSite, openSite, planPublish, publishDeck, settings, unpublishDeck } from './lib/site.mjs';
import { compareDeck, contentOf, drawDeck } from './lib/status.mjs';
import { checkConnection, push, readRecord, siteStatus, waiting } from './lib/upload.mjs';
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
  mslides site status                           what is confirmed here, uploaded, and shown by the web site   [--local | --web]
  mslides site check                            is everything there that an upload needs? Sends nothing
  mslides publish  <file>                       put a deck into the archive, or update it at the same address
                     --category Paper|Lecture|Research|Talk --date 2026-12
                     [--tags a,b] [--event …] [--abstract …] [--title …] [--slug …] [--update <slug>] [--new] [--allow <code or id>]
  mslides unpublish <slug>                      take a deck out of the archive
  … --draft                                     the same two as a draft: the archive stays as it is until you confirm it
                     [--show-blocked]           also when something must not go online: to look at, not to confirm
  mslides site draft [show|preview|confirm|discard] [version]
  mslides status   <file>                       has the deck changed since it was published?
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
const reviewLines = (list) => list.map((f) => `  ${{ allowed: 'allowed', stop: 'BLOCKED' }[f.level] ?? 'look at'} [${f.level === 'stop' ? f.id : f.code}] ${f.n ? `slide ${f.n}: ` : ''}${f.message}`);
const at = (dir) => `--site ${JSON.stringify(dir)}`;
/** What a draft tells about itself. `waiting`: what else an upload would change, as far as this computer knows. */
function draftData(dir, d) {
  const { format: _f, data: _d, source, ...rest } = d, folder = path.join(dir, '.mslides/drafts', d.version);
  return { ...rest, stale: !!d.stale, ...(source ? { file: source.file } : {}), page: path.join(folder, 'public', ...(d.kind === 'unpublish' ? [] : [d.slug]), 'index.html'), waiting: waiting(JSON.parse(readFileSync(path.join(folder, 'data/archive.json'), 'utf8')), readRecord(dir, openSite(dir))) };
}
const draftLines = (dir, d) => [`draft ${d.version}: ${d.kind === 'unpublish' ? 'take out' : d.updated ? 'update' : 'publish'} "${d.title}" (${d.slug}/)${d.stale ? ' — out of date: the archive has changed, make a new draft' : ''}`];
const draftNext = (dir, d) => [`The archive is unchanged. Look at it: mslides site draft preview ${d.version} ${at(dir)}`, d.blocked ? 'It cannot be confirmed: correct the deck, or make the draft again with --allow <id> for everything that is BLOCKED' : `Then: mslides site draft confirm ${d.version}, or discard`];

async function publish(file, flags) {
  if (flags['show-blocked'] && !flags.draft) usage('--show-blocked is only for a draft', 'mslides publish <file> --draft --show-blocked');
  if (flags.source !== undefined && !flags.draft) usage('--source is only for a draft', 'It says which deck a copy was made from. Without --draft, publish the file itself.');
  const dir = findSite(flags.site), source = readDeck(file), { entry } = planPublish(openSite(dir), source.data.deck, flags);
  const { result: engineResult, thumbs } = await drawDeck(source, flags.drawn).catch(numbered(source.data.deck)), from = flags.source === undefined ? source.path : flags.source && path.resolve(flags.source);
  const allow = (flags.allow ?? '').split(',').map((x) => x.trim()).filter(Boolean), content = contentOf(source.data), { removed } = engineResult;
  const links = [...new Set(engineResult.slides.flatMap((s) => s.links))];
  const save = flags.draft && draftOf(({ site, result }) => {
    const { review } = site.decks.find((d) => d.slug === entry.slug);
    return { kind: 'publish', slug: entry.slug, title: entry.title, ...result, slides: engineResult.slides.length, leftOut: removed, links, review, blocked: review.filter((f) => f.level === 'stop').length, source: { file: from, sha: source.sha, key: content.deck } };
  });
  const r = publishDeck(dir, { entry, engineResult, thumbs, pageDir: path.dirname(page()), source: from, allow, blocked: !!flags['show-blocked'], content, ...(save ? { save } : {}) });
  if (r.stops) throw new MslidesErrors(r.stops.map((f) => new MslidesError(f.code, f.message, `${f.fix} If everyone may see it: --allow ${f.id}`, { slide: f.slide, n: f.n })));
  const { review, updated, changed, changes, same, site, draft } = r, left = [removed.croppedPictures && `the hidden parts of ${removed.croppedPictures} cropped pictures`, removed.offSlide && `${removed.offSlide} elements beside the slides`].filter(Boolean);
  const now = draft && draftData(dir, draft);
  return {
    data: { site: dir, slug: entry.slug, title: entry.title, updated, ...(changed ? { changed, changes, same } : {}), slides: engineResult.slides.length, page: now?.page ?? path.join(dir, 'public', entry.slug, 'index.html'), leftOut: removed, links, review, online: false, ...(now ? { draft: now } : {}) },
    lines: [
      draft ? `draft ${draft.version}: "${entry.title}" at ${entry.slug}/ (${engineResult.slides.length} slides${changed ? `; ${changed.added} new, ${changed.changed} changed, ${changed.removed} removed` : ''})`
        : `${updated ? 'updated' : 'published'} on this computer: "${entry.title}" at ${entry.slug}/ (${engineResult.slides.length} slides${changed ? `; ${changed.added} new, ${changed.changed} changed, ${changed.removed} removed` : ''})`,
      `left out: speaker notes${left.length ? `, ${left.join(', ')}` : ''}`,
      ...(review.length ? [`${review.length} to look at before it goes online:`, ...reviewLines(review)] : ['nothing private was found in the text']),
      ...(links.length ? [`links to other pages: ${links.join('  ')}`] : []),
      ...(draft ? ['The text inside pictures is not checked: look at every slide.', ...draftNext(dir, draft)] : [`The text inside pictures is not checked: look at every slide. mslides site preview ${at(dir)}`]),
      ...(!draft && site.remote ? ['Nothing online has changed: that needs "mslides site push".'] : []),
    ],
  };
}
async function show(root, flags) {
  const port = Number(flags.port ?? 4321);
  if (!Number.isInteger(port) || port < 0 || port > 65535) usage(`--port ${flags.port} is not possible`, 'For example --port 4321');
  return `http://localhost:${(await preview(root, port)).address().port}/`;
}
const DRAFT = {
  list: (dir) => { const all = listDrafts(dir); return { data: { site: dir, drafts: all.map((d) => draftData(dir, d)) }, lines: all.length ? all.flatMap((d) => draftLines(dir, d)) : ['there is no draft'] }; },
  show: (dir, version) => { const { draft } = openDraft(dir, version); return { data: { site: dir, draft: draftData(dir, draft) }, lines: [...draftLines(dir, draft), ...(draft.review?.length ? reviewLines(draft.review) : []), ...draftNext(dir, draft)] }; },
  preview: async (dir, version, flags) => {
    const { draft, folder } = openDraft(dir, version), url = await show(path.join(folder, 'public'), flags), first = draft.kind === 'unpublish' ? url : `${url}${draft.slug}/`;
    return { data: { site: dir, url, page: first, version: draft.version }, lines: [`${first}  (draft ${draft.version}, only on this computer; Ctrl+C ends it)`] };
  },
  confirm: (dir, version, flags) => {
    if (!version) usage('which draft is confirmed has to be said', 'mslides site draft confirm <version>: the version of the draft you looked at');
    const { draft, already } = confirmDraft(dir, version, { deck: flags.deck }), site = openSite(dir);
    return { data: { site: dir, version, slug: draft.slug, kind: draft.kind, already, online: false }, lines: [`confirmed on this computer: ${draft.kind === 'unpublish' ? `"${draft.title}" is out of the archive` : `"${draft.title}" at ${draft.slug}/`}`, ...(site.remote ? [`Nothing online has changed yet. See what would: mslides site push. To send exactly this version: mslides site push --confirm ${version}`] : [])] };
  },
  discard: (dir, version) => { const gone = discardDrafts(dir, version); return { data: { site: dir, discarded: gone }, lines: [gone.length ? `discarded ${gone.join(', ')}; the archive is unchanged` : 'there was no draft'] }; },
};
const UPLOAD = {
  'no-remote': 'the archive has no place online yet', never: 'not uploaded yet', uploaded: 'uploaded', waiting: 'there are changes that are not uploaded', failed: 'the last upload failed; what you confirmed is kept, send it again', uploading: 'an upload is running',
  unknown: 'the last upload was interrupted, and the repository cannot be reached to see whether it arrived', 'online-changed': 'online is something that was not sent from here; nothing will be replaced', 'online-unknown': 'online is another state of this archive, and it is not known where it was sent from', 'online-empty': 'the branch online is empty now', 'not-this-site': 'online is something other than this archive',
};
const WEB = { live: 'shows what was uploaded', 'not-yet': 'does not show it yet (this can take some minutes)', unreachable: 'cannot be reached', unchecked: 'not checked' };
const MARK = { ok: 'ok         ', failed: 'FAILED     ', unconfirmed: 'unconfirmed' };
/** What an upload would change, and how the last one ended, without asking anyone. */
const localState = async (dir) => { const { confirmed, upload, waiting: w } = await siteStatus(dir, { ask: false }); return { version: confirmed.version, upload, waiting: w }; };
const SETTINGS = ['title', 'owner', 'intro', 'home', 'url', 'remote', 'branch'];
const SITE = {
  init: { flags: SETTINGS, run: (folder, flags) => { const dir = path.resolve(folder); initSite(dir, flags); return { data: { site: dir }, lines: [`made the archive ${dir}`, `public/ is the web page, data/ stays with you. Next: mslides publish <file> --site ${JSON.stringify(dir)} --category … --date …`] }; } },
  set: { flags: SETTINGS, run: (dir, site, flags) => {
    const s = settings(flags);
    if (Object.keys(s).length) changeSite(dir, (x) => { Object.assign(x, s); });
    const now = Object.fromEntries(SETTINGS.map((k) => [k, { ...site, ...s }[k]]));
    return { data: { site: dir, settings: now }, lines: Object.entries(now).map(([k, v]) => `${k.padEnd(7)} ${v || '-'}`) };
  } },
  list: { run: async (dir, site) => ({
    data: { site: dir, title: site.title, remote: redact(site.remote), branch: site.branch, url: site.url, ...await localState(dir), decks: site.decks.map(({ slug, deckId, title, ownTitle, date, category, tags, event, abstract, slides, published, updated, review }) => ({ slug, deckId, title, ownTitle, date, category, tags, event, abstract, slides, published, updated, review })), retired: site.retired.map((r) => r.slug), retiredDecks: site.retired },
    lines: site.decks.length ? [...site.decks].sort((a, b) => b.date.localeCompare(a.date)).map((d) => `${d.date.padEnd(10)}  ${d.category.padEnd(8)}  ${d.slug}  "${d.title}"  ${d.slides} slides`) : ['nothing is published yet'],
  }) },
  rebuild: { run: (dir) => { changeSite(dir, () => ({})); return { data: { site: dir }, lines: ['made the pages again; the slides are the same'] }; } },
  preview: { flags: ['port'], run: async (dir, site, flags) => {
    const url = await show(path.join(dir, 'public'), flags);
    return { data: { site: dir, url }, lines: [`${url}  (only on this computer; Ctrl+C ends it)`] };
  } },
  draft: { flags: ['port', 'deck'], args: 2, run: (dir, site, flags, [what = 'list', version]) => {
    if (!Object.hasOwn(DRAFT, what)) usage(`there is no command "site draft ${what}"`, 'mslides site draft show, preview, confirm or discard');
    if (flags.port !== undefined && what !== 'preview') usage(`"site draft ${what}" has no option --port`);
    if (flags.deck !== undefined && what !== 'confirm') usage(`"site draft ${what}" has no option --deck`);
    return DRAFT[what](dir, version, flags);
  } },
  push: { flags: ['confirm'], run: async (dir, _site, flags) => {
    const { site, sent, same, version, to, plan } = await push(dir, flags.confirm), review = site.decks.filter((d) => [...plan.add, ...plan.update].includes(d.slug) && d.review.length).map((d) => ({ slug: d.slug, findings: d.review }));
    const what = [...plan.add.map((s) => `  new      ${s}/`), ...plan.update.map((s) => `  changed  ${s}/`), ...plan.remove.map((s) => `  removed  ${s}/`), `  files: ${plan.files.added} new, ${plan.files.changed} changed, ${plan.files.removed} removed`];
    return { data: { site: dir, sent, version, to, plan, review }, lines: same ? [`${to.remote} (${to.branch}) is up to date`] : sent ? [`sent to ${to.remote} (${to.branch}): soon at ${to.url}`, ...what, 'Whether the web site shows it already: mslides site status']
      : [`This would change ${to.url} (${to.remote}, ${to.branch}), for everyone to see:`, ...what, ...review.flatMap((r) => [`${r.slug}/ has something to look at:`, ...reviewLines(r.findings)]), `Nothing was sent. To send exactly this: mslides site push --confirm ${version}`] };
  } },
  status: { flags: ['local', 'web'], run: async (dir, _site, flags) => {
    if (flags.local && flags.web) usage('--local and --web exclude each other');
    const s = await siteStatus(dir, { ask: flags.web ? 'web' : !flags.local }), drafts = listDrafts(dir), w = s.waiting;
    return { data: { site: dir, ...s, drafts: drafts.map((d) => draftData(dir, d)) }, lines: [
      `confirmed here   version ${s.confirmed.version}`, `repository       ${UPLOAD[s.upload.state]}${s.upload.version ? ` (version ${s.upload.version}${s.upload.at ? `, ${s.upload.at}` : ''})` : ''}`,
      `web site         ${WEB[s.web.state]}`, ...(w ? [...w.add.map((x) => `  not uploaded yet: ${x}/`), ...w.update.map((x) => `  changed since the upload: ${x}/`), ...w.remove.map((x) => `  still online: ${x}/`)] : []),
      ...drafts.flatMap((d) => draftLines(dir, d)), ...(s.upload.problem ? [`[${s.upload.problem.code}] ${s.upload.problem.message}`, `  fix: ${s.upload.problem.fix}`] : []),
    ] };
  } },
  check: { run: async (dir) => {
    const steps = await checkConnection(dir), ready = steps.every((s) => s.state !== 'failed');
    return { data: { site: dir, ready, steps }, lines: [...steps.flatMap((s) => [`${MARK[s.state]}  ${s.what}: ${s.message}`, ...(s.fix ? [`             fix: ${s.fix}`] : [])]), 'Nothing was sent.'] };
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
  publish: { args: [1, 1], flags: ['site', 'title', 'date', 'category', 'tags', 'event', 'abstract', 'slug', 'update', 'new', 'allow', 'draft', 'show-blocked', 'source', 'drawn'], run: ([file], flags) => publish(file, flags) },
  unpublish: { args: [1, 1], flags: ['site', 'draft'], run: ([slug], flags) => {
    const dir = findSite(flags.site);
    openSite(dir);
    const save = flags.draft ? draftOf(({ result }) => ({ kind: 'unpublish', slug, title: result.title })) : undefined, { result, draft } = unpublishDeck(dir, slug, save);
    if (draft) return { data: { site: dir, slug, title: result.title, draft: draftData(dir, draft) }, lines: [`draft ${draft.version}: "${result.title}" is taken out of the archive`, ...draftNext(dir, draft)] };
    return { data: { site: dir, removed: slug, title: result.title }, lines: [`"${result.title}" is out of the archive. Its address stays reserved for it. Your file is untouched.`, 'If it is online, it disappears there with the next "mslides site push".'] };
  } },
  status: { args: [1, 1], flags: ['site', 'drawn'], run: async ([file], flags) => {
    const dir = findSite(flags.site), source = readDeck(file), site = openSite(dir), { id, title } = source.data.deck, entry = id && site.decks.find((d) => d.deckId === id);
    const online = waiting(site, readRecord(dir, site)), draft = listDrafts(dir).find((d) => !d.stale && d.source?.file === source.path);
    if (!entry) {
      const was = id && site.retired.find((r) => r.deckId === id)?.slug, similar = site.decks.find((d) => d.title.trim().toLowerCase() === String(title).trim().toLowerCase())?.slug, still = !!was && !!online?.remove.includes(was);
      return { data: { site: dir, state: 'not-published', ...(was ? { retired: was, stillOnline: still } : {}), ...(similar ? { similar } : {}), ...(draft ? { draft: draft.version } : {}) }, lines: ['not published', ...(still ? [`${was}/ was taken out here, but the repository still has it: mslides site push`] : []), ...(similar ? [`"${similar}" has the same title: this may be a copy of it (publish --update ${similar})`] : [])] };
    }
    const state = await compareDeck(dir, entry, source, flags.drawn), uploaded = !!online && !online.add.includes(entry.slug) && !online.update.includes(entry.slug), stage = uploaded ? 'uploaded' : 'confirmed';
    return { data: { site: dir, state, slug: entry.slug, title: entry.title, published: entry.published, updated: entry.updated, stage, ...(site.url ? { url: `${site.url}${entry.slug}/` } : {}), ...(draft ? { draft: draft.version } : {}) }, lines: [
      { current: 'published, and nothing visible has changed since', changed: 'changed since it was published', unknown: 'not known: another version of mslides drew the published slides. Publish it again to be sure' }[state],
      `${entry.slug}/  ${uploaded ? 'uploaded' : 'confirmed on this computer, not uploaded yet'}`, 'Whether the web site shows it: mslides site status',
    ] };
  } },
  site: { args: [1, 3], flags: ['site', 'title', 'owner', 'intro', 'home', 'url', 'remote', 'branch', 'port', 'confirm', 'local', 'web', 'deck'], run: ([what, folder, version], flags) => {
    const own = Object.hasOwn(SITE, what) ? SITE[what] : usage(`there is no command "site ${what}"`, 'mslides site init, set, list, rebuild, preview, draft, push, status or check');
    const other = Object.keys(flags).find((k) => k !== 'site' && !own.flags?.includes(k));
    if (other) usage(`"site ${what}" has no option --${other}`);
    if (own.args !== 2 && ((what === 'init') !== !!folder || version !== undefined)) usage(`"site ${what}" is used differently`, what === 'init' ? 'mslides site init <folder>' : `mslides site ${what} --site <folder>`);
    if (what === 'init') return own.run(folder, flags);
    const dir = findSite(flags.site);
    return own.run(dir, openSite(dir), flags, [folder, version]);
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
    const options = { json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, ...Object.fromEntries(['full', 'force', 'in-place', 'no-backup', 'no-base', 'info', 'sheet', 'new', 'draft', 'local', 'web', 'show-blocked'].map((k) => [k, { type: 'boolean' }])), ...Object.fromEntries(['out', 'scale', 'site', 'title', 'date', 'category', 'tags', 'event', 'abstract', 'slug', 'update', 'allow', 'owner', 'intro', 'home', 'url', 'remote', 'branch', 'port', 'confirm', 'deck', 'source', 'drawn'].map((k) => [k, { type: 'string' }])) };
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
