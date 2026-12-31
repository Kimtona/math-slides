(() => {
  const $ = (q) => document.querySelector(q), body = document.body, main = $('#main'), S = [...document.querySelectorAll('.deck section')], N = S.length, side = $('.side'), links = [...side.querySelectorAll('a.t')];
  const phone = matchMedia('(max-width:640px)'), upright = matchMedia('(max-width:640px) and (orientation:portrait)'), flat = matchMedia('(max-height:480px) and (orientation:landscape)');
  const params = new URLSearchParams(location.search), clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  let i = -1, view = '', zoom = 1, quiet = 0;
  /** "#7", or "#7~id" from "Copy link": the id finds the slide again after others were added before it. */
  const wanted = () => { const [n, id] = decodeURIComponent(location.hash.slice(1)).split('~'), k = id ? S.findIndex((s) => s.dataset.id === id) : -1; return k >= 0 ? k : clamp((parseInt(n) || 1) - 1, 0, N - 1); };
  const base = () => { const all = view === 'present' && zoom === 1, w = all ? main.offsetWidth : main.clientWidth, h = all ? main.offsetHeight : main.clientHeight; if (view === 'read') return Math.min(1040, w - (phone.matches ? 0 : 96)) / 1280; if (body.classList.contains('bare')) return Math.min(w / 1280, h / 720); return upright.matches ? w / 1280 : Math.min((w - 48) / 1280, (h - 36) / 720); };
  const fit = () => { const y = view === 'read' && S[i] ? (main.scrollTop - S[i].offsetTop) / S[i].offsetHeight : 0; main.style.setProperty('--a-k', Math.max(.1, base() * zoom)); if (view === 'read' && S[i] && y > -.5) { quiet = performance.now() + 150; main.scrollTop = S[i].offsetTop + y * S[i].offsetHeight; } body.classList.toggle('zoomed', zoom > 1); $('#pct').textContent = Math.round(zoom * 100) + '%'; $('#out').disabled = zoom <= 1; $('#in').disabled = zoom >= 4; };
  const setZoom = (z) => { const f = { x: (main.scrollLeft + main.clientWidth / 2) / main.scrollWidth, y: (main.scrollTop + main.clientHeight / 2) / main.scrollHeight }; zoom = clamp(Math.round(z * 100) / 100, 1, 4); fit(); main.scrollLeft = f.x * main.scrollWidth - main.clientWidth / 2; if (view === 'present') main.scrollTop = f.y * main.scrollHeight - main.clientHeight / 2; };
  const warm = (s) => s?.querySelectorAll('img[loading=lazy]').forEach((m) => { m.loading = 'eager'; });
  function mark() {
    $('#pos').textContent = `${i + 1} / ${N}`; $('.bar i').style.width = (i + 1) / N * 100 + '%'; $('#prev').disabled = i === 0; $('#next').disabled = i === N - 1;
    links.forEach((a, k) => (k === i ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
    const a = links[i]; if (a && side.offsetHeight) { const t = a.offsetTop - side.offsetTop; if (t < side.scrollTop + 60 || t + a.offsetHeight > side.scrollTop + side.clientHeight) side.scrollTop = t - side.clientHeight / 3; }
  }
  const show = () => S.forEach((s, k) => { s.classList.toggle('on', k === i); if (view === 'present' && k !== i) s.setAttribute('hidden', 'until-found'); else s.removeAttribute('hidden'); });
  function go(n, how = 'replace') {
    n = clamp(n, 0, N - 1); const moved = n !== i; i = n; show(); mark();
    if (view === 'read') { quiet = performance.now() + 250; S[i].scrollIntoView({ block: 'start' }); if (i === 0 && how !== 'link') main.scrollTop = 0; } else if (moved) main.scrollTo(0, 0);
    [0, 1, -1].forEach((d) => warm(S[i + d])); if (how) history.replaceState(null, '', location.pathname + location.search + '#' + (i + 1));
  }
  function setView(v) { view = v; body.classList.toggle('present', v === 'present'); body.classList.toggle('read', v === 'read'); document.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === v)); zoom = 1; bare(); show(); fit(); go(i); }
  const bare = () => { body.classList.toggle('bare', !!document.fullscreenElement || (flat.matches && view === 'present')); };
  const say = (t) => { const e = $('#say'); e.textContent = t; e.classList.add('on'); clearTimeout(say.t); say.t = setTimeout(() => e.classList.remove('on'), 1600); };
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : (view === 'read' && setView('present'), document.documentElement.requestFullscreen?.()));
  const wake = () => { body.classList.add('wake'); clearTimeout(wake.t); wake.t = setTimeout(() => body.classList.remove('wake'), 2200); };
  const contents = (on) => { body.classList.toggle('open', on); $('#toc').setAttribute('aria-expanded', on); fit(); mark(); };
  // controls
  document.querySelectorAll('.seg button').forEach((b) => { b.onclick = () => setView(b.dataset.view); });
  $('#prev').onclick = () => go(i - 1); $('#next').onclick = () => go(i + 1); $('#in').onclick = () => setZoom(zoom * 1.25); $('#out').onclick = () => setZoom(zoom / 1.25); $('#pct').onclick = () => setZoom(1);
  $('#toc').onclick = () => contents(!body.classList.contains('open')); $('#exit').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : setView('read'));
  const fs = $('#full'); if (document.fullscreenEnabled) fs.onclick = full; else fs.hidden = true;
  $('#link').onclick = async () => { const u = `${location.origin}${location.pathname}#${i + 1}~${S[i].dataset.id}`; try { await navigator.clipboard.writeText(u); say(`Link to slide ${i + 1} copied`); } catch { prompt('Link to this slide', u); } };
  side.addEventListener('click', (e) => { const a = e.target.closest('a.t'); if (!a) return; e.preventDefault(); go(links.indexOf(a)); if (matchMedia('(max-width:900px)').matches && body.classList.contains('open')) contents(false); });
  const texts = S.map((s) => (s.getAttribute('aria-label') + ' ' + s.textContent + ' ' + [...s.querySelectorAll('img, [role=math]')].map((m) => m.alt ?? m.getAttribute('aria-label')).join(' ')).normalize('NFC').toLowerCase());
  function find(q) {
    const w = q.normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean); let n = 0;
    links.forEach((a, k) => { const ok = w.every((x) => texts[k].includes(x)); a.hidden = !ok; a.style.display = ok ? '' : 'none'; if (ok) n++; }); $('.no').hidden = n > 0;
    if (!window.CSS?.highlights) return; CSS.highlights.delete('found'); if (!w.length) return; const r = [];
    S.forEach((s) => { const it = document.createTreeWalker(s, NodeFilter.SHOW_TEXT); for (let t; (t = it.nextNode());) { const low = t.data.toLowerCase(); if (low.length === t.data.length) for (const x of w) for (let p = low.indexOf(x); p >= 0; p = low.indexOf(x, p + x.length)) { const g = new Range(); g.setStart(t, p); g.setEnd(t, p + x.length); r.push(g); } } });
    CSS.highlights.set('found', new Highlight(...r));
  }
  const box = side.querySelector('input'); box.addEventListener('input', () => find(box.value)); box.addEventListener('keydown', (e) => { if (e.key === 'Enter') links.find((a) => !a.hidden)?.click(); });
  addEventListener('keydown', (e) => {
    if (e.target === box) { if (e.key === 'Escape') { box.value = ''; find(''); box.blur(); } return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return; const P = view === 'present', step = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1, ...(P ? { ArrowDown: 1, ArrowUp: -1, ' ': e.shiftKey ? -1 : 1 } : {}) }[e.key];
    if (e.key === ' ' && e.target.closest?.('button')) return;
    if (step) go(i + step); else if (e.key === 'Home') go(0); else if (e.key === 'End') go(N - 1); else if (e.key === '+' || e.key === '=') setZoom(zoom * 1.25); else if (e.key === '-') setZoom(zoom / 1.25); else if (e.key === '0') setZoom(1);
    else if (e.key === 'f') document.fullscreenEnabled && full(); else if (e.key === 'v') setView(P ? 'read' : 'present'); else if (e.key === 'c') contents(!body.classList.contains('open')); else if (e.key === '/') { contents(true); box.focus(); } else return; e.preventDefault();
  });
  main.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); setZoom(zoom * Math.exp(-e.deltaY / 120)); } }, { passive: false });
  if (!navigator.maxTouchPoints) { let z0; main.addEventListener('gesturestart', (e) => { e.preventDefault(); z0 = zoom; }); main.addEventListener('gesturechange', (e) => { e.preventDefault(); setZoom(z0 * e.scale); }); } // trackpad in Safari
  let x0, y0; main.addEventListener('touchstart', (e) => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; y0 = e.touches[0].clientY; }, { passive: true });
  main.addEventListener('touchend', (e) => { if (x0 == null || view !== 'present' || zoom > 1 || (window.visualViewport?.scale ?? 1) > 1.05 || !getSelection().isCollapsed) return; const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; if (Math.abs(dx) > 45 && Math.abs(dx) > 2 * Math.abs(dy)) go(i + (dx < 0 ? 1 : -1)); }, { passive: true });
  main.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' && body.classList.contains('bare')) wake(); }); main.addEventListener('click', (e) => { if (body.classList.contains('bare') && !e.target.closest('a')) wake(); });
  main.addEventListener('scroll', () => { if (view !== 'read' || performance.now() < quiet) return; const y = main.scrollTop + main.clientHeight * .4; let k = 0; while (k < N - 1 && S[k + 1].offsetTop <= y) k++; if (main.scrollTop + main.clientHeight >= main.scrollHeight - 4) k = N - 1; if (k !== i) { i = k; mark(); clearTimeout(main.t); main.t = setTimeout(() => history.replaceState(null, '', location.pathname + location.search + '#' + (i + 1)), 200); } }, { passive: true });
  S.forEach((s, k) => s.addEventListener('beforematch', () => { if (view === 'present') setTimeout(() => go(k)); })); // the browser's own search opens the slide
  document.addEventListener('fullscreenchange', () => { bare(); fit(); }); flat.addEventListener('change', () => { bare(); fit(); });
  addEventListener('hashchange', () => go(wanted(), 'link')); new ResizeObserver(() => requestAnimationFrame(fit)).observe(main);
  i = wanted(); setView(params.get('view') ?? (phone.matches && !flat.matches ? 'read' : 'present')); const q = params.get('q'); if (q) { box.value = q; find(q); if (!matchMedia('(max-width:900px)').matches) contents(true); }
  document.fonts.ready.then(() => { fit(); setTimeout(() => document.fonts.forEach((f) => f.load().catch(() => {})), 500); }); // no change of font when a slide is first shown body.classList.add('ready');
})();
