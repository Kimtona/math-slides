(() => {
  const { decks: D, categories: CATS } = JSON.parse(document.getElementById('decks').textContent), $ = (q) => document.querySelector(q);
  const out = $('#out'), now = $('#now'), input = $('#q'), sort = $('#sort'), tabs = $('#tabs');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const month = (d) => new Date(d.slice(0, 7) + '-15T00:00:00Z').toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  let index = null, state, open = new Set();
  const read = () => { const p = new URLSearchParams(location.search); state = { q: p.get('q') ?? '', cat: p.get('category') ?? '', tag: p.get('tag') ?? '', sort: p.get('sort') ?? 'newest' }; };
  const write = (change, push) => { Object.assign(state, change); const p = new URLSearchParams(); if (state.q) p.set('q', state.q); if (state.cat) p.set('category', state.cat); if (state.tag) p.set('tag', state.tag); if (state.sort !== 'newest') p.set('sort', state.sort); const u = location.pathname + (p.size ? '?' + p : ''); history[push ? 'pushState' : 'replaceState'](null, '', u); draw(); };
  const fold = (s) => s.normalize('NFC').toLowerCase();
  /** Every word has to appear; Korean needs no word forms because parts of words count too. */
  const words = (q) => fold(q).split(/\s+/).filter(Boolean), has = (t, w) => w.every((x) => t.includes(x));
  const mark = (s, w) => { const low = fold(s); if (low.length !== s.length) return esc(s); const at = new Uint8Array(s.length); for (const x of w) for (let i = low.indexOf(x); i >= 0; i = low.indexOf(x, i + 1)) at.fill(1, i, i + x.length); let h = ''; for (let i = 0; i < s.length;) { let j = i; while (j < s.length && at[j] === at[i]) j++; h += at[i] ? `<mark>${esc(s.slice(i, j))}</mark>` : esc(s.slice(i, j)); i = j; } return h; };
  const snippet = (t, w) => { t = t.replace(/\s+/g, ' ').trim(); const i = Math.max(0, Math.min(...w.map((x) => { const k = fold(t).indexOf(x); return k < 0 ? 1e9 : k; }))); const from = i > 1e8 ? 0 : Math.max(0, i - 24); return (from ? '… ' : '') + mark(t.slice(from, from + 130), w); };
  const meta = (d) => `<div class="meta"><span><b>${esc(d.category)}</b> · ${month(d.date)}</span><span>${count(d.slides, 'slide')}</span></div>`;
  const card = (d) => `<article class="card"><div class="shot" data-slug="${d.slug}" data-n="${d.slides}"><img src="${d.slug}/t/1.webp" width="960" height="540" alt="" loading="lazy"><i></i></div><div class="txt">${meta(d)}<h3><a href="${d.slug}/">${esc(d.title)}</a></h3>${d.event ? `<div class="venue">${esc(d.event)}</div>` : ''}${d.tags ? `<div class="tags">${d.tags.map((t) => `<button type="button" data-tag="${esc(t)}">${esc(t)}</button>`).join('')}</div>` : ''}</div></article>`;
  const count = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  function draw() {
    if (input.value !== state.q && document.activeElement !== input) input.value = state.q;
    sort.value = state.sort;
    const w = words(state.q), inTag = D.filter((d) => !state.tag || d.tags?.includes(state.tag));
    tabs.innerHTML = ['', ...CATS].map((c) => `<button type="button" data-cat="${esc(c)}" aria-pressed="${c === state.cat}">${esc(c) || 'All'}<span>${inTag.filter((d) => !c || d.category === c).length}</span></button>`).join('');
    const list = inTag.filter((d) => !state.cat || d.category === state.cat).sort((a, b) => state.sort === 'title' ? a.title.localeCompare(b.title, ['en', 'ko']) : (state.sort === 'oldest' ? 1 : -1) * a.date.localeCompare(b.date));
    const tag = state.tag ? `<button data-tag="">${esc(state.tag)} ✕<span class="sr">remove tag filter</span></button>` : '';
    if (w.length) {
      if (!index) { fetch('search.json').then((r) => (r.ok ? r.json() : Promise.reject())).then((x) => { index = x; draw(); }).catch(() => { now.textContent = ''; out.innerHTML = '<div class="none"><strong>The search could not be loaded</strong>Check the connection and try again.</div>'; }); return; }
      const hits = list.map((d) => ({ d, own: has(fold([d.title, d.event, d.category, ...(d.tags ?? [])].join(' ')), w), s: index[d.slug].filter((s) => has(fold(s.text + ' ' + s.title), w)) })).filter((h) => h.own || h.s.length);
      const n = hits.reduce((a, h) => a + h.s.length, 0);
      now.innerHTML = `<span role="status">${count(n, 'slide')} in ${count(hits.length, 'deck')}</span>${tag}<button data-clear>Clear search</button>`;
      out.innerHTML = hits.map(({ d, s }) => { const all = open.has(d.slug), show = all || s.length <= 6 ? s : s.slice(0, 6), q = '?q=' + encodeURIComponent(state.q);
        return `<section class="hit">${meta(d)}<h3><a href="${d.slug}/">${mark(d.title, w)}</a></h3>${show.length ? `<div class="rows">${show.map((x) => `<a class="row" href="${d.slug}/${q}#${x.n}~${x.id}"><img src="${d.slug}/t/${x.n}.webp" alt="" loading="lazy" width="136" height="77"><span><span class="n">${x.n}</span><strong>${mark(x.title || 'Slide ' + x.n, w)}</strong><p>${snippet(x.text, w)}</p></span></a>`).join('')}</div>` : ''}${s.length > show.length ? `<button class="more" data-open="${d.slug}">Show all ${s.length} slides</button>` : ''}</section>`; }).join('') || `<div class="none"><strong>No slides match “${esc(state.q)}”</strong>Try a shorter word, or search all categories.</div>`;
      return;
    }
    now.innerHTML = tag && `<span role="status">${count(list.length, 'deck')} tagged</span>${tag}`;
    if (state.sort === 'title') { out.innerHTML = `<div class="flat grid">${list.map(card).join('')}</div>`; return; }
    const years = [...new Set(list.map((d) => d.date.slice(0, 4)))];
    out.innerHTML = years.map((y) => { const l = list.filter((d) => d.date.startsWith(y)); return `<section class="year"><h2>${y}<small>${count(l.length, 'deck')}</small></h2><div class="grid">${l.map(card).join('')}</div></section>`; }).join('') || '<div class="none"><strong>Nothing here yet</strong></div>';
  }
  document.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; const s = b.dataset;
    if ('cat' in s) write({ cat: s.cat }, true); else if ('tag' in s) { write({ tag: s.tag, q: '' }, true); input.value = ''; scrollTo(0, 0); } else if ('clear' in s) { input.value = ''; write({ q: '' }); input.focus(); } else if (s.open) { open.add(s.open); draw(); } });
  let t; input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { open.clear(); write({ q: input.value.trim() }); }, 90); });
  sort.addEventListener('change', () => write({ sort: sort.value }, true));
  addEventListener('popstate', () => { read(); input.value = state.q; draw(); });
  addEventListener('keydown', (e) => { if (e.key === '/' && !/INPUT|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); input.focus(); } else if (e.key === 'Escape' && document.activeElement === input) { input.value = ''; write({ q: '' }); input.blur(); } });
  // Moving the pointer over a cover leafs through the deck.
  if (matchMedia('(hover:hover) and (pointer:fine)').matches) {
    let last; const reset = () => { if (last) { last.firstChild.src = last.dataset.slug + '/t/1.webp'; last.lastChild.style.width = 0; last = null; } };
    out.addEventListener('pointermove', (e) => { const c = e.target.closest('.card'), s = c?.querySelector('.shot'); if (!s) return reset(); const r = s.getBoundingClientRect(); if (e.clientY > r.bottom || e.clientY < r.top) return reset(); if (last && last !== s) reset(); last = s; const N = +s.dataset.n, n = Math.min(N, 1 + Math.floor((e.clientX - r.left) / r.width * N)), src = `${s.dataset.slug}/t/${n}.webp`; if (!s.firstChild.src.endsWith('/' + src)) s.firstChild.src = src; s.lastChild.style.width = n / N * 100 + '%'; });
    out.addEventListener('pointerleave', reset);
  }
  read(); draw(); input.value = state.q;
})();
