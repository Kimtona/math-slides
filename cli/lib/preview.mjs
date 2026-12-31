import * as fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { MslidesError } from './errors.mjs';

const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', json: 'application/json', txt: 'text/plain; charset=utf-8', webp: 'image/webp', svg: 'image/svg+xml', woff2: 'font/woff2' };

/** Shows public/ to this computer only, the way a static host would. */
export function preview(root, port) {
  const base = fs.realpathSync(root);
  const server = http.createServer((q, r) => {
    const answer = (code, file) => fs.readFile(file, (e, body) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(code, { 'content-type': TYPES[path.extname(file).slice(1)] ?? 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); r.end(q.method === 'HEAD' ? undefined : body); });
    const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(q.headers.host ?? ''); // another web site must not read it through a name of its own
    let name;
    try { name = decodeURIComponent(q.url.split(/[?#]/)[0]); } catch { name = '\0'; }
    if (!local || !['GET', 'HEAD'].includes(q.method) || name.includes('\0')) { r.writeHead(400); r.end(); return; }
    let file = path.join(base, name);
    if (!(file + path.sep).startsWith(base + path.sep)) { r.writeHead(404); r.end(); return; }
    fs.stat(file, (e, s) => {
      if (!e && s.isDirectory()) { if (!name.endsWith('/')) { r.writeHead(301, { location: `${encodeURI(name).replace(/^\/+/, '/')}/` }); r.end(); return; } file = path.join(file, 'index.html'); }
      fs.access(file, (gone) => (e || gone ? answer(404, path.join(base, '404.html')) : answer(200, file)));
    });
  });
  return new Promise((resolve, reject) => {
    server.on('error', (e) => reject(e.code === 'EADDRINUSE' ? new MslidesError('port-taken', `port ${port} is in use`, `Try --port ${port + 1}. The preview may be running already.`) : e));
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
