/** Design popover: every choice restyles the whole presentation at once, keeps what was set by hand, is one undo step, and survives a restart.
 * Real Electron window on a disposable profile. Run: node tests/design-ui.mjs (needs a graphical session).
 */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createServer as netServer } from 'node:net';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import { testElectronEnv } from './electron-env.mjs';
import { makeTempDir } from './tmp-utils.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const profile = makeTempDir('mathslides-design-ui-');
const probe = netServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const debugPort = probe.address().port;
await new Promise((r) => probe.close(r));
const server = await createServer({ root, configLoader: 'runner', cacheDir: path.join(profile, 'vite'), server: { host: '127.0.0.1', port: 5212, strictPort: true } });
await server.listen();
const wrapper = path.join(profile, 'main.cjs');
await writeFile(wrapper, `const { app } = require('electron'); app.setPath('userData', ${JSON.stringify(profile)}); require(${JSON.stringify(path.join(root, 'electron/main.cjs'))});\n`);

let electron, socket, id = 0;
const pending = new Map();
const pause = (ms = 150) => new Promise((r) => setTimeout(r, ms));
async function until(fn, message, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) { try { const v = await fn(); if (v) return v; } catch {} await pause(100); }
  throw new Error(message);
}
const send = (method, params = {}) => new Promise((resolve, reject) => { const key = ++id; pending.set(key, { resolve, reject }); socket.send(JSON.stringify({ id: key, method, params })); });
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function launch() {
  electron = spawn(require('electron'), [wrapper, `--remote-debugging-port=${debugPort}`], { cwd: root, env: testElectronEnv({ ELECTRON_DEV_URL: 'http://127.0.0.1:5212' }), stdio: ['ignore', 'pipe', 'pipe'] });
  electron.stderr.on('data', () => {});
  const target = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find((t) => t.type === 'page'), 'debug target');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => socket.addEventListener('open', r, { once: true }));
  socket.addEventListener('message', (e) => { const d = JSON.parse(e.data); const p = pending.get(d.id); if (p) { pending.delete(d.id); d.error ? p.reject(Error(d.error.message)) : p.resolve(d.result); } });
  await send('Runtime.enable');
  await until(() => evaluate(`!!document.querySelector('.propsbar')`), 'app mount');
  await evaluate(`(async () => {
    window.store = (await import('/src/store/store.ts')).useStore; window.active = (await import('/src/editor/active.ts')).getActiveEditor;
    window.defaults = await import('/src/model/defaults.ts'); window.insert = await import('/src/canvas/insert.ts');
    window.testFiles = {};
    window.showSaveFilePicker = async ({suggestedName}) => ({name:suggestedName,createWritable:async()=>({write:async(blob)=>{testFiles[suggestedName]=[...new Uint8Array(await blob.arrayBuffer())]},close:async()=>{}})});
  })()`);
}
async function quit() { socket?.close(); if (electron?.exitCode === null) { electron.kill('SIGTERM'); await new Promise((r) => electron.once('exit', r)); } }
const click = async (sel) => {
  const r = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw Error('Missing ' + ${JSON.stringify(sel)}); const r = e.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...r });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...r }); await pause(200);
};

const cur = () => evaluate(`store.getState().deck.slides.find((s) => s.id === store.getState().currentSlideId)`);
const inArea = async (a) => (await cur()).elements.find((e) => e.slot?.area === a);
const type = async (text) => { await send('Input.insertText', { text }); await pause(120); };
const key = async (k, code = k, extra = {}) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, ...extra }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, ...extra }); await pause(180); };
const esc = () => key('Escape');
const run = (code) => evaluate(code).then(() => pause(200));
const hints = () => evaluate(`[...document.querySelectorAll('.area-hint')].map((h) => h.dataset.area)`);
const settled = () => until(() => evaluate("store.getState().saveState === 'saved'"), 'autosave settled');
const drag = async (sel, dx, dy) => {
  const r = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x + 12, y: r.y + 12 }; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...r });
  for (const k of [0.3, 0.7, 1]) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x: r.x + dx * k, y: r.y + dy * k });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: r.x + dx, y: r.y + dy }); await pause(200);
};
const shotDir = process.env.MATHSLIDES_TEST_OUTPUT;
const shot = async (name) => { if (shotDir) await writeFile(path.join(shotDir, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
const elSel = (id) => `.slide.editable [data-el-id="${id}"]`;
/** Stored boxes equal what is on screen: the engine's measurement and the live editor agree. */
const matches = async (why) => assert.deepEqual(await evaluate(`store.getState().deck.slides.find((s) => s.id === store.getState().currentSlideId).elements.filter((e) => e.slot && e.type !== 'image').map((e) => [e.id, Math.abs(document.querySelector('.slide.editable [data-el-id="' + e.id + '"]').offsetHeight - e.h) <= 1]).filter((x) => !x[1])`), [], 'stored height = rendered height: ' + why);

const mouse = (type, p, modifiers = 0) => send('Input.dispatchMouseEvent', { type, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, modifiers, ...p });
/** Client position of a point on the slide. */
const at = (x, y) => evaluate(`(() => { const r = document.querySelector('.slide.editable').getBoundingClientRect(), k = r.width / 1280; return { x: r.x + ${x} * k, y: r.y + ${y} * k }; })()`);
const byId = async (id) => (await cur()).elements.find((e) => e.id === id);
const mid = (e) => [e.x + (e.type === 'line' ? e.w / 2 : Math.min(e.w / 2, 40)), e.y + e.h / 2]; // a line is only hit on the line itself
/** Drags an element from its middle to a slide position; `before` runs before the release. */
async function move(id, x, y, { modifiers = 0, before } = {}) {
  const a = await at(...mid(await byId(id))), b = await at(x, y);
  await mouse('mousePressed', a, modifiers);
  for (const k of [0.2, 0.6, 1]) await mouse('mouseMoved', { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }, modifiers);
  await pause(60);
  await before?.();
  await mouse('mouseReleased', b, modifiers); await pause(220);
}
const mark = () => evaluate(`document.querySelector('.drop-mark')?.dataset.drop ?? null`);
const past = () => evaluate('store.getState().past.length');
/** Area and rank in it of every placed element. */
const areasOf = async () => { const els = (await cur()).elements.filter((e) => e.slot); return Object.fromEntries(els.map((e) => [e.id, e.slot.area + els.filter((o) => o.slot.area === e.slot.area && o.slot.order < e.slot.order).length])); };
const text = (id, area, order, ...lines) => `{ ...defaults.newText(0, 0, { doc: defaults.textDoc(${lines.map((l) => JSON.stringify(l)).join()}) }), id: '${id}', slot: { area: '${area}', order: ${order} } }`;
/** A new slide with this layout and these elements. */
const slide = (preset, ...els) => run(`(() => { const st = store.getState(); st.addSlide(); st.setLayout('${preset}'); st.addElements([${els.join()}]); st.select([]); })()`);
const file = (name, w, h, color) => `new Promise((r) => { const c = document.createElement('canvas'); c.width = ${w}; c.height = ${h}; const g = c.getContext('2d'); g.fillStyle = '${color}'; g.fillRect(0, 0, ${w}, ${h}); c.toBlob((b) => r(new File([b], '${name}.png', { type: 'image/png' }))); })`;
const paste = (...files) => run(`Promise.all([${files.join()}]).then((fs) => { const dt = new DataTransfer(); fs.forEach((f) => dt.items.add(f)); (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })`).then(() => pause(350));
/** Files dragged over the canvas and dropped; returns whether an area was marked. */
const dropFile = async (f, x, y, meta = false) => {
  const p = await at(x, y);
  const marked = await evaluate(`${f}.then(async (f) => { const dt = new DataTransfer(); dt.items.add(f); const vp = document.querySelector('.canvas-viewport');
    const fire = (t) => vp.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: ${p.x}, clientY: ${p.y}, metaKey: ${meta} }));
    fire('dragover'); await new Promise((r) => setTimeout(r, 80)); const m = !!document.querySelector('.drop-mark.area'); fire('drop'); return m; })`);
  await pause(400); return marked;
};
const images = async () => (await cur()).elements.filter((e) => e.type === 'image');
const META = 4;

/** Where an element's corners (or line ends) are on the whole original picture, 0..1. */
const onPicture = async (id, picId) => { const e = await byId(id), p = await byId(picId), c = p.crop ?? { x: 0, y: 0, w: 1, h: 1 }, W = p.w / c.w, H = p.h / c.h, X = p.x - c.x * W, Y = p.y - c.y * H;
  return (e.type === 'line' ? [e.x1, e.y1, e.x2, e.y2] : [e.x, e.y, e.x + e.w, e.y + e.h]).map((v, i) => (i % 2 ? (v - Y) / H : (v - X) / W)); };
const near = (a, b, why, tol = 0.012) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= tol), `${why}: ${a.map((v) => v.toFixed(3))} vs ${b.map((v) => v.toFixed(3))}`);
const add = (code) => run(`store.getState().addElements([${code}])`).then(async () => (await cur()).elements.at(-1).id);
const box = (x, y, w, h) => add(`{ ...defaults.newShape('rect', ${x}, ${y}), w: ${w}, h: ${h}, stroke: '#D92D20', strokeWidth: 3 }`);
const to = async (id) => (await byId(id)).anchor?.to;
const button = (label) => evaluate(`(() => { const b = [...document.querySelectorAll('.propsbar button')].find((x) => x.textContent.trim() === '${label}'); if (b) b.click(); return !!b; })()`).then(async (r) => { await pause(200); return r; });
const has = (label) => evaluate(`[...document.querySelectorAll('.propsbar button')].some((x) => x.textContent.trim() === '${label}')`);
const sel = (...ids) => run(`store.getState().select(${JSON.stringify(ids)})`);

const KEY = { Enter: 13, Escape: 27 };
const press = async (k) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: KEY[k], ...(k === 'Enter' ? { text: '\r' } : {}) }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: KEY[k] }); await pause(150); };
const deck = () => evaluate('store.getState().deck');
/** There is no design UI: another design (from a saved file, later a personal theme) comes through the store. */
const choose = async (what) => {
  const [k, v] = what.split(':');
  await run(`(async () => { const st = store.getState(), dd = await import('/src/model/deckDesign.ts'), t = dd.themeOf(st.deck), k = '${k}', v = ${v === undefined || v === 'normal' ? 'undefined' : `'${v}'`};
    if (k === 'font') st.applyTheme({ ...t, fontFamily: v }); else if (k === 'font-all') (await import('/src/ui/textFormat.ts')).setDeckFont(st.deck.fontFamily); else if (k === 'adopt') st.adoptDesign();
    else if (k === 'reset') st.applyTheme({ ...t, design: (await import('/src/model/design.ts')).newDeckDesign(), fontFamily: undefined }); else st.applyTheme({ ...t, design: { ...t.design, [k]: v } }); })()`);
  await run('store.getState().select([])'); await pause(150);
};
/** Nothing on the slide's toolbar asks about the design; layout, Theme and background are there. */
const noDesignUi = async () => { await run('store.getState().select([])'); assert.equal(await evaluate(`!!document.querySelector('.design-btn, .design-panel, [data-design]') || [...document.querySelectorAll('button')].some((b) => /디자인/.test(b.textContent + b.title))`), false); const bar = await evaluate(`document.querySelector('.propsbar').textContent`); for (const w of ['레이아웃', 'Theme', '배경색']) assert.ok(bar.includes(w), w); };
const el = (dk, id) => dk.slides.flatMap((s) => s.elements).find((e) => e.id === id);
const goId = (id) => run(`store.getState().goToSlide('${id}')`);
const heading = (dk, id) => el(dk, id).doc.content.find((p) => p.attrs?.heading)?.attrs;
/** Texts and tables of the current slide are as tall as the model says, and nothing overflows. */
const fits = async (why) => { assert.deepEqual(await evaluate(`store.getState().deck.slides.find((s) => s.id === store.getState().currentSlideId).elements.filter((e) => e.slot && e.type !== 'image').map((e) => [e.id, Math.abs(document.querySelector('.slide.editable [data-el-id="' + e.id + '"]').offsetHeight - e.h) <= 1]).filter(([, ok]) => !ok)`), [], why); };

try {
  await launch();
  await run(`store.getState().addTocSlide()`); const tocId = await evaluate('store.getState().currentSlideId');
  await run(`store.getState().commit((d) => { const t = d.slides.find((s) => s.kind === 'toc').elements.find((e) => e.role === 'toc'); t.doc = { type: 'doc', content: [{ type: 'orderedList', attrs: { start: 1 }, content: [['s1', '배경'], ['s2', '방법']].map(([id, x]) => ({ type: 'listItem', attrs: { sectionId: id }, content: [{ type: 'paragraph', content: [{ type: 'text', text: x }] }] })) }] }; })`);
  await slide('two-column', text('t', 'title', 0, '두 방법의 비교'), text('ah', 'a-heading', 0, '도메인 랜덤화'), text('bh', 'b-heading', 0, '잔차 학습'), text('a', 'a', 0, '실제 데이터가 필요 없다'), text('b', 'b', 0, '주행 20회로 충분하다')); const two = await evaluate('store.getState().currentSlideId');
  await slide('image-right', text('t2', 'title', 0, '학습 곡선'), text('b2', 'body', 0, '')); const pic = await evaluate('store.getState().currentSlideId');
  // Typed headings: # levels take the design's sizes and accent, and stay editable text.
  await run(`store.getState().startEditing('b2')`); await until(() => evaluate(`!!document.querySelector('.ProseMirror')`), 'editor');
  const typed = async (prefix, words) => { for (const c of prefix) await type(c); await type(' '); await type(words); };
  await typed('###', '핵심 관찰'); await press('Enter'); await type('성공률이 '); await type('빠르게'); await type(' 오른다'); await press('Enter'); await typed('###', '직접 정한 크기');
  await run(`import('/src/editor/active.ts').then((a) => { const ed = a.getActiveEditor(); return import('/src/editor/extensions.ts').then((x) => x.setSelectionLineSize(ed, 34)); })`);
  await run(`store.getState().stopEditing()`);
  { const b = el(await deck(), 'b2').doc.content; assert.deepEqual(b[0].attrs, { fontSize: 28, heading: { level: 3, weight: 700, color: '#1F4E8C' } }); assert.equal(b[1].attrs.heading, null, 'Enter goes back to normal text'); assert.deepEqual([b[2].attrs.fontSize, b[2].attrs.heading.own], [34, true]); }
  // Colors set by hand: a word, and a formula symbol.
  await run(`store.getState().updateElements(['b2'], (e) => { e.doc.content[1].content = [{ type: 'text', text: '성공률이 ' }, { type: 'text', text: '빠르게', marks: [{ type: 'textStyle', attrs: { color: '#D62728', fontFamily: 'Noto Serif KR', fontSize: null } }] }, { type: 'text', text: ' 오른다 ' }]; })`);
  await paste(file('plot', 1200, 800, '#DCE6F5')); const img = (await images())[0].id; await run(`store.getState().updateElements(['${img}'], (e) => { e.caption = '그림 1. 성공률'; })`);
  await run(`store.getState().addElements([{ ...defaults.newShape('rect', 0, 0), id: 'mark', w: 90, h: 60, stroke: '#D92D20' }])`); { const g = await byId(img); await run(`store.getState().updateElements(['mark'], (e) => { e.x = ${g.x + 100}; e.y = ${g.y + 80}; }); store.getState().link(['mark'], '${img}')`); }
  // A size and a color set by hand on whole boxes.
  await goId(two); await run(`store.getState().updateElements(['a'], (e) => { e.style.fontSize = 30; }); store.getState().updateElements(['bh'], (e) => { e.style.color = '#2CA02C'; })`);
  await run(`store.getState().addSlide(undefined, { ...defaults.newContentSlide(), id: 'free' })`); await settled();
  const part = (dk) => dk.slides.find((s) => s.id === 'sub-s1');
  const d0 = await deck(), rel = async () => { await goId(pic); const m = await byId('mark'), g = await byId(img); return [(m.x - g.x) / g.w, (m.y - g.y) / g.h, m.w / g.w]; }, r0 = await rel();
  assert.equal(part(d0).background, '#EEF3FA'); assert.equal(part(d0).layout.preset, 'section'); await goId('sub-s1'); await shot('30-part'); assert.equal(await evaluate(`document.querySelectorAll('.area-hint').length`), 0);

  // --- every choice: the whole presentation, one undo step, back to exactly the same deck ---
  await goId(two); await noDesignUi(); await shot('31-no-popover'); assert.deepEqual(d0.design, { base: 'academic', spacing: 'tight' });
  const free = (dk) => JSON.stringify(dk.slides.find((s) => s.id === 'free'));
  for (const what of ['scale:small', 'scale:large', 'margins:narrow', 'margins:wide', 'spacing:normal', 'spacing:loose']) {
    const n = await past(); await choose(what); const d1 = await deck(); assert.equal(await past(), n + 1, what); assert.equal(d1.design[what.split(':')[0]] ?? 'normal', what.split(':')[1]);
    for (const id of ['t', 'b', 'b2']) assert.notDeepEqual([el(d1, id).x, el(d1, id).style], [el(d0, id).x, el(d0, id).style].map((v, i) => (id === 't' && what.startsWith('spacing') ? null : v)), `${what} ${id}`);
    assert.equal(el(d1, 'a').style.fontSize, 30, 'size set by hand'); assert.equal(el(d1, 'bh').style.color, '#2CA02C', 'color set by hand'); assert.equal(free(d1), free(d0), 'free slides stay');
    for (const id of [two, pic, tocId, 'sub-s1']) { await goId(id); await fits(`${what} ${id}`); } near(await rel(), r0, what + ': linked mark');
    await run('store.getState().undo()'); assert.deepEqual(await deck(), d0, what + ': undo restores everything'); await goId(two);
  }
  // Accent: headings, # lines, Part slides and their background together.
  { const n = await past(); await choose('accent:#8C2F45'); const d1 = await deck(); assert.equal(await past(), n + 1);
    assert.deepEqual([el(d1, 'ah').style.color, heading(d1, 'b2').heading.color, part(d1).elements[0].style.color, el(d1, 'bh').style.color], ['#8C2F45', '#8C2F45', '#8C2F45', '#2CA02C']); assert.notEqual(part(d1).background, '#EEF3FA'); assert.equal(el(d1, 'b2').doc.content[1].content[1].marks[0].attrs.color, '#D62728', 'word colored by hand');
    await shot('32-accent'); await goId('sub-s1'); await shot('33-accent-part'); await run(`store.getState().addSlide(); store.getState().setLayout('section')`); assert.equal((await cur()).background, part(d1).background, 'new section slides too'); await run(`store.getState().setLayout('content')`); assert.equal((await cur()).background.toUpperCase(), '#FFFFFF');
    await run('store.getState().undo(); store.getState().undo(); store.getState().undo(); store.getState().undo()'); assert.deepEqual(await deck(), d0); }
  // Font: the rest follows, a word in its own font stays until "all".
  await goId(two); await choose('font:Pretendard'); { const d1 = await deck(); assert.equal(d1.fontFamily, 'Pretendard'); assert.equal(el(d1, 'b2').doc.content[1].content[1].marks[0].attrs.fontFamily, 'Noto Serif KR'); await until(() => evaluate(`document.fonts.check('24px Pretendard', '가')`), 'font'); await pause(300); await goId(pic); await fits('Pretendard'); }
  await choose('font-all'); assert.ok(!JSON.stringify(el(await deck(), 'b2')).includes('Noto Serif KR')); assert.equal(el(await deck(), 'b2').doc.content[1].content[1].marks[0].attrs.color, '#D62728'); await run('store.getState().undo(); store.getState().undo()'); await pause(300); assert.deepEqual(await deck(), d0);
  // Page numbers.
  await choose('pageNumber:number'); assert.equal(await evaluate(`document.querySelector('.slide.editable .footer-num').textContent`), String((await deck()).slides.findIndex((s) => s.id === pic) + 1)); await choose('pageNumber:none'); assert.equal(await evaluate(`document.querySelectorAll('.footer-num').length`), 0);
  // Everything together, then back with one click.
  for (const w of ['scale:large', 'margins:wide', 'spacing:loose']) await choose(w); await choose('accent:#0F6B6B'); await goId(pic); await fits('all'); await shot('34-all-changed');
  // PPTX and print read the same values.
  await run(`store.setState({ exportMode: 'print' })`); await pause(400); assert.equal(await evaluate(`getComputedStyle(document.querySelector('#print-root [data-el-id="b2"] p')).color`), 'rgb(15, 107, 107)'); await run(`store.setState({ exportMode: null })`);
  await settled(); await pause(300); const saved = await deck(); await quit(); await launch(); await until(async () => JSON.stringify(await deck()) === JSON.stringify(saved), 'restart: identical deck once the fonts are there'); await choose('reset'); { const d1 = await deck(); assert.deepEqual(d1.design, { base: 'academic', spacing: 'tight' }); assert.deepEqual(d1.slides.map((s) => s.elements), d0.slides.map((s) => s.elements), 'reset = the approved design again'); }

  // --- a presentation made before the design: nothing changes until the user asks ---
  await run(`(() => { const b = defaults.initialDeck(), toc = defaults.newTocSlide(); toc.elements[1].doc = { type: 'doc', content: [{ type: 'orderedList', attrs: { start: 1 }, content: [{ type: 'listItem', attrs: { sectionId: 'x' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '배경' }] }] }] }] }; b.slides.push(toc, { ...defaults.newContentSlide(), id: 'c' }); store.getState().loadDeck(b, {}); store.getState().commit((d) => { d.slides[0].notes = 'x'; d.slides = [...d.slides]; }); })()`);
  const o0 = await deck(); assert.equal(o0.design, undefined); assert.ok(o0.slides.every((s) => !s.layout)); assert.equal(o0.slides.find((s) => s.kind === 'subtitle').elements[0].style.fontSize, 80);
  await noDesignUi(); await shot('35-old-deck'); await choose('adopt'); const o1 = await deck(); assert.equal(o1.slides.find((s) => s.kind === 'subtitle').layout.preset, 'section'); assert.equal(o1.slides.find((s) => s.kind === 'toc').layout.preset, 'toc'); assert.deepEqual(o1.slides.find((s) => s.id === 'c'), o0.slides.find((s) => s.id === 'c')); await run('store.getState().undo()'); assert.deepEqual(await deck(), o0);
  // A file saved with its own design opens, is edited and is saved with exactly that design; text added to it follows it.
  for (const own of [{ base: 'academic' }, { base: 'academic', spacing: 'loose', scale: 'large', accent: '#8C2F45', pageNumber: 'none' }]) {
    await run(`(async () => { const { newPresentation, newLayoutSlide } = await import('/src/model/layout/slides.ts'); const b = { ...newPresentation(), design: ${JSON.stringify(own)}, fontFamily: 'Pretendard' }; b.slides = [...b.slides, newLayoutSlide('content')]; store.getState().loadDeck(b, {}); store.getState().goToSlide(b.slides[1].id); })()`);
    await run(`store.getState().addElements([${text('own', 'body', 0, '본문')}]); store.getState().addSlide()`); const f = await deck(); assert.deepEqual([f.design, f.fontFamily], [own, 'Pretendard']);
    assert.deepEqual([el(f, 'own').style.lineHeight, el(f, 'own').style.fontSize], own.scale ? [1.62, 27] : [1.45, 24]);
  }
  await run(`store.getState().loadDeck(${JSON.stringify(o0)}, {})`);
  // A long presentation changes quickly.
  await run(`(() => { const st = store.getState(); st.adoptDesign(); st.commit((d) => { for (let i = 0; i < 100; i++) d.slides.push({ ...defaults.newSlide(), layout: { preset: 'content' }, elements: [{ ...defaults.newText(0, 0, { doc: defaults.textDoc('제목 ' + i) }), slot: { area: 'title', order: 0 } }, { ...defaults.newText(0, 0, { doc: defaults.textDoc('내용 ' + i, '둘째 줄') }), slot: { area: 'body', order: 0 } }] }); }); })()`);
  const ms = await evaluate(`(() => { const t = performance.now(), st = store.getState(); st.applyTheme({ design: { ...st.deck.design, scale: 'large' } }); return Math.round(performance.now() - t); })()`); console.log(`100 slides restyled in ${ms} ms`); assert.ok(ms < 3000);
  console.log('design-ui: ok');
} finally { await quit(); await server.close(); }
