import { createHash, randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closest, MslidesError } from './errors.mjs';
import { lock, sha } from './files.mjs';
import { deckPage, libraryPage, missingPage } from './pages.mjs';
import { hasPassword, inspect } from './privacy.mjs';
import { rememberBefore } from './private.mjs';

/**
 * An archive is a folder with two halves:
 *   data/     private: archive.json (entries, settings) and decks/<slug>.json (the slides as they were published)
 *   public/   what visitors get, and nothing else. Made from data/ as a whole on every change.
 * Beside them .mslides/ has the drafts and the record of uploads (private.mjs). Only files of public/ can ever be sent.
 * Slides are drawn once, when their deck is published. Later versions of the app or of the viewer never draw them again.
 * Nothing in this file goes online: that is cli/lib/upload.mjs.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const UI = path.join(here, '../site'), UI_FILES = ['theme.css', 'library.css', 'library.js', 'viewer.css', 'viewer.js'];
export const CATEGORIES = ['Paper', 'Lecture', 'Research', 'Talk'];
const RESERVED = new Set(['ui', 'r', 'fonts', 'assets', 'index', 'search', 'site', 't', '404']);
const stop = (code, message, fix, more) => { throw new MslidesError(code, message, fix, more); };
const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); };
const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE); };
const pretty = (x) => `${JSON.stringify(x, null, 1)}\n`;
const recordFile = (dir, slug) => path.join(dir, 'data/decks', `${slug}.json`);

// ---------- finding and opening ----------
const isSite = (dir) => fs.existsSync(path.join(dir, 'data/archive.json')) || fs.existsSync(path.join(dir, '.next/ready'));
export function findSite(given) {
  const named = given ?? process.env.MSLIDES_SITE;
  if (named) return isSite(named) ? path.resolve(named) : stop('no-site', `${named} is not an archive`, `Make one: mslides site init ${named}`);
  for (let dir = process.cwd(); ; dir = path.dirname(dir)) { if (isSite(dir)) return dir; if (dir === path.dirname(dir)) break; }
  return stop('no-site', 'no archive is given', 'Add --site <folder>, set MSLIDES_SITE, or work inside the folder of the archive. "mslides site init <folder>" makes a new one.');
}
/** An interrupted change is finished (it was complete) or thrown away (it was not). */
export function recover(dir) {
  const next = path.join(dir, '.next'), old = path.join(dir, '.old');
  if (fs.existsSync(path.join(next, 'ready'))) for (const half of ['public', 'data']) {
    if (!fs.existsSync(path.join(next, half))) continue;
    fs.rmSync(path.join(old, half), { recursive: true, force: true }); fs.mkdirSync(old, { recursive: true });
    if (fs.existsSync(path.join(dir, half))) fs.renameSync(path.join(dir, half), path.join(old, half));
    fs.renameSync(path.join(next, half), path.join(dir, half));
  }
  fs.rmSync(next, { recursive: true, force: true }); fs.rmSync(old, { recursive: true, force: true });
}
export function openSite(dir) {
  const free = lock(path.join(dir, 'archive'));
  try { recover(dir); } finally { free(); }
  const site = json(path.join(dir, 'data/archive.json'));
  if (site.format !== 'mslides-site') stop('no-site', `${dir} is not an archive`, 'Make one with "mslides site init".');
  if (site.version !== 1) stop('newer-format', `the archive has format version ${site.version}; this mslides knows version 1`, 'Use a newer mslides.');
  return site;
}

// ---------- making the public half ----------
export function listFiles(dir, at = '') { return fs.readdirSync(path.join(dir, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listFiles(dir, path.posix.join(at, e.name)) : [path.posix.join(at, e.name)])).sort(); }
export const manifestOf = (dir) => Object.fromEntries(listFiles(dir).map((f) => [f, sha(fs.readFileSync(path.join(dir, f)))]));
export const versionOf = (manifest) => sha(JSON.stringify(manifest)).slice(0, 10);

/** `added`: files that are new in this change, by their public path → Buffer. All others come from the archive as it is. */
function buildPublic(out, dir, site, added, recordOf) {
  const old = path.join(dir, 'public'), done = new Set();
  const put = (file) => {
    if (done.has(file)) return;
    done.add(file);
    if (added[file]) write(path.join(out, file), added[file]);
    else if (fs.existsSync(path.join(old, file))) copy(path.join(old, file), path.join(out, file));
    else stop('site-damaged', `the archive has lost ${file}`, 'Publish the deck that uses it again (mslides publish), or restore the folder of the archive from a backup.');
  };
  const ui = sha(UI_FILES.map((f) => fs.readFileSync(path.join(UI, f))).reduce((h, b) => h.update(b), createHash('sha256')).digest()).slice(0, 10);
  for (const f of UI_FILES) copy(path.join(UI, f), path.join(out, `ui/${ui}`, f));
  const search = {};
  for (const deck of site.decks) {
    const record = recordOf(deck.slug);
    put(`r/${record.css}/slide.css`);
    for (const f of record.fonts) put(`fonts/${f}`);
    for (const f of record.assets) put(`assets/${f}`);
    record.slides.forEach((_, i) => put(`${deck.slug}/t/${i + 1}.webp`));
    write(path.join(out, deck.slug, 'index.html'), deckPage({ site, deck, slides: record.slides, css: record.css, ui }));
    search[deck.slug] = record.slides.map((s, i) => ({ n: i + 1, id: s.id, title: s.title, text: s.text }));
  }
  if (site.decks.length && fs.existsSync(path.join(UI, 'FONTS.txt'))) copy(path.join(UI, 'FONTS.txt'), path.join(out, 'fonts/LICENSE.txt'));
  write(path.join(out, 'index.html'), libraryPage({ site, decks: site.decks, ui }));
  write(path.join(out, 'search.json'), JSON.stringify(search));
  write(path.join(out, '404.html'), missingPage({ site }));
  write(path.join(out, 'site.json'), pretty({ madeWith: 'mslides', id: site.id }));
  write(path.join(out, '.nojekyll'), '');
}

/**
 * Makes a change as a whole: both halves are built beside the old ones and take their place at the end.
 * `change(site)` gets a copy of the archive and returns { files, records } to add. `beforeSwap` is for tests.
 */
export function changeSite(dir, change, { beforeSwap } = {}) {
  return withArchive(dir, () => replaceSite(dir, (next) => buildSite(dir, next, change), beforeSwap));
}
/** The archive as it is now, for one program at a time. */
export function withArchive(dir, work) {
  const free = lock(path.join(dir, 'archive'));
  try { recover(dir); return work(); } finally { free(); }
}
/** Both halves of the archive with the change, in the folder `out`. The archive itself is only read. */
export function buildSite(dir, out, change) {
  const site = json(path.join(dir, 'data/archive.json')), { files = {}, records = {}, result } = change(site) ?? {};
  buildPublic(path.join(out, 'public'), dir, site, files, (slug) => records[slug] ?? json(recordFile(dir, slug)));
  site.files = manifestOf(path.join(out, 'public'));
  for (const d of site.decks) if (records[d.slug]) write(recordFile(out, d.slug), JSON.stringify(records[d.slug])); else copy(recordFile(dir, d.slug), recordFile(out, d.slug));
  write(path.join(out, 'data/archive.json'), pretty(site));
  return { site, result };
}
/** `fill(next)` makes both halves beside the old ones. Until the file "ready" is there, nothing has happened; from then on it will be finished. */
export function replaceSite(dir, fill, beforeSwap) {
  const next = path.join(dir, '.next');
  try {
    const made = fill(next), was = fs.existsSync(path.join(dir, 'data/archive.json')) ? json(path.join(dir, 'data/archive.json')) : null;
    if (was) rememberBefore(dir, was, versionOf(was.files));
    write(path.join(next, 'ready'), '');
    beforeSwap?.();
    try { recover(dir); } catch (e) { stop('interrupted', `the change is complete but could not take its place yet (${e.code ?? e.message})`, 'Nothing is lost: the next mslides command for this archive finishes it.'); }
    return made;
  } catch (e) { if (!fs.existsSync(path.join(next, 'ready'))) fs.rmSync(next, { recursive: true, force: true }); throw e; }
}
/** The names a public file can have. Whatever else lies in public/ is never sent, even if it were in the list of the archive. */
const PUBLIC = [/^(?:index|404)\.html$/, /^(?:search|site)\.json$/, /^\.nojekyll$/, /^ui\/\w+\/[a-z]+\.(?:css|js)$/, /^r\/\w+\/slide\.css$/, /^fonts\/[\w.-]+\.(?:woff2?|ttf|otf|txt)$/, /^assets\/\w+\.(?:webp|svg)$/, /^[a-z0-9]+(?:-[a-z0-9]+)*\/(?:index\.html|t\/\d+\.webp)$/];
/** What lies in public/ has to be exactly what was made: nothing dropped in by hand, nothing missing or edited. */
export function checkPublic(dir, site) {
  const now = manifestOf(path.join(dir, 'public')), wrong = [...new Set([...Object.keys(now), ...Object.keys(site.files)])].filter((f) => now[f] !== site.files[f] && path.basename(f) !== '.DS_Store');
  const odd = Object.keys(site.files).filter((f) => !PUBLIC.some((re) => re.test(f)) || !fs.lstatSync(path.join(dir, 'public', f), { throwIfNoEntry: false })?.isFile());
  if (!wrong.length && odd.length) stop('not-public', `public/ has something that is no part of a web page: ${odd.slice(0, 3).join(', ')}`, 'Run "mslides site rebuild": it makes public/ again from the archive.');
  if (wrong.length) stop('site-changed', `files in public/ were changed by hand: ${wrong.slice(0, 3).join(', ')}${wrong.length > 3 ? ` and ${wrong.length - 3} more` : ''}`, 'Run "mslides site rebuild": it makes public/ again from the archive.');
}

// ---------- settings ----------
const webAddress = (v, name) => { let u; try { u = new URL(v); } catch { /* below */ } return u && /^https?:$/.test(u.protocol) && !u.username ? u.href : stop('usage', `--${name} has to be a web address`, 'For example https://example.org/'); };
export function settings(flags) {
  const s = {};
  for (const k of ['title', 'owner', 'intro']) if (flags[k] !== undefined) s[k] = flags[k].trim();
  if (s.title === '') stop('usage', 'the archive needs a title', 'For example --title Slides');
  if (flags.home !== undefined) s.home = flags.home && webAddress(flags.home, 'home');
  if (flags.url !== undefined) s.url = flags.url && webAddress(flags.url, 'url').replace(/([^/])$/, '$1/');
  if (flags.branch !== undefined) s.branch = /^[\w][\w./-]*$/.test(flags.branch) && !flags.branch.includes('..') ? flags.branch : stop('usage', `"${flags.branch}" is not the name of a branch`, 'For example --branch main');
  if (flags.remote !== undefined) s.remote = hasPassword(flags.remote) ? stop('usage', '--remote contains a password or name', 'Give the address without it; git signs in by itself.') : /^-|::/.test(flags.remote) ? stop('usage', '--remote is not a git address', 'For example https://github.com/<organisation>/<name>.git') : flags.remote;
  return s;
}
export function initSite(dir, flags) {
  if (isSite(dir)) stop('file-exists', `${dir} is an archive already`, 'Change it with "mslides site set".');
  if (fs.existsSync(dir) && fs.readdirSync(dir).some((f) => f !== '.DS_Store')) stop('file-exists', `the folder ${dir} is not empty`, 'Choose a new or empty folder.');
  const site = { format: 'mslides-site', version: 1, id: randomBytes(8).toString('hex'), title: 'Slides', owner: '', intro: '', home: '', url: '', remote: '', branch: 'main', categories: CATEGORIES, decks: [], retired: [], ...settings(flags), files: {} };
  write(path.join(dir, 'data/archive.json'), pretty(site));
  return changeSite(dir, () => ({})).site;
}

// ---------- publish, update, unpublish ----------
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** An address from the title; a title with other than Latin letters has none. */
const slugOf = (title) => { const s = title.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f'’]/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, ''); return s.length > 60 ? s.slice(0, 61).replace(/-[^-]*$/, '') : s; };
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Which entry this file belongs to, before anything is drawn. `old` is absent for a new deck. */
export function planPublish(site, deck, flags) {
  const by = deck.id && site.decks.find((d) => d.deckId === deck.id), named = flags.update === undefined ? undefined : site.decks.find((d) => d.slug === flags.update);
  if (flags.update !== undefined && !named) stop('unknown-deck', `there is no published deck "${flags.update}"`, site.decks.length ? `Published are: ${site.decks.map((d) => d.slug).join(', ')}` : 'Nothing is published yet. Leave out --update.');
  if (named && by && by !== named) stop('other-deck', `this file is published as "${by.slug}"`, `Leave out --update, or remove that one first: mslides unpublish ${by.slug}`);
  const old = named ?? by, twin = !old && site.decks.find((d) => same(d.title, flags.title ?? deck.title));
  if (twin && !flags.new) stop('maybe-update', `"${twin.slug}" has the same title but was made from another file`, `A new version of it (mslides gives every copy a new id): --update ${twin.slug}. A different deck: --new.`, { deck: twin.slug });
  if (old && flags.slug && flags.slug !== old.slug) stop('address-is-fixed', `the deck is published as "${old.slug}"; its address does not change`, 'Leave out --slug. For another address, unpublish it and publish it again.');
  const retired = deck.id && site.retired.find((r) => r.deckId === deck.id), guess = slugOf(flags.title ?? deck.title), slug = old?.slug ?? flags.slug ?? retired?.slug ?? (SLUG.test(guess) ? guess : undefined);
  if (!slug) stop('needs-slug', 'the title has no letters for a web address', 'Give the address: --slug short-name (small letters, digits, "-").');
  if (!old) {
    if (!SLUG.test(slug) || slug.length > 60 || RESERVED.has(slug)) stop('bad-slug', `"${slug}" cannot be an address`, 'Use small letters, digits and "-", at most 60; not ui, r, t, fonts, assets, index, search, site or 404.');
    if (site.decks.some((d) => d.slug === slug)) stop('slug-taken', `"${slug}" belongs to another deck`, `A new version of that deck: --update ${slug}. Otherwise choose another --slug.`);
    if (site.retired.some((r) => r.slug === slug && !(deck.id && r.deckId === deck.id))) stop('slug-retired', `"${slug}" was the address of a deck that is no longer published`, 'Choose another --slug, so that old links do not lead to something else.');
  }
  const text = (k) => (flags[k] !== undefined ? flags[k].replace(/\s+/g, ' ').trim() : old?.[k] ?? '');
  const category = flags.category === undefined ? old?.category : site.categories.find((c) => same(c, flags.category));
  if (!category) stop('needs-category', flags.category === undefined ? 'a new deck needs a category' : `there is no category "${flags.category}"`, `${closest(flags.category ?? '', site.categories) ? `Did you mean "${closest(flags.category, site.categories)}"? ` : ''}--category ${site.categories.join(' | ')}`);
  const date = flags.date ?? old?.date;
  const day = /^(\d{4})-(0[1-9]|1[0-2])(?:-(\d\d))?$/.exec(date ?? '');
  if (!day || (day[3] && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) || (day[3] === '00')) stop('needs-date', date ? `"${date}" is not a date` : 'a new deck needs a date', '--date 2026-12 or --date 2026-12-31');
  const tags = flags.tags === undefined ? old?.tags ?? [] : [...new Set(flags.tags.split(',').map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean))];
  const title = (flags.title !== undefined ? text('title') : old?.ownTitle ? old.title : deck.title.replace(/\s+/g, ' ').trim()) || slug;
  const entry = { slug, deckId: deck.id, title, ...(flags.title || old?.ownTitle ? { ownTitle: true } : {}), date, category, tags, event: text('event'), abstract: text('abstract') };
  return { old, entry };
}

export const recordFrom = ({ slides, css, fonts, files }) => ({ css: sha(css).slice(0, 10), fonts, assets: Object.keys(files).sort(), slides: slides.map(({ id, title, text, html, links }) => ({ id, title, text, html, links })) });
/**
 * What differs between two versions of a deck, slide by slide: { kind: added | changed | moved | removed, slide, n, title }, in the order of the
 * new deck; removed slides come last, with their old number. One more slide gives all others after it another number, and "4/16" becomes "4/17":
 * neither the page number nor the number in a link to a slide is a change.
 */
export function compareSlides(old, now) {
  const plain = (slides) => slides.map((s) => s.html.replace(/(class="footer-num"[^>]*>)[^<]*/g, '$1').replace(/(href="#)(\d+)"/g, (_, a, n) => `${a}${slides[n - 1]?.id ?? n}"`));
  const was = new Map(old.map((s, i) => [s.id, i])), a = plain(old), b = plain(now), is = new Set(now.map((s) => s.id));
  // The longest run of slides that kept their order; the others are the ones that moved.
  const both = now.filter((s) => was.has(s.id)).map((s) => s.id), best = [];
  both.forEach((id, i) => { const before = best.slice(0, i).filter((x) => was.get(x.at(-1)) < was.get(id)).reduce((m, x) => (x.length > m.length ? x : m), []); best.push([...before, id]); });
  const kept = new Set(best.reduce((m, x) => (x.length > m.length ? x : m), []));
  return [
    ...now.flatMap((s, i) => { const kind = !was.has(s.id) ? 'added' : a[was.get(s.id)] !== b[i] ? 'changed' : kept.has(s.id) ? null : 'moved'; return kind ? [{ kind, slide: s.id, n: i + 1, title: s.title }] : []; }),
    ...old.flatMap((s, i) => (is.has(s.id) ? [] : [{ kind: 'removed', slide: s.id, n: i + 1, title: s.title }])),
  ];
}
/** What the pages show of an entry, beside the slides. */
const shownOf = ({ title, date, category, tags, event, abstract }) => JSON.stringify([title, date, category, tags, event, abstract]);

/**
 * `save` puts the change into the archive, or into a draft (draft.mjs). `content`: see status.mjs. `source`: the file of the deck, '' if it has none.
 * `blocked`: what must not go out does not stop the work, it is kept in the entry as "stop". Only a draft may be made like that, and nobody can confirm it.
 */
export function publishDeck(dir, { entry, engineResult, thumbs, pageDir, source, allow = [], blocked = false, content, save = changeSite }) {
  const { slides, css, fonts, files, removed } = engineResult, cssName = sha(css).slice(0, 10);
  const drawings = Object.entries(files).filter(([n]) => n.endsWith('.svg')).map(([name, b]) => ({ name, text: Buffer.from(b, 'base64').toString('utf8') }));
  const findings = inspect({ slides, meta: entry, drawings }), stops = findings.filter((f) => f.level === 'stop' && !allow.includes(f.code) && !allow.includes(f.id));
  if (stops.length && !(blocked && save !== changeSite)) return { stops };
  const review = findings.map((f) => (f.level === 'stop' && !stops.includes(f) ? { ...f, level: 'allowed' } : f));
  const added = { [`r/${cssName}/slide.css`]: Buffer.from(css) };
  for (const f of fonts) added[`fonts/${f}`] = fs.readFileSync(path.join(pageDir, 'assets', f));
  for (const [n, b] of Object.entries(files)) added[`assets/${n}`] = plainWebp(n, Buffer.from(b, 'base64'));
  thumbs.forEach((b, i) => { added[`${entry.slug}/t/${i + 1}.webp`] = plainWebp('.webp', b); });
  const record = recordFrom(engineResult);
  const { site, result, draft } = save(dir, (s) => {
    const i = s.decks.findIndex((d) => d.slug === entry.slug), was = s.decks[i], now = new Date().toISOString();
    if (!was && entry.deckId && s.decks.some((d) => d.deckId === entry.deckId)) stop('changed-while-working', 'the archive was changed by someone else meanwhile', 'Run the command again.');
    const before = was && recordOf(dir, entry.slug), deck = { ...entry, slides: slides.length, published: was?.published ?? now, updated: now, source, review, ...(content ? { content } : {}) };
    const changes = before ? compareSlides(before.slides, record.slides) : null, count = (kind) => changes.filter((c) => c.kind === kind).length;
    const changed = changes && { added: count('added'), changed: count('changed'), removed: count('removed') };
    const same = !!before && shownOf(was) === shownOf(deck) && JSON.stringify(before) === JSON.stringify(record); // nothing at all is different
    if (i < 0) s.decks.push(deck); else s.decks[i] = deck;
    s.retired = s.retired.filter((r) => r.slug !== entry.slug);
    return { files: added, records: { [entry.slug]: record }, result: { updated: !!was, changed, changes, same } };
  });
  return { site, review, blocked: stops, removed, draft, ...result, links: [...new Set(slides.flatMap((s) => s.links))] };
}
export const recordOf = (dir, slug) => json(recordFile(dir, slug));

export function unpublishDeck(dir, slug, save = changeSite) {
  return save(dir, (s) => {
    const i = s.decks.findIndex((d) => d.slug === slug);
    if (i < 0) stop('unknown-deck', `there is no published deck "${slug}"`, s.decks.length ? `Published are: ${s.decks.map((d) => d.slug).join(', ')}` : 'Nothing is published.');
    const [gone] = s.decks.splice(i, 1);
    s.retired.push({ slug, deckId: gone.deckId });
    return { result: gone };
  });
}

/** A WebP without color profile, place, camera and other notes. The pixels are sRGB, so nothing changes on the screen. */
function plainWebp(name, b) {
  if (!name.endsWith('.webp')) return b;
  const keep = [];
  for (let p = 12; p + 8 <= b.length;) {
    const type = b.toString('latin1', p, p + 4), size = b.readUInt32LE(p + 4), end = Math.min(b.length, p + 8 + size + (size & 1));
    if (!['ICCP', 'EXIF', 'XMP '].includes(type)) { const chunk = Buffer.from(b.subarray(p, end)); if (type === 'VP8X') chunk[8] &= ~0b00101100; keep.push(chunk); }
    p = end;
  }
  const body = Buffer.concat(keep), head = Buffer.from(b.subarray(0, 12));
  head.writeUInt32LE(body.length + 4, 4);
  return Buffer.concat([head, body]);
}
