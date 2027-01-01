import { createHash } from 'node:crypto';

/**
 * What must not, or may not, go online. `stop`: nothing is published until it is gone or allowed by name (--allow <code>).
 * `review`: published on this computer, but listed again before anything is uploaded.
 */
const STOP = [
  ['local-path', /(?:file:\/\/\/?|\/(?:Users|home|private\/(?:tmp|var))\/|\b[A-Za-z]:\\(?:Users|Documents)\\)[^\s"'<>()]*/g, 'a path of a computer', 'Remove the path from the slide.'],
  ['secret', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[abprs]-[A-Za-z0-9-]{10,}|eyJ[\w-]{15,}\.eyJ[\w-]{15,}\.[\w-]{10,})|-----BEGIN [A-Z ]*PRIVATE KEY-----/g, 'a password or key', 'Remove it, and make a new key: this one may have been seen.'],
  ['id-number', /(?<!\d)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[- ][1-8]\d{6}(?!\d)/g, 'a resident registration number', 'Remove it.'],
];
const REVIEW = [
  ['email', /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}/g, 'an email address'],
  ['phone', /(?<![\d.])(?:\+\d{1,3}[-. ]?\(?\d{1,4}\)?(?:[-. ]?\d{3,4}){2}|01[016789][-. ]?\d{3,4}[-. ]?\d{4}|0\d{1,2}-\d{3,4}-\d{4})(?![\d.])/g, 'a phone number'],
  ['student-id', /(?<![\d.])(?:19|20)\d{8}(?![\d.])/g, 'a number like a student ID'],
];
const KEY = STOP[1][1];
/** An address with a name or password in it. The `git@` of ssh is neither. */
export const hasPassword = (address) => /^https?:\/\/[^/]*@/i.test(address) || /^[a-z+]+:\/\/[^/@]*:[^/@]*@/i.test(address) || /[?&][\w-]*(?:token|secret|password|key)=/i.test(address) || address.search(KEY) >= 0;
/** What other programs say may contain how they signed in. None of that is shown or written down. */
export const redact = (text) => String(text).replace(/([a-z+]+:\/\/)[^/\s'"@]*@/gi, '$1').replace(KEY, '…')
  .replace(/\b((?:bearer|basic) +)[\w.~+/=-]{6,}/gi, '$1…').replace(/((?:authorization|password|passwd|token|secret|api_?key)["']?[:=] *)[^\s'"&]+/gi, '$1…');
const PRIVATE_HOST = /^(?:localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|\[::1\]|.*\.(?:local|internal|lan)$)/i;
const SHARED = /^(?:docs|drive)\.google\.com$|(?:^|\.)(?:notion\.(?:so|site)|dropbox\.com|1drv\.ms|sharepoint\.com|overleaf\.com)$/i;
const cut = (s) => (s.length > 60 ? `${s.slice(0, 60)}…` : s);
/** A secret is not repeated in a message that may end up in a log. */
const shown = (code, s) => (['secret', 'id-number'].includes(code) ? `${s.slice(0, 4)}…` : `“${cut(s)}”`);

/** One finding keeps its id as long as it says the same about the same slide. It is made from the whole text, also where the message is cut. */
const idOf = (code, ...what) => `${code}:${createHash('sha256').update(JSON.stringify(what)).digest('hex').slice(0, 8)}`;

/** `slides` as the engine gives them, `meta` = { title, event, abstract, tags }, `drawings` = [{ name, text }] of the SVG files. */
export function inspect({ slides, meta, drawings = [] }) {
  const found = new Map();
  const add = (level, code, message, fix, slide, n, whole = '', text) => { const id = idOf(code, message, whole, slide ?? ''); if (!found.has(id)) found.set(id, { level, code, id, ...(slide ? { slide, n } : {}), message, ...(text ? { text } : {}), fix }); };
  const scan = (text, where, slide, n) => {
    for (const [code, re, what, fix] of STOP) for (const m of text.matchAll(re)) add('stop', code, `${where} contains ${what}: ${shown(code, m[0])}`, fix, slide, n, m[0], shown(code, m[0]));
    for (const [code, re, what] of REVIEW) for (const m of text.matchAll(re)) add('review', code, `${where} contains ${what}: ${shown(code, m[0])}`, 'Remove it unless everyone may see it.', slide, n, m[0], shown(code, m[0]));
  };
  slides.forEach((s, i) => {
    const n = i + 1, names = [...s.html.matchAll(/ (?:alt|aria-label)="([^"]*)"/g)].map((m) => m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
    scan([s.title, s.text, ...names].join('\n'), 'the slide', s.id, n);
    for (const href of s.links) {
      let url;
      try { url = new URL(href); } catch { add('stop', 'local-link', `a link leads nowhere on the web: “${cut(href)}”`, 'Correct or remove the link.', s.id, n, href, cut(href)); continue; }
      if (url.protocol === 'mailto:') { scan(url.pathname, 'a link', s.id, n); continue; }
      if (!/^https?:$/.test(url.protocol) || PRIVATE_HOST.test(url.hostname)) add('stop', 'local-link', `a link works only on your computer or network: “${cut(href)}”`, 'Correct or remove the link.', s.id, n, href, cut(href));
      else if (url.username || url.password || /[?&#](?:[\w-]*(?:token|secret|password|passwd|signature|api_?key)|sig|key)=/i.test(href)) add('stop', 'secret', `a link contains a password or key (${url.hostname})`, 'Link to the page without it.', s.id, n, href, url.hostname);
      else if (SHARED.test(url.hostname)) add('review', 'shared-link', `a link to a shared document: “${cut(href)}”`, 'Check who can open and edit it.', s.id, n, href, cut(href));
    }
    for (const h of s.hidden ?? []) add('review', h.code, h.message, h.code === 'covered-picture' ? 'To hide a part of a picture, crop it or change the picture itself.' : 'Delete the text if nobody may read it.', s.id, n);
  });
  scan([meta.title, meta.event, meta.abstract, ...(meta.tags ?? [])].filter(Boolean).join('\n'), 'the entry in the library');
  for (const d of drawings) scan(d.text.replace(/ (?:d|points|transform|viewBox|x|y|width|height)="[^"]*"/g, ''), 'a drawing (SVG)');
  return [...found.values()].sort((a, b) => (a.level === b.level ? 0 : a.level === 'stop' ? -1 : 1));
}
