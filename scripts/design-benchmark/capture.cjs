// Electron main process of the benchmark: an off-screen window on a disposable profile; never opens the app itself.
const { app, BrowserWindow } = require('electron');
const { writeFileSync } = require('node:fs');
const path = require('node:path');
const { url, out, profile } = JSON.parse(process.env.BENCHMARK);
app.setPath('userData', profile);
app.dock?.hide();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1280, height: 720, useContentSize: true, webPreferences: { offscreen: true } });
  win.webContents.on('console-message', (e) => { if (e.level === 'error') console.error('[page]', e.message); });
  try {
    await win.loadURL(url);
    const js = (s) => win.webContents.executeJavaScript(s);
    for (let i = 0; !(await js('!!window.benchmark')); i++) { if (i > 150) throw new Error('page did not finish'); await new Promise((r) => setTimeout(r, 100)); }
    const report = await js('window.benchmark');
    writeFileSync(path.join(out, 'auto-layout.pptx'), Buffer.from(await js('window.pptx')));
    win.webContents.debugger.attach();
    for (const [prefix, dir] of [['', 'auto'], ['legacy-', 'v1.3.1']]) for (const s of report.samples) {
      const y = await js(`document.querySelector('[data-slide-id="${prefix}${s.id}"]').getBoundingClientRect().y + scrollY`);
      const shot = await win.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y, width: 1280, height: 720, scale: 1 } });
      writeFileSync(path.join(out, dir, `${s.id}.png`), Buffer.from(shot.data, 'base64'));
    }
    // Contact sheets
    const sheet = async (file, html, width) => {
      writeFileSync(path.join(out, 'sheet.html'), html);
      await win.loadFile(path.join(out, 'sheet.html'));
      const height = await js('document.documentElement.scrollHeight');
      const shot = await win.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } });
      writeFileSync(path.join(out, file), Buffer.from(shot.data, 'base64'));
    };
    const css = 'body{margin:0;padding:24px;background:#dfe3e8;font:600 17px -apple-system;color:#24292f;box-sizing:border-box}img{width:100%;display:block;box-shadow:0 1px 6px #0003}.g{display:grid;gap:24px}p{margin:0 0 8px}';
    await sheet('overview.png', `<meta charset=utf-8><style>${css}body{width:1280px}.g{grid-template-columns:1fr 1fr 1fr}</style><div class=g>${report.samples.map((s) => `<div><p>${s.name}</p><img src="auto/${s.id}.png"></div>`).join('')}</div>`, 1280);
    await sheet('comparison.png', `<meta charset=utf-8><style>${css}body{width:1280px}.g{grid-template-columns:1fr 1fr}</style><div class=g><p>현재 v1.3.1 기본값 (조정 없음)</p><p>Auto Layout (조정 없음)</p>${report.samples.map((s) => `<div><p>${s.name}</p><img src="v1.3.1/${s.id}.png"></div><div><p>&nbsp;</p><img src="auto/${s.id}.png"></div>`).join('')}</div>`, 1280);
    writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1));
    app.exit(0);
  } catch (e) { console.error(e); app.exit(1); }
});
