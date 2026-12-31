/** The window of tests/cli-site-view.mjs: opens the pages of an archive like a visitor. SITE_JOB = { url, profile, slides: [{ slug, png: [file] }], other } */
const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('node:fs');

const job = JSON.parse(fs.readFileSync(process.env.SITE_JOB, 'utf8'));
app.setPath('userData', job.profile); app.dock?.hide();
app.commandLine.appendSwitch('force-color-profile', 'srgb');
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); }), results = [];
const ok = (name, good, seen) => { results.push({ name, ok: !!good, ...(good ? {} : { seen }) }); };

app.whenReady().then(async () => {
  try { await run(); } catch (e) { ok('the test runs to its end', false, String(e?.stack ?? e)); }
  fs.writeFileSync(`${process.env.SITE_JOB}.answer`, JSON.stringify(results)); app.exit(0);
});

async function run() {
  const win = new BrowserWindow({ show: false, width: 1280, height: 720, useContentSize: true, webPreferences: { offscreen: true } }), page = win.webContents, errors = [];
  page.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message); });
  const js = (code) => page.executeJavaScript(code), go = async (url) => { await win.loadURL(job.url + url); await js('document.fonts.ready.then(() => 1)'); await wait(250); };
  const until = async (code) => { for (let i = 0; i < 60; i++) { if (await js(code)) return true; await wait(50); } return false; };
  const size = async (w, h) => { win.setContentSize(w, h); await wait(200); };
  const key = async (k) => { page.sendInputEvent({ type: 'keyDown', keyCode: k }); if (k.length === 1) page.sendInputEvent({ type: 'char', keyCode: k }); page.sendInputEvent({ type: 'keyUp', keyCode: k }); await wait(120); };
  const pos = () => js("document.querySelector('#pos').textContent");

  await compare();
  if (!job.viewer) return; // only the slides: for decks that do not belong into the repository

  // ---------- the viewer ----------
  await size(1440, 900);
  const { slug, slides: N, word, search } = job.viewer;
  await go(`${slug}/`); win.focus(); page.focus();
  await key('Right'); await key('Right'); ok('arrow keys', await pos() === `3 / ${N}`, await pos()); ok('the address follows', await js('location.hash') === '#3');
  await key('Space'); ok('space', await pos() === `4 / ${N}`, await pos()); await key('End'); ok('End', await pos() === `${N} / ${N}`, await pos()); await key('Home'); await key('PageDown'); ok('Home and PageDown', await pos() === `2 / ${N}`, await pos());
  const seen = () => js("(() => { const m = document.querySelector('#main').getBoundingClientRect(), y = m.top + m.height * .3; return [...document.querySelectorAll('.deck section')].findIndex((s) => { const r = s.getBoundingClientRect(); return r.top <= y && r.bottom > y; }) + 1; })()");
  await js("location.hash = '#5'"); await wait(200); await js("document.querySelector('[data-view=read]').click()"); await wait(300);
  ok('Present to Read keeps the slide', await pos() === `5 / ${N}` && await seen() === 5, [await pos(), await seen()]);
  await js("document.querySelector('#main').scrollBy(0, document.querySelector('#s5').offsetHeight * 2 + 52)"); await wait(600);
  ok('scrolling counts the slides', await pos() === `7 / ${N}` && await js('location.hash') === '#7', [await pos(), await js('location.hash')]);
  await js("document.querySelector('[data-view=present]').click()"); await wait(300); ok('Read to Present keeps the slide', await pos() === `7 / ${N}`, await pos());
  const id = await js("document.querySelector('#s6').dataset.id"); await go(`${slug}/#3~${encodeURIComponent(id)}`); ok('a copied link finds its slide when the number has changed', await pos() === `6 / ${N}`, await pos());
  await js("document.querySelector('#in').click(); document.querySelector('#in').click()"); await wait(100); ok('zoom', await js("(() => { const m = document.querySelector('#main'); return m.scrollWidth > m.clientWidth && document.querySelector('#pct').textContent === '156%'; })()")); await key('0');
  await size(900, 900); ok('the slide fits after resizing', await js("(() => { const m = document.querySelector('#main'), r = document.querySelector('section.on .fr').getBoundingClientRect(); return r.width <= m.clientWidth && m.scrollWidth <= m.clientWidth; })()")); await size(1440, 900);
  ok('text can be selected and copied', await js("(() => { getSelection().selectAllChildren(document.querySelector('section.on .tb-content')); return getSelection().toString().trim().length; })()") > 3);
  ok('the header has no empty places', await js(`document.querySelector('.about').textContent.trim() === [...document.querySelector('.about').children].map((e) => e.textContent).join('').trim() && [...document.querySelectorAll('.about > *')].every((e) => e.textContent.trim())`));
  await key('/'); for (const c of word) await key(c); await wait(200); const left = await js("[...document.querySelectorAll('.side a.t')].filter((a) => !a.hidden).length"); ok('search in a deck', left > 0 && left < N && await js("CSS.highlights.get('found')?.size > 0"), left);

  await go('everything/#6'); await js("document.querySelector('section.on a[href=\"#4\"]').click()"); await wait(300); ok('a link inside a slide', await pos() === '4 / 6', await pos()); await js('history.back()'); await wait(300); ok('Back returns to the slide', await pos() === '6 / 6', await pos());
  ok('links to other pages open beside this one', await js("[...document.querySelectorAll('.sheet a[href^=http]')].every((a) => a.target === '_blank' && a.rel.includes('noopener'))"));
  ok('a link to a slide that is gone is plain text', await js("![...document.querySelectorAll('.sheet a')].some((a) => a.textContent === 'dead')"));

  // ---------- the library ----------
  await go(''); page.focus(); const cards = () => js("document.querySelectorAll('.card').length");
  ok('a card for every deck', await cards() === job.decks, await cards());
  ok('cards without event or tags have no empty rows', await js("[...document.querySelectorAll('.card .txt > *')].every((e) => e.textContent.trim())"));
  ok('pictures of the cards load', await until("[...document.querySelectorAll('.shot img')].every((i) => i.complete && i.naturalWidth === 960)"));
  await key('/'); ok('/ goes to the search', await js('document.activeElement.id') === 'q'); for (const c of search) await key(c);
  ok('search finds slides', await until("document.querySelectorAll('.row').length > 0")); const rows = await js("document.querySelectorAll('.row').length");
  await js("document.querySelector('.row').click()"); await wait(900); ok('a result opens its slide with the words marked', /#\d+/.test(await js('location.href')) && await js("CSS.highlights.get('found')?.size > 0"), await js('location.href'));
  await js('history.back()'); await wait(700); ok('Back returns to the results', await js("document.querySelector('#q').value") === search && await until(`document.querySelectorAll('.row').length === ${rows}`));
  await go('?q=%3Cimg%20src%3Dx%3E'); ok('a search text is never HTML', await js("document.querySelector('.none') && !document.querySelector('main img')"));
  await go(`?category=${job.category.name}`); ok('category', await cards() === job.category.count, await cards());
  await go('?sort=oldest'); const first = await js("document.querySelector('.card .meta').textContent"); await go('?sort=newest'); ok('sorting by date', first !== await js("document.querySelector('.card .meta').textContent") && /2024/.test(first), first);
  await js("document.querySelector('.tags button').click()"); await wait(200); ok('tag', /^\?tag=/.test(await js('location.search')) && await cards() >= 1, await js('location.search'));

  // ---------- sizes: iPhone, iPhone on its side, iPad both ways, a very small phone ----------
  for (const [w, h] of [[390, 844], [844, 390], [820, 1180], [1180, 820], [320, 640]]) {
    await size(w, h);
    for (const url of ['', `?q=${search}`, `${slug}/?view=read`, `${slug}/?view=present#4`]) {
      await go(url);
      const over = await js("document.documentElement.scrollWidth - innerWidth + Math.max(0, (document.querySelector('#main')?.scrollWidth ?? 0) - (document.querySelector('#main')?.clientWidth ?? 0))");
      if (over > 0) ok(`no sideways scrolling at ${w}×${h}: ${url || 'library'}`, false, over);
    }
  }
  ok('no errors from scripts or the policy', !errors.length, errors.slice(0, 3));
}

/** Photographs of the slides, taken like those of `mslides render` (same screen density: a line of text sits on whole device pixels). */
async function compare() {
  const win = new BrowserWindow({ show: false, width: 1280, height: 720, useContentSize: true, webPreferences: { backgroundThrottling: false } }), page = win.webContents, js = (code) => page.executeJavaScript(code);
  const ONLY = '.top,.side,.foot,#say{display:none!important}body.v{display:block!important}#main{height:720px!important;overflow:hidden!important;display:block!important;--a-k:1!important}.deck{margin:0!important}.fr{box-shadow:none!important}';
  page.debugger.attach('1.3');
  const shot = async (n) => {
    const scale = await js(`location.hash = '#${n}'; Promise.all([...document.querySelectorAll('#s${n} img')].map((i) => { i.loading = 'eager'; return i.decode(); })).then(() => new Promise((r) => { requestAnimationFrame(() => setTimeout(r, 30)); })).then(() => document.fonts.ready).then(() => new Promise((r) => { setTimeout(() => r(1 / devicePixelRatio), 60); }))`); // a font is fetched when its slide is first shown
    const { data } = await page.debugger.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: 1280, height: 720, scale } });
    return nativeImage.createFromBuffer(Buffer.from(data, 'base64')).toBitmap();
  };
  const far = (a, b, limit) => { if (a.length !== b.length) return 100; let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > limit) n++; return (n / (a.length / 4)) * 100; };
  let worst = [0], themed = [0];
  for (const { slug, png } of job.slides) {
    await win.loadURL(`${job.url}${slug}/?view=present`); await page.insertCSS(ONLY); await js('document.fonts.ready.then(() => 1)'); await wait(300);
    const plain = [];
    for (let n = 1; n <= png.length; n++) {
      plain[n] = await shot(n);
      const d = far(plain[n], nativeImage.createFromPath(png[n - 1]).toBitmap(), 60);
      if (process.env.SITE_VERBOSE) console.log(slug, n, d.toFixed(4));
      if (d > worst[0]) worst = [d, slug, n];
    }
    // The theme goes on and off on one slide. On a busy computer a few pixels can differ between any two pictures, theme or not; a slide
    // that a theme reached would never be exactly the same again. So: one of four pairs has to be equal to the last pixel.
    const names = await js("[...new Set([...document.styleSheets].flatMap((s) => [...s.cssRules]).filter((r) => r.selectorText === ':root').flatMap((r) => [...r.style]).filter((n) => n.startsWith('--')))]");
    if (slug === job.slides[0].slug) ok('the colors of the pages are variables of their own', names.length > 18 && names.every((n) => n.startsWith('--a-')), names);
    const theme = (on) => js(`for (const n of ${JSON.stringify(names)}) document.documentElement.style.setProperty(n, ${on} ? (/shadow|lift/.test(n) ? '0 0 9px red' : /sans|mono/.test(n) ? 'Courier' : '#7f1d9b') : ''); document.documentElement.style.colorScheme = ${on} ? 'dark' : ''; getComputedStyle(document.body).backgroundColor`);
    for (let n = 1; n <= png.length; n++) {
      const before = await theme(false); await shot(n);
      let d = 100;
      for (let i = 0; i < 4 && d; i++) {
        await theme(false); const own = await shot(n), after = await theme(true); d = Math.min(d, far(await shot(n), own, 0));
        if (before === after) ok('the theme reaches the page', false, after);
      }
      if (d > themed[0]) themed = [d, slug, n];
    }
  }
  ok('every slide looks like the picture of the app', worst[0] < 0.05, worst);
  ok('changing every theme value changes no slide', themed[0] === 0, themed);
  win.destroy();
}
