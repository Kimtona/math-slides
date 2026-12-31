/** The HTML of the archive. Slides come in as they were published and are never changed here. */
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const month = (d) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
export const countOf = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const MADE = '<a class="made" href="https://github.com/Kimtona/math-slides" rel="noopener">Made with MathSlides</a>';
/** Only files of the archive itself may run or load; nothing can be sent anywhere. `style-src` allows the positions written into slides. */
const POLICY = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\';style-src \'self\' \'unsafe-inline\';script-src \'self\';img-src \'self\';font-src \'self\';connect-src \'self\';base-uri \'none\';form-action \'none\'">';
const head = ({ title, description, styles, script, preview, address, up }) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">${POLICY}
<meta name="referrer" content="strict-origin-when-cross-origin"><title>${esc(title)}</title>${description ? `<meta name="description" content="${esc(description)}">` : ''}
<meta property="og:type" content="website"><meta property="og:title" content="${esc(title)}">${description ? `<meta property="og:description" content="${esc(description)}">` : ''}${address ? `<meta property="og:url" content="${esc(address)}"><link rel="canonical" href="${esc(address)}">` : ''}${preview ? `<meta property="og:image" content="${esc(preview)}"><meta name="twitter:card" content="summary_large_image">` : ''}
${styles.map((s) => `<link rel="stylesheet" href="${up}${s}">`).join('')}${script ? `<script defer src="${up}${script}"></script>` : ''}</head>`;

const PATHS = {
  back: '<path d="M15 5l-7 7 7 7"/>', next: '<path d="M9 5l7 7-7 7"/>', minus: '<path d="M6 12h12"/>', plus: '<path d="M6 12h12M12 6v12"/>', exit: '<path d="M6 6l12 12M18 6L6 18"/>',
  list: '<rect x="4" y="5" width="6" height="5" rx="1"/><rect x="4" y="14" width="6" height="5" rx="1"/><path d="M14 7.5h6M14 16.5h6"/>', full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.300l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3A4 4 0 0 0 11 18.700l1-1"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${PATHS[name]}</svg>`;
const button = (id, name, label, more = '') => `<button class="ib" id="${id}" type="button" aria-label="${label}" title="${label}"${more}>${icon(name)}</button>`;

export function deckPage({ site, deck, slides, css, ui }) {
  const title = (s, i) => s.title || `Slide ${i + 1}`, facts = `${deck.category} · ${month(deck.date)} · ${countOf(slides.length, 'slide')}`, address = site.url && `${site.url}${deck.slug}/`;
  return `${head({ title: deck.title, description: deck.abstract || [deck.event, facts].filter(Boolean).join(' · '), styles: [`r/${css}/slide.css`, `ui/${ui}/theme.css`, `ui/${ui}/viewer.css`], script: `ui/${ui}/viewer.js`, up: '../', address, preview: address && `${address}t/1.webp` })}
<body class="v present">
<header class="top ui"><div class="id"><span class="toc">${button('toc', 'list', 'Contents and search', ' aria-expanded="false"')}</span><a href="../" aria-label="All slides">${icon('back')}<span>${esc(site.title)}</span></a><strong>${esc(deck.title)}</strong></div>
<div class="seg" role="group" aria-label="View"><button type="button" data-view="present">Present</button><button type="button" data-view="read">Read</button></div>
<div class="act"><div class="zoom">${button('out', 'minus', 'Zoom out')}<output id="pct" title="Fit">100%</output>${button('in', 'plus', 'Zoom in')}</div>${button('link', 'link', 'Copy link to this slide')}${button('full', 'full', 'Full screen')}</div></header>
<nav class="side ui" aria-label="Slides"><input type="search" placeholder="Find in this deck" aria-label="Find in this deck" autocomplete="off" spellcheck="false"><div class="list">${slides.map((s, i) => `<a class="t" href="#${i + 1}"><span>${i + 1}</span><img src="t/${i + 1}.webp" alt="" loading="lazy" width="480" height="270"><em>${esc(title(s, i))}</em></a>`).join('')}</div><div class="no" hidden>No slide contains this.</div></nav>
<main id="main" tabindex="-1"><div class="deck"><div class="about col"><div class="m">${facts}</div><h1>${esc(deck.title)}</h1>${deck.event ? `<p>${esc(deck.event)}</p>` : ''}${deck.abstract ? `<p class="abs">${esc(deck.abstract)}</p>` : ''}</div>
${slides.map((s, i) => `<section id="s${i + 1}" data-id="${esc(s.id)}" aria-label="Slide ${i + 1}: ${esc(title(s, i))}"><span class="num">${i + 1}</span><div class="fr">${s.html}</div></section>`).join('\n')}
<div class="end col"><a href="../">All slides</a>${MADE}</div></div></main>
<div class="foot ui"><div class="bar"><i></i></div><span></span><div class="nav">${button('prev', 'back', 'Previous slide')}<output id="pos" aria-live="polite"></output>${button('next', 'next', 'Next slide')}${button('exit', 'exit', 'Leave full screen')}</div>${MADE}</div>
<div id="say" class="ui" role="status"></div></body></html>
`;
}

export function libraryPage({ site, decks, ui }) {
  const data = decks.map(({ slug, title, date, category, tags, event, slides }) => ({ slug, title, date, category, slides, ...(tags?.length ? { tags } : {}), ...(event ? { event } : {}) }));
  const name = site.owner ? `${site.title} · ${site.owner}` : site.title;
  return `${head({ title: name, description: site.intro, styles: [`ui/${ui}/theme.css`, `ui/${ui}/library.css`], script: `ui/${ui}/library.js`, up: '', address: site.url })}
<body><header class="wrap">${site.home ? `<a class="home" href="${esc(site.home)}">← ${esc(site.owner || 'Home')}</a>` : ''}<h1>${esc(site.title)}</h1>${site.intro ? `<p class="intro">${esc(site.intro)}</p>` : ''}</header>
<div class="tools"><div class="wrap"><div class="tabs" id="tabs" role="group" aria-label="Category"></div><label class="find"><span class="sr">Search slides</span><input id="q" type="search" placeholder="Search inside all slides" autocomplete="off" spellcheck="false"><kbd>/</kbd></label><select class="sort" id="sort" aria-label="Sort"><option value="newest">Newest</option><option value="oldest">Oldest</option><option value="title">Title</option></select></div></div>
<main class="wrap"><div class="now" id="now"></div><div id="out"></div><noscript><ul>${decks.map((d) => `<li><a href="${d.slug}/">${esc(d.title)}</a></li>`).join('')}</ul></noscript></main><footer class="wrap">${MADE}</footer>
<script type="application/json" id="decks">${JSON.stringify({ categories: site.categories, decks: data }).replace(/</g, '\\u003c')}</script></body></html>
`;
}

export const missingPage = ({ site }) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Not here</title><style>body{font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#ebebeb;color:#1a1a1a;max-width:34em;margin:18vh auto;padding:0 24px}a{color:inherit}</style></head><body><h1>This page is not here</h1><p>The slides may have been removed or never existed. <a href="${esc(site.url || '/')}">All slides</a></p></body></html>
`;
