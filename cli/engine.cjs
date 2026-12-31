// The hidden window behind `mslides`: opens the engine page with a profile of its own, runs one job and writes the answer.
// It never shows a window, never touches the data of the MathSlides app and never goes online.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const { MSLIDES_JOB: jobFile, MSLIDES_PROFILE: profile } = process.env;
const job = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
app.setPath('userData', profile);
app.dock?.hide();
if (job.srgb) app.commandLine.appendSwitch('force-color-profile', 'srgb'); // pictures for others do not depend on this screen
const answer = (a) => { fs.writeFileSync(`${jobFile}.answer`, JSON.stringify(a)); app.exit(0); };

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({ show: false, width: 1280, height: 720, useContentSize: true, webPreferences: { backgroundThrottling: false, contextIsolation: true, sandbox: true } });
    win.webContents.session.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(file|data|blob|devtools):/.test(d.url) }));
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    await win.loadFile(job.page);
    const run = (code) => win.webContents.executeJavaScript(code, true);
    await run('window.engine.ready');
    const text = job.file ? fs.readFileSync(job.file, 'utf8') : 'null';
    await run(`window.engine.load(JSON.parse(${JSON.stringify(text)}))`);
    const result = await run(`window.engine.call(${JSON.stringify(job.call)}, ${JSON.stringify(job.args ?? null)})`);
    if (job.shots && !result.problem) {
      const debug = win.webContents.debugger;
      debug.attach('1.3');
      const density = await run('window.devicePixelRatio'); // the same size of picture on every screen
      for (const { n, out, scale = job.scale, format = 'png' } of job.shots) {
        const clip = { x: 0, y: (n - 1) * 720, width: 1280, height: 720, scale: scale / density };
        const { data } = await debug.sendCommand('Page.captureScreenshot', { format, ...(format === 'webp' ? { quality: 82 } : {}), captureBeyondViewport: true, clip });
        fs.writeFileSync(out, Buffer.from(data, 'base64'));
      }
      if (job.sheet) { // all slides in one picture, three in a row
        const { width, height } = await run(`(() => {
          const wanted = new Set(${JSON.stringify(job.shots.map((s) => `slide-${s.slide}`))}), root = document.getElementById('print-root');
          for (const p of root.children) if (!wanted.has(p.id)) p.style.display = 'none';
          root.style.cssText = 'display:grid!important;grid-template-columns:repeat(3,1280px);gap:32px;padding:32px;width:max-content;background:#8a8f98';
          return { width: root.offsetWidth, height: root.offsetHeight };
        })()`);
        const { data } = await debug.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 0.5 / density } });
        fs.writeFileSync(job.sheet, Buffer.from(data, 'base64'));
      }
    }
    answer(result);
  } catch (e) { answer({ problem: { code: 'engine-failed', message: String(e?.message ?? e), fix: 'Run "mslides validate <file>": the file may be broken.' } }); }
});
