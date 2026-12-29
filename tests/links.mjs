/** Links to slides and links on pictures: editing, presenting, PDF, PPTX, moved and deleted slides.
 * Real Electron window on a disposable profile. Run: node tests/links.mjs (needs a graphical session). With MATHSLIDES_TEST_OUTPUT the files and screenshots are kept. */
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
const profile = makeTempDir('mathslides-links-');
const probe = netServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const debugPort = probe.address().port;
await new Promise((r) => probe.close(r));
const server = await createServer({ root, configLoader: 'runner', cacheDir: path.join(profile, 'vite'), server: { host: '127.0.0.1', port: 5221, strictPort: true } });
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
  electron = spawn(require('electron'), [wrapper, `--remote-debugging-port=${debugPort}`], { cwd: root, env: testElectronEnv({ ELECTRON_DEV_URL: 'http://127.0.0.1:5221' }), stdio: ['ignore', 'pipe', 'pipe'] });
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


const type = async (text) => { await send('Input.insertText', { text }); await pause(120); };
const key = async (k, code = k, extra = {}) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, ...extra }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, ...extra }); await pause(180); };
const run = (code) => evaluate(code).then(() => pause(200));
const MOD = process.platform === 'darwin' ? 4 : 2;
const cmd = (k) => key(k, 'Key' + k.toUpperCase(), { modifiers: MOD, windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0) });
const cmdClick = async (sel) => { const r = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`); for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, modifiers: MOD, ...r }); await pause(400); };
const text = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? null`);
const shown = (sel) => evaluate(`!!document.querySelector(${JSON.stringify(sel)})`);
const button = async (label) => { await evaluate(`[...document.querySelectorAll('.link-popover button')].find((b) => b.textContent.startsWith(${JSON.stringify(label)})).click()`); await pause(); };
const shot = async (name) => { if (shotDir) await writeFile(path.join(shotDir, name + '.png'), Buffer.from((await send('Page.captureScreenshot')).data, 'base64')); };
const shotDir = process.env.MATHSLIDES_TEST_OUTPUT;
const image = () => evaluate(`store.getState().deck.slides[0].elements.find((e) => e.id === 'pic')`);
const markHref = () => evaluate(`JSON.stringify(store.getState().deck.slides[0].elements.find((e) => e.id === 'txt').doc).match(/"userLink","attrs":\\{"href":"([^"]*)"/)?.[1] ?? null`);

try {
  await launch();
  // Slide 1: a text and a picture, both free. Slides 2 and 3: link targets.
  await run(`(() => {
    const st = store.getState();
    const c = document.createElement('canvas'); c.width = 400; c.height = 200; c.getContext('2d').fillStyle = '#7aa7e8'; c.getContext('2d').fillRect(0, 0, 400, 200);
    st.addAsset({ id: 'asset', dataUrl: c.toDataURL('image/png'), width: 400, height: 200 });
    const slide = (id, title) => ({ id, background: '#FFFFFF', notes: '', elements: [{ ...defaults.newText(0, 0, { doc: defaults.textDoc(title) }), x: 100, y: 60, w: 700 }] });
    st.commit((d) => {
      d.slides = [slide('one', '첫 장'), slide('two', '방법'), slide('three', '결과')];
      const t = d.slides[0].elements[0]; t.id = 'txt';
      d.slides[0].elements.push({ id: 'pic', type: 'image', assetId: 'asset', x: 500, y: 300, w: 400, h: 200, caption: '그림 설명', radius: 20 });
    });
    st.goToSlide('one');
  })()`);

  // ---- text ----
  await run(`store.getState().startEditing('txt', 'end')`); await until(() => evaluate('!!active()'), 'editor');
  await cmd('a'); await evaluate('active().commands.selectAll()'); await cmd('k');
  assert.ok(await shown('.link-popover'), 'Cmd+A, Cmd+K opens the link field');
  await type('example.com/all'); await key('Enter', 'Enter', { windowsVirtualKeyCode: 13, text: '\r' });
  assert.equal(await markHref(), 'https://example.com/all', 'the whole text is linked');
  assert.equal(await evaluate('active().getText()'), '첫 장', 'and unchanged');
  await cmd('k'); await button('슬라이드');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.link-slides button')].map((b) => b.textContent)`), ['1첫 장', '2방법', '3결과'], 'slides are listed by number and title');
  await shot('text-slide'); await button('3');
  assert.equal(await markHref(), '#slide-three', 'text links to a slide');
  assert.ok(!(await shown('.link-popover')), 'a click on the slide applies');
  await evaluate('active().commands.setTextSelection(2)'); await cmd('k');
  assert.equal(await text('.link-slides .current'), '3결과', 'the field opens on the linked slide');
  await key('ArrowUp'); assert.equal(await evaluate('document.activeElement.textContent'), '2방법', 'arrow keys move in the list'); await key('Escape');
  assert.ok(await evaluate('!!active()'), 'Escape closes only the field');
  // Copied inside the app the link stays.
  assert.equal(await evaluate(`(() => { const e = active(); const h = e.getHTML(); e.commands.setContent(h); return JSON.stringify(e.getJSON()).includes('#slide-three'); })()`), true, 'a slide link survives HTML (copy and paste)');
  await run('store.getState().stopEditing(); store.getState().select([])');
  await click('.slide.editable [data-el-id="txt"] a'); await pause(400);
  assert.deepEqual(await evaluate('[store.getState().currentSlideId, store.getState().selection.join()]'), ['one', 'txt'], 'a click on the link selects the text');
  await click('.slide.editable [data-el-id="txt"] a'); assert.equal(await evaluate('store.getState().editingId'), 'txt', 'a second one edits it');
  await cmdClick('.ProseMirror a'); assert.equal(await evaluate('store.getState().currentSlideId'), 'three', 'Cmd+click while editing goes to the slide');
  await run(`store.getState().goToSlide('one')`);
  await cmdClick('.slide.editable [data-el-id="txt"] a'); assert.equal(await evaluate('store.getState().currentSlideId'), 'three', 'and when not editing');
  await run(`store.getState().goToSlide('one')`);
  // The field has the focus at once, not a frame later: on a busy computer the next keys went into the text, and Escape ended the editing.
  await run(`store.getState().startEditing('txt', 'end')`); await until(() => evaluate('!!active()'), 'editor'); const before = await evaluate('active().getText()');
  await evaluate(`window.realRaf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (f) => realRaf((t) => setTimeout(() => f(t), 400))`);
  try {
    const open = async () => { await evaluate('active().commands.selectAll()'); await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'k', code: 'KeyK', modifiers: MOD, windowsVirtualKeyCode: 75 }); };
    await open(); for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'x', code: 'KeyX', windowsVirtualKeyCode: 88, ...(type === 'keyDown' ? { text: 'x' } : {}) }); // a slide link: the list opens (the address field: links-build.mjs)
    assert.deepEqual(await evaluate(`[active()?.getText(), !!document.activeElement.closest('.link-slides')]`), [before, true], 'what is typed right after Cmd+K does not reach the text');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' }); await pause(600);
    assert.deepEqual(await evaluate(`[!!document.querySelector('.link-popover'), !!active(), active()?.getText()]`), [false, true, before], 'Escape right after it closes only the field');
  } finally { await evaluate('window.requestAnimationFrame = realRaf'); }
  await run('store.getState().stopEditing(); store.getState().select([])');
  console.log('PASS text: Cmd+A, slide links');

  // ---- picture ----
  await click('.slide.editable [data-el-id="pic"]'); await pause(400);
  assert.equal(await evaluate('store.getState().selection.join()'), 'pic');
  await cmd('k'); assert.ok(await shown('.link-input'), 'Cmd+K on a picture');
  await shot('image-web'); await type('example.com/pic'); await key('Enter', 'Enter', { windowsVirtualKeyCode: 13, text: '\r' });
  assert.equal((await image()).link, 'https://example.com/pic');
  await evaluate('store.getState().undo()'); assert.equal((await image()).link, undefined, 'one undo step'); await evaluate('store.getState().redo()');
  const at = (({ x, y, w, h }) => ({ x, y, w, h }))(await image());
  await run('store.getState().select([])'); await click('.slide.editable [data-el-id="pic"]'); await pause(400);
  assert.equal(await evaluate('store.getState().selection.join()'), 'pic', 'a linked picture is still selected by a click in the editor');
  await click('.propsbar button[title^="링크"]'); assert.equal(await evaluate(`document.querySelector('.link-input').value`), 'https://example.com/pic', 'the button opens it with the address');
  await button('슬라이드'); await button('2');
  assert.equal((await image()).link, '#slide-two');
  await run('store.getState().select([])'); await cmdClick('.slide.editable [data-el-id="pic"]');
  assert.equal(await evaluate('store.getState().currentSlideId'), 'two', 'Cmd+click on a picture opens its link');
  await run(`store.getState().goToSlide('one'); store.getState().select(['pic'])`);
  await cmd('k'); await button('제거'); assert.equal((await image()).link, undefined, 'removed'); await evaluate('store.getState().undo()');
  assert.deepEqual((({ x, y, w, h }) => ({ x, y, w, h }))(await image()), at, 'a link never moves or resizes the picture');
  console.log('PASS picture: add, edit, remove, undo');

  // ---- generated links: contents, references in the footer ----
  await run(`window.opened = []; window.open = (u) => { opened.push(u); return null; }; store.getState().commit((d) => {
    d.citations = { c: { id: 'c', url: 'https://arxiv.org/abs/1706.03762', status: 'ok', title: 'T', authors: ['A'], shortCitation: 'A 2017' } }; d.slides[0].citations = ['c'];
  })`);
  await click('.slide.editable .cite-link'); assert.deepEqual(await evaluate('opened'), [], 'a click on a footer citation opens nothing');
  await cmdClick('.slide.editable .cite-link'); assert.deepEqual(await evaluate('opened'), ['https://arxiv.org/abs/1706.03762'], 'Cmd+click does');
  await run('store.getState().undo()');
  await run(`store.getState().addTocSlide(); store.getState().startEditing(store.getState().deck.slides.find((s) => s.kind === 'toc').elements.find((e) => e.role === 'toc').id)`);
  await until(() => evaluate('!!active()'), 'contents editor'); await type('Intro');
  const toc = await evaluate('store.getState().currentSlideId'), part = await evaluate('store.getState().deck.sections[0].subtitleSlideId');
  const here = () => evaluate('store.getState().currentSlideId');
  await cmdClick('.ProseMirror li[data-section-id] p'); assert.equal(await here(), part, 'Cmd+click on a contents entry while editing');
  await run(`store.getState().goToSlide('${toc}')`);
  await click('.slide.editable .toc-link'); await pause(400); assert.equal(await here(), toc, 'a click on it selects the text');
  await cmdClick('.slide.editable .toc-link'); assert.equal(await here(), part, 'Cmd+click goes there');
  while (await evaluate('store.getState().deck.slides.length > 3')) await run('store.getState().undo()');
  await run(`store.getState().goToSlide('one')`);
  console.log('PASS footer citations and contents');

  // ---- presenting ----
  await run(`window.opened = []; window.open = (u) => { opened.push(u); return null; }; store.getState().select([]); store.getState().goToSlide('one'); store.setState({ presenting: true })`);
  const count = () => text('.presenter-count');
  await click('.presenter .img-link'); assert.equal(await count(), '2 / 3', 'the picture jumps to its slide');
  await key('Home'); await click('.presenter a.user-link'); assert.equal(await count(), '3 / 3', 'the text jumps to its slide');
  await key('Home');
  const boxes = await evaluate(`(() => { const a = document.querySelector('.presenter .img-link').getBoundingClientRect(), i = document.querySelector('.presenter .el-img').getBoundingClientRect(); return [a, i].map((r) => [r.x, r.y, r.width, r.height].map(Math.round).join()); })()`);
  assert.equal(boxes[0], boxes[1], 'the link covers exactly the picture');
  await run(`store.setState({ presenting: false }); store.getState().goToSlide('one'); store.getState().updateElements(['pic'], (e) => { e.link = 'https://example.com/pic'; }); store.setState({ presenting: true })`);
  await click('.presenter .img-link'); assert.deepEqual(await evaluate('opened'), ['https://example.com/pic'], 'an address opens outside'); assert.equal(await count(), '1 / 3');
  await run(`store.setState({ presenting: false })`);
  console.log('PASS presenting');

  // ---- moved and deleted slides ----
  await run(`store.getState().updateElements(['pic'], (e) => { e.link = '#slide-two'; }); store.getState().moveSlide(2, 1)`);
  assert.deepEqual(await evaluate('store.getState().deck.slides.map((s) => s.id)'), ['one', 'three', 'two']);

  // ---- PPTX and PDF (after moving: slide 'two' is number 3) ----
  await run(`(async () => { const r = await import('/src/export/run.ts'); await r.exportPptx(); })()`);
  const pptx = await until(() => evaluate(`Object.entries(testFiles).find(([k]) => k.endsWith('.pptx'))?.[1]`), 'PPTX', 30000);
  if (shotDir) await writeFile(path.join(shotDir, 'links.pptx'), Buffer.from(pptx));
  const zip = await JSZip.loadAsync(Buffer.from(pptx));
  const xml = await zip.file('ppt/slides/slide1.xml').async('string'), rels = await zip.file('ppt/slides/_rels/slide1.xml.rels').async('string');
  const target = (rid) => rels.match(new RegExp(`<Relationship [^>]*Id="${rid}"[^>]*>`))[0].match(/Target="([^"]*)"/)[1];
  const pic = xml.match(/<p:pic>[\s\S]*?<\/p:pic>/)[0], picLink = pic.match(/<a:hlinkClick r:id="(rId\d+)"[^>]*>/);
  assert.match(picLink[0], /action="ppaction:\/\/hlinksldjump"/); assert.match(target(picLink[1]), /slide3\.xml$/, 'PPTX picture → slide');
  assert.match(pic, /prst="roundRect"/, 'rounded corners kept');
  const runLink = xml.replace(pic, '').match(/<a:hlinkClick r:id="(rId\d+)"/); assert.match(target(runLink[1]), /slide2\.xml$/, 'PPTX text → slide');
  const pdfOf = async () => {
    await run(`(async () => { const r = await import('/src/export/run.ts'); await r.exportPdf(); })()`);
    return (await until(() => readFile(path.join(profile, 'out.pdf')), 'PDF', 30000)).toString('latin1');
  };
  const pdf = await pdfOf(); if (shotDir) await writeFile(path.join(shotDir, 'links.pdf'), Buffer.from(pdf, 'latin1'));
  const linkCount = (p) => (p.match(/\/Subtype\s*\/Link/g) ?? []).length;
  assert.equal(linkCount(pdf), 2, 'PDF: one link area for the text, one for the picture');
  for (const s of ['two', 'three']) assert.ok(pdf.includes('slide-' + s), `PDF destination ${s}`);
  console.log('PASS PPTX and PDF');

  // ---- a deleted target ----
  await run(`store.getState().deleteSlide('two'); store.getState().goToSlide('one')`);
  assert.equal(await evaluate(`document.querySelectorAll('.thumb')[0].querySelectorAll('.img-link').length`), 0, 'a link to a deleted slide is no link');
  await run(`store.getState().select(['pic'])`); await cmd('k');
  assert.match(await text('.link-popover-foot'), /지워졌습니다/, 'the field says so'); await key('Escape');
  await run(`store.setState({ presenting: true })`); await click('.presenter [data-el-id="pic"]'); assert.equal(await count(), '2 / 2', 'a click there goes on as usual'); await run(`store.setState({ presenting: false })`);
  assert.equal(linkCount(await pdfOf()), 1, 'nor in the PDF');
  await evaluate('store.getState().undo()'); await pause();
  assert.equal(await evaluate(`document.querySelectorAll('.thumb')[0].querySelectorAll('.img-link').length`), 1, 'undoing the deletion brings it back');
  console.log('PASS moved and deleted slides');
} finally { await quit(); await server.close(); }
