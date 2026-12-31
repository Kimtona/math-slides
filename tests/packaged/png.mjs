import fs from 'node:fs';
import { inflateSync } from 'node:zlib';

/** The pixels of a PNG with 8 bits a channel, as Chromium writes them. */
export function pixels(file) {
  const b = fs.readFileSync(file), data = []; let w, h, c;
  for (let i = 8; i < b.length;) { const n = b.readUInt32BE(i), type = b.toString('latin1', i + 4, i + 8), d = b.subarray(i + 8, i + 8 + n); if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); c = { 2: 3, 6: 4 }[d[9]]; if (!c || d[8] !== 8 || d[12]) throw new Error('another kind of PNG'); } if (type === 'IDAT') data.push(d); i += 12 + n; }
  const raw = inflateSync(Buffer.concat(data)), line = w * c, out = Buffer.alloc(line * h);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (line + 1)];
    for (let x = 0; x < line; x++) {
      const o = y * line + x, a = x >= c ? out[o - c] : 0, u = y ? out[o - line] : 0, q = x >= c && y ? out[o - line - c] : 0, p = a + u - q, [pa, pu, pq] = [Math.abs(p - a), Math.abs(p - u), Math.abs(p - q)];
      out[o] = raw[y * (line + 1) + 1 + x] + [0, a, u, (a + u) >> 1, pa <= pu && pa <= pq ? a : pu <= pq ? u : q][filter];
    }
  }
  return { w, h, out };
}
/** How many values differ, and the largest difference. */
export function difference(a, b) {
  const [p, q] = [pixels(a), pixels(b)]; if (p.w !== q.w || p.h !== q.h || p.out.length !== q.out.length) return { values: Infinity, most: 255 };
  let values = 0, most = 0; for (let i = 0; i < p.out.length; i++) { const d = Math.abs(p.out[i] - q.out[i]); if (d) { values++; if (d > most) most = d; } }
  return { values, most, share: values / p.out.length };
}
