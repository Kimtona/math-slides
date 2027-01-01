/** The smallest window: no name in the toolbar wraps, nothing lies over something else, and the publishing window has its buttons. Run: node tests/window-size.mjs (needs dist-cli/page). */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { deckOf, devServer, launch, place, slide, until } from './publish-app.mjs';

const { windowSize, MIN } = createRequire(import.meta.url)('../electron/windowSize.cjs');
// What is left beside the menu bar and a Dock of usual size, at the resolutions a MacBook Air offers
for (const [name, width, height] of [['13", standard', 1470, 840], ['13", more space', 1710, 995], ['13", larger text', 1280, 715], ['15", standard', 1710, 995], ['older 13", standard', 1440, 785]]) { const s = windowSize({ width, height }); assert.deepEqual([s.minWidth, s.minHeight], [MIN.width, MIN.height], name); assert.ok(s.width <= width && s.height <= height, name); }
assert.deepEqual(windowSize({ width: 1024, height: 560 }), { width: 1024, height: 560, minWidth: 1024, minHeight: 560 }, 'never larger than the screen');

const here = await place('window-size'), dev = await devServer(here), LONG = '정답이 없는 자료에서 비슷한 것끼리 묶기: k-평균 군집화의 배정과 갱신, 그리고 시작점과 k를 고르는 방법 (Lloyd’s algorithm and k-means++)';
const wrong = `(() => { const T = document.querySelector('.toolbar'), bad = [], k = [...T.querySelectorAll('.title-input,.save-state,.tbtn')].map((e) => [e, e.getBoundingClientRect()]).filter(([, r]) => r.width);
  for (const s of T.querySelectorAll('.tbtn span')) if (!s.children.length) { const r = document.createRange(); r.selectNodeContents(s); if (new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size > 1) bad.push('wraps: ' + s.textContent); }
  k.forEach(([a, x], i) => k.slice(i + 1).forEach(([b, y]) => { if (x.left < y.right - .5 && y.left < x.right - .5) bad.push('over each other: ' + (a.title || a.className) + ' and ' + (b.title || b.className)); }));
  if (T.scrollWidth > T.clientWidth) bad.push('too wide'); return bad; })()`;
const clean = async (app, what) => assert.deepEqual(await app.js(wrong), [], what);
/** Done when the page has heard of it: an open menu closes then. */
const size = async (app, width, height) => { await app.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await app.js('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))'); };
for (const [n, title, name] of [[1, '강의', 'a.mslides'], [2, LONG, `${LONG.slice(0, 60)}.mslides`]]) {
  const file = here.at(name); fs.writeFileSync(file, JSON.stringify(deckOf(`deck-${n}`, title, [slide('a', title), slide('b', 'x')])));
  const app = await launch(here, { file, url: dev.url });
  try {
    await size(app, MIN.width, MIN.height); await clean(app, `${n} at the smallest size`); await app.picture(`smallest-${n}`);
    let edge = MIN.width; while (edge > 900) { await size(app, edge - 4, MIN.height); if ((await app.js(wrong)).length) break; edge -= 4; }
    console.log(`title ${n}: the toolbar is whole from ${edge} px`); assert.ok(edge <= MIN.width - 12, 'no room left for other fonts: measure again');
    await size(app, MIN.width, MIN.height);
    await app.menu('웹에 게시…'); await app.ready(); await app.picture(`smallest-publish-${n}`);
    const inside = (s) => app.js(`(() => { const e = document.querySelector(${JSON.stringify(s)}), r = e.getBoundingClientRect(), b = document.querySelector('.pub').getBoundingClientRect(); return r.width > 0 && r.top >= b.top && r.bottom <= b.bottom && r.left >= b.left && r.right <= b.right; })()`);
    for (const s of ['[data-act=publish]', '[data-act=close]', '.pub .mid', '.foot details', '.wide-view', '[data-cat=Talk]']) assert.ok(await inside(s), `${s} is not to be seen`);
    await app.click('.foot summary'); assert.ok(await inside('[data-act=only]') && await inside('[data-act=publish]')); assert.ok(await app.js(`document.querySelector('.pub .see').getBoundingClientRect().width`) > 700, 'the preview is small');
    await app.click('[data-cat=Talk]'); await app.ready(); await app.click('[data-act=publish]'); await app.see('#pub-repo'); const card = await app.js(`(() => { const r = document.querySelector('.pub.card').getBoundingClientRect(); return [r.top, innerHeight - r.bottom]; })()`); assert.ok(Math.min(...card) >= 12); await until(() => inside('[data-act=connect]'), 'the button is not to be seen');
    await app.quit();
  } finally { app.child.kill('SIGKILL'); }
}
await dev.close(); here.close();
console.log('PASS the smallest window');
