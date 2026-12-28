/** The editor, thumbnails, the presenter, printed pages (PDF) and the PPTX show every layout the same way: places, sizes, line breaks.
 * Real Electron window on a disposable profile. Run: node tests/layout-export.mjs (needs a graphical session). With MATHSLIDES_TEST_OUTPUT the PDF, PPTX and screenshots are kept.
 */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createServer as netServer } from 'node:net';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import { testElectronEnv } from './electron-env.mjs';
import JSZip from 'jszip';
import { makeTempDir } from './tmp-utils.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const profile = makeTempDir('mathslides-layout-export-');
const probe = netServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const debugPort = probe.address().port;
await new Promise((r) => probe.close(r));
const server = await createServer({ root, configLoader: 'runner', cacheDir: path.join(profile, 'vite'), server: { host: '127.0.0.1', port: 5214, strictPort: true } });
await server.listen();
const wrapper = path.join(profile, 'main.cjs');
await writeFile(wrapper, `const { app, dialog } = require('electron'); app.setPath('userData', ${JSON.stringify(profile)}); dialog.showSaveDialog = async () => ({ canceled: false, filePath: ${JSON.stringify(path.join(profile, 'out.pdf'))} }); require(${JSON.stringify(path.join(root, 'electron/main.cjs'))});\n`);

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
  electron = spawn(require('electron'), [wrapper, `--remote-debugging-port=${debugPort}`], { cwd: root, env: testElectronEnv({ ELECTRON_DEV_URL: 'http://127.0.0.1:5214' }), stdio: ['ignore', 'pipe', 'pipe'] });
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

/** One slide per layout with research content; a long title each, so line breaks matter. Runs in the page. */
const BUILD = `(async () => {
  const st = store.getState(), d = defaults, table = (await import('/src/model/table.ts')).newTable, anchors = await import('/src/model/anchor.ts');
  const presets = (await import('/src/model/layout/presets.ts')).LAYOUT_IDS;
  const P = (t, attrs) => ({ type: 'paragraph', ...(attrs ? { attrs } : {}), content: Array.isArray(t) ? t : [{ type: 'text', text: t }] });
  const M = (latex) => ({ type: 'mathBlock', attrs: { latex } }), UL = (...items) => ({ type: 'bulletList', content: items.map((t) => ({ type: 'listItem', content: [P(t)] })) });
  const T = (area, ...content) => ({ ...d.newText(0, 0, { doc: { type: 'doc', content } }), slot: { area, order: 0 } });
  const chart = (w, h, bars) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.strokeStyle = '#c9d0d8'; g.lineWidth = 3;
    for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(60, 40 + i * (h - 100) / 4); g.lineTo(w - 20, 40 + i * (h - 100) / 4); g.stroke(); }
    [['#1F4E8C', 1], ['#9AA3AF', 0.6]].forEach(([col, k], s) => { g.fillStyle = g.strokeStyle = col; g.lineWidth = 8; if (bars) for (let i = 0; i < 5; i++) { const v = (h - 110) * k * (0.4 + i * 0.12); g.fillRect(90 + i * (w - 130) / 5 + s * 60, h - 60 - v, 54, v); }
      else { g.beginPath(); for (let x = 0; x <= 100; x++) g.lineTo(60 + x * (w - 80) / 100, h - 60 - (h - 120) * k * (1 - Math.exp(-x / 22))); g.stroke(); } }); return c.toDataURL(); };
  st.addAsset({ id: 'line', mime: 'image/png', dataUrl: chart(1200, 700), width: 1200, height: 700 }); st.addAsset({ id: 'bar', mime: 'image/png', dataUrl: chart(1000, 700, true), width: 1000, height: 700 });
  const I = (area, assetId, caption) => ({ id: d.uid(), type: 'image', assetId, x: 0, y: 0, w: 600, h: assetId === 'line' ? 350 : 420, caption, slot: { area, order: 0 } });
  const rows = [['방법', '성공률', '랩 타임'], ['기본 정책', '71%', '9.8초'], ['도메인 랜덤화', '80%', '10.4초'], ['잔차 학습 (제안)', '92%', '9.1초']];
  const G = (area) => { const t = table(640, 360, { rows: 4, cols: 3 }); return { ...t, rows: t.rows.map((r, i) => r.map((c, j) => ({ ...c, doc: d.textDoc(rows[i][j]) }))), caption: '표 1. 세 가지 방법의 비교', slot: { area, order: 0 } }; };
  const code = { type: 'codeBlock', attrs: { language: 'python' }, content: [{ type: 'text', text: 'def step(policy, residual, obs):\\n    # base action from simulation\\n    a = policy(obs)\\n    return a + 0.2 * residual(obs, a)\\n\\nfor epoch in range(20):\\n    train(residual, rollouts=8)' }] };
  const eq = '\\\\mathcal{L}(\\\\phi) = \\\\mathbb{E}\\\\left[\\\\sum_t \\\\gamma^t r_t\\\\right] - \\\\lambda\\\\,\\\\lVert \\\\pi_\\\\phi(s) \\\\rVert^2';
  const content = {
    title: [T('title', P('시뮬레이션에서 실제 트랙으로 옮기는 잔차 정책 학습')), T('eyebrow', P('PAPER REVIEW · 2026')), T('meta', P('적은 실제 주행으로 배우는 보정')), T('details', P('홍길동 · 2026 가을 학회'))], 'title-left': [T('title', P('시뮬레이션에서 실제 트랙으로 옮기는 잔차 정책 학습')), T('details', P('홍길동'))],
    section: [T('title', P('시뮬레이션과 현실의 차이는 어디에서 오는가')), T('meta', P('문제 정의'))],
    content: [T('title', P('시뮬레이션만으로 학습한 주행 정책은 왜 실제 트랙에 올리면 번번이 실패하는가')), T('body', P('세 가지 원인'), UL('타이어 마찰', '조향 지연', '센서 잡음'), P('시뮬레이터는 노면의 온도와 습기, 타이어의 마모, 구동기의 지연을 모두 단순하게 가정하기 때문에 학습된 정책은 실제 트랙의 작은 변화에도 크게 흔들리며 이 차이는 속도가 빨라질수록 더 분명하게 드러난다'), P([{ type: 'text', text: '차이는 ' }, { type: 'mathInline', attrs: { latex: '\\\\Delta = s\\'-\\\\hat{s}' } }, { type: 'text', text: '로 잰다' }]))],
    'two-column': [T('title', P('두 접근의 특징')), T('a-heading', P('랜덤화')), T('a', UL('데이터 불필요')), T('b-heading', P('잔차')), T('b', UL('20회 주행'))],
    'three-column': [T('title', P('세 단계')), T('a-heading', P('수집')), T('a', P('실제 주행')), T('b-heading', P('학습')), T('b', P('잔차만')), T('c-heading', P('검증')), T('c', P('새 트랙'))],
    'two-row': [T('title', P('위아래')), T('a', P('가정')), T('b', P('결론'))], 'image-left': [T('title', P('학습 곡선')), I('media', 'line', '그림 1. 학습 곡선'), T('body', UL('빠른 수렴', '높은 성공률'))],
    'image-right': [T('title', P('막대 비교')), T('body', UL('모든 조건에서 개선')), I('media', 'bar', '그림 2')], figure: [T('title', P('큰 그림')), T('body', P('한 줄 설명')), I('media', 'line', '그림 3. 주행 횟수에 따른 성공률')],
    equation: [T('title', P('목적 함수')), T('lead', P('기본 정책에서 크게 벗어나지 않도록 벌점을 둔다.')), T('equation', M(eq)), T('body', P('여기서 λ가 크면 기본 정책을 따른다.'))],
    code: [T('title', P('구현은 열 줄이면 충분하다')), T('lead', P('기본 정책의 출력에 작은 보정을 더한다.')), T('code', code), T('body', P('보정의 크기를 0.2로 제한한다.'))],
    compare: [T('title', P('도메인 랜덤화와 잔차 학습은 무엇이 다른가')), T('a-heading', P('도메인 랜덤화')), T('a', UL('실제 데이터가 필요 없다', '보수적인 정책이 된다')), T('b-heading', P('잔차 학습')), T('b', UL('주행 20회로 충분하다', '트랙별 특성을 반영한다')), T('body', P('짧은 실제 주행이 가능하면 잔차 학습이 낫다.'))],
    result: [T('title', P('잔차 학습은 모든 트랙에서 완주율과 랩 타임을 함께 개선하고 학습 시간도 줄인다')), G('media'), T('body', P('성공률이 21%p 오르고 랩 타임은 0.7초 줄었다.'))],
    takeaway: [T('title', P('실제 주행 스무 번이면 시뮬레이션과 현실의 차이를 충분히 메울 수 있다')), T('body', P('기본 정책은 그대로 두고 보정만 배운다'))], finish: [T('title', P('감사합니다')), T('meta', P('질문을 환영합니다'))], blank: [],
  };
  const { newLayoutSlide } = await import('/src/model/layout/slides.ts');
  for (const id of presets) { if (id === 'toc') continue; st.addSlide(undefined, newLayoutSlide(id)); st.addElements(content[id]); }
  // Marks: linked, one of them on a part that is cropped away; a shape whose text needs Auto Fit; free elements.
  const fig = store.getState().deck.slides.find((s) => s.layout?.preset === 'figure'); st.goToSlide(fig.id); const pic = fig.elements.find((e) => e.type === 'image');
  const box = (id, x) => ({ ...d.newShape('rect', pic.x + pic.w * x, pic.y + 60, 80, 60), id, stroke: '#D92D20', strokeWidth: 3 });
  st.addElements([box('kept', 0.1), box('cut', 0.8)]); st.link(['kept', 'cut'], pic.id);
  st.updateElements([pic.id], (e) => { e.crop = { x: 0, y: 0, w: 0.6, h: 1 }; });
  const blank = store.getState().deck.slides.find((s) => s.layout?.preset === 'blank'); st.goToSlide(blank.id);
  st.addElements([{ ...d.newShape('ellipse', 80, 140, 320, 190), id: 'fitme', doc: d.textDoc('도형 안에 들어가는 조금 긴 설명 글입니다. 크기가 자동으로 맞습니다') }, d.newLine(420, 230, 700, 230, true), { ...d.newText(720, 210, { doc: d.textDoc('자유 배치') }), id: 'freetext' }, d.newEmoji('🚀', 1000, 180)]);
  st.select([]);
})()`;

/** Where everything of a slide is drawn, in slide pixels, and where its lines break. */
const drawn = (rootSel) => evaluate(`(() => {
  const root = document.querySelector(${JSON.stringify(rootSel)}); if (!root) return null; const o = root.getBoundingClientRect(), k = o.width / 1280, r = (b) => [b.x - o.x, b.y - o.y, b.width, b.height].map((v) => Math.round(v / k));
  return Object.fromEntries([...root.querySelectorAll('[data-el-id]')].map((e) => {
    const lines = [...e.querySelectorAll('.tb-content p')].map((p) => { const g = document.createRange(); g.selectNodeContents(p); return new Set([...g.getClientRects()].filter((b) => b.width).map((b) => Math.round(b.bottom / k / 4))).size; });
    const cap = e.querySelector('.img-caption'), body = e.querySelector('.tb-content, img, table') ?? e, cs = getComputedStyle(e);
    return [e.dataset.elId, { box: r(e.getBoundingClientRect()), body: r(body.getBoundingClientRect()), lines, cap: cap && r(cap.getBoundingClientRect()), font: cs.fontSize + cs.fontWeight + cs.color }];
  }));
})()`);
const near = (a, b, why) => {
  assert.deepEqual(Object.keys(a), Object.keys(b), why);
  for (const id of Object.keys(a)) for (const k of Object.keys(a[id])) {
    if (['box', 'body', 'cap'].includes(k) && a[id][k]) a[id][k].forEach((v, i) => assert.ok(Math.abs(v - b[id][k][i]) <= 2, `${why} ${id} ${k}: ${a[id][k]} / ${b[id][k]}`));
    else assert.deepEqual(a[id][k], b[id][k], `${why} ${id} ${k}`);
  }
};

try {
  await launch();
  await run(BUILD); await pause(600);
  const slides = await evaluate('store.getState().deck.slides'), name = (s) => s.layout?.preset ?? s.id;
  const cut = slides.flatMap((s) => s.elements).find((e) => e.id === 'cut'); assert.equal(cut.cropped, true);
  const fitted = slides.flatMap((s) => s.elements).find((e) => e.id === 'fitme'); assert.ok(fitted.textStyle.fontSize >= 16 && fitted.textStyle.fontSize < 25, 'shape text made smaller to fit: ' + fitted.textStyle.fontSize);

  // --- the editor is the reference; thumbnails and the printed pages show the same ---
  const editor = {};
  for (const s of slides) {
    await evaluate(`store.getState().goToSlide('${s.id}')`); await pause(130);
    editor[s.id] = await drawn('.slide.editable'); near(await drawn(`.thumb-inner [data-slide-id="${s.id}"]`), editor[s.id], `thumbnail ${name(s)}`);
    assert.equal(await evaluate(`document.querySelectorAll('.overlay [data-overflow], .overlay [data-overflow-shape]').length`), 0, `nothing overflows: ${name(s)}`);
    await shot('e-' + String(slides.indexOf(s) + 1).padStart(2, '0'));
  }
  assert.ok(!Object.values(editor).some((e) => 'cut' in e) && Object.values(editor).some((e) => 'kept' in e), 'a mark on a cropped-away part is not drawn');
  // No title ends in a single short word: its lines are about equally long.
  const last = await evaluate(`Promise.all(store.getState().deck.slides.map(async (s) => { const t = s.elements.find((e) => e.slot?.area === 'title'); if (!t) return null; const p = document.querySelector('.thumb-inner [data-el-id="' + t.id + '"] p'), g = document.createRange(); g.selectNodeContents(p);
    const by = {}; for (const b of g.getClientRects()) { const k = Math.round(b.bottom); by[k] = Math.max(by[k] ?? 0, b.right) ; by['l' + k] = Math.min(by['l' + k] ?? 1e9, b.left); } const w = Object.keys(by).filter((k) => k[0] !== 'l').map((k) => by[k] - by['l' + k]); return w.length > 1 ? w.at(-1) / Math.max(...w) : null; })).then((r) => r.filter((x) => x !== null))`);
  assert.ok(last.length >= 4 && last.every((x) => x > 0.5), 'balanced titles: ' + last.map((x) => x.toFixed(2)));

  await run(`store.setState({ exportMode: 'print' })`); await pause(500);
  for (const s of slides) near(await drawn(`#print-root [data-slide-id="${s.id}"]`), editor[s.id], `print ${name(s)}`);
  assert.equal(await evaluate(`document.querySelectorAll('#print-root .area-hint, #print-root .overflow-mark, #print-root .link-badge').length`), 0);
  await run(`store.setState({ exportMode: null })`);
  await evaluate(`import('/src/export/run.ts').then((m) => m.exportPdf())`); // the app's own way, only the save dialog is answered
  const pdf = await readFile(path.join(profile, 'out.pdf'));
  assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length, slides.length, 'one page per slide');
  if (shotDir) await writeFile(path.join(shotDir, 'all.pdf'), pdf);

  // --- presenter ---
  await run(`store.getState().goToSlide(store.getState().deck.slides[0].id); store.setState({ presenting: true })`); await pause(400);
  for (const [i, s] of slides.entries()) { if (i) { await key('ArrowRight'); } near(await drawn(`.presenter [data-slide-id="${s.id}"]`), editor[s.id], `presenter ${name(s)}`); }
  await run(`store.setState({ presenting: false })`);

  // --- PPTX: native objects at the same places, no hints, nothing that is cropped away ---
  await run(`import('/src/export/run.ts').then((m) => m.exportPptx())`); await until(() => evaluate('Object.keys(testFiles).length'), 'pptx', 40000);
  const bytes = Buffer.from(await evaluate('Object.values(testFiles)[0]')); if (shotDir) await writeFile(path.join(shotDir, 'all.pptx'), bytes);
  const zip = await JSZip.loadAsync(bytes), PX = 9525;
  for (const [i, s] of slides.entries()) {
    const xml = await zip.file(`ppt/slides/slide${i + 1}.xml`).async('string');
    const at = [...xml.matchAll(/<a:off x="(-?\d+)" y="(-?\d+)"\/>\s*<a:ext cx="(\d+)" cy="(\d+)"\/>/g)].map((m) => m.slice(1).map((v) => v / PX));
    for (const e of s.elements) {
      if (e.type !== 'image' && e.type !== 'shape' && e.type !== 'table') continue;
      const there = at.some(([x, y, w]) => Math.abs(x - e.x) < 3 && Math.abs(y - e.y) < 3 && Math.abs(w - e.w) < 4);
      assert.equal(there, !e.cropped, `PPTX ${name(s)} ${e.type} ${e.id}: ${JSON.stringify([e.x, e.y, e.w])}`);
    }
    const said = [...xml.matchAll(/<a:t>([^<]*)/g)].map((m) => m[1]).join('');
    for (const e of s.elements) if (e.type === 'text' && e.slot?.area === 'title') {
      assert.ok(said.replace(/ /g, '').includes(e.doc.content[0].content[0].text.replace(/ /g, '')), `PPTX title ${name(s)}`);
      const top = at.find(([, y]) => Math.abs(y - e.y) < 2); assert.ok(top, `PPTX title place ${name(s)}`);
assert.equal((xml.slice(0, xml.indexOf('</p:txBody>')).match(/<a:br>|<a:br\/>/g) ?? []).length, editor[s.id][e.id].lines[0] - 1, `PPTX title ${name(s)} breaks where the slide does`);
    }
    assert.ok(!/내용$|이미지 또는 표|부제 · 발표자/.test(said), 'no hints');
  }
  console.log('layout-export: ok');
} finally { await quit(); await server.close(); }
