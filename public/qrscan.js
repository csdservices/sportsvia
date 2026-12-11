// QR code reader for the passport's in-app scanner. No dependencies.
// It reads the codes SportsVIA prints (byte mode, error correction M, versions 1–10) from a camera frame:
// find the three corner squares → work out the grid (using the small alignment square when there is one)
// → read the format → unmask → fix damaged bits with Reed–Solomon → text.
// Usage: decodeQR({ data, width, height }) → string or null.

const ECC_PER_BLOCK = [null, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const NUM_BLOCKS = [null, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];

// ---------- Galois field GF(256), polynomial 0x11d
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
{ let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; }
const gmul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);
const gdiv = (a, b) => (a === 0 ? 0 : EXP[(LOG[a] + 255 - LOG[b]) % 255]);
const gpow = (x, p) => EXP[(((LOG[x] * p) % 255) + 255) % 255];
const ginv = (x) => EXP[255 - LOG[x]];
const pscale = (p, x) => p.map((c) => gmul(c, x));
const padd = (p, q) => { const r = new Array(Math.max(p.length, q.length)).fill(0);
  for (let i = 0; i < p.length; i++) r[i + r.length - p.length] = p[i];
  for (let i = 0; i < q.length; i++) r[i + r.length - q.length] ^= q[i]; return r; };
const pmul = (p, q) => { const r = new Array(p.length + q.length - 1).fill(0);
  for (let j = 0; j < q.length; j++) for (let i = 0; i < p.length; i++) r[i + j] ^= gmul(p[i], q[j]); return r; };
const peval = (p, x) => { let y = p[0]; for (let i = 1; i < p.length; i++) y = gmul(y, x) ^ p[i]; return y; };
function pdivRem(dividend, divisor) {
  const out = dividend.slice();
  for (let i = 0; i < dividend.length - (divisor.length - 1); i++) {
    const c = out[i];
    if (c) for (let j = 1; j < divisor.length; j++) if (divisor[j]) out[i + j] ^= gmul(divisor[j], c);
  }
  return out.slice(out.length - (divisor.length - 1));
}

// Reed–Solomon: corrects a block in place (generator roots α^0 … α^(n-1), as the encoder uses). Returns false if it can't.
function rsCorrect(msg, nsym) {
  const synd = [0]; let bad = false;
  for (let i = 0; i < nsym; i++) { const s = peval(msg, gpow(2, i)); synd.push(s); if (s) bad = true; }
  if (!bad) return true;
  // Berlekamp–Massey: error locator
  let loc = [1], old = [1];
  for (let i = 0; i < nsym; i++) {
    const k = i + 1; let delta = synd[k];
    for (let j = 1; j < loc.length; j++) delta ^= gmul(loc[loc.length - 1 - j], synd[k - j]);
    old = old.concat([0]);
    if (delta) {
      if (old.length > loc.length) { const nl = pscale(old, delta); old = pscale(loc, ginv(delta)); loc = nl; }
      loc = padd(loc, pscale(old, delta));
    }
  }
  while (loc.length && loc[0] === 0) loc.shift();
  const errs = loc.length - 1;
  if (errs * 2 > nsym) return false;
  // Chien search: where the errors are
  const rev = loc.slice().reverse(), pos = [];
  for (let i = 0; i < msg.length; i++) if (peval(rev, gpow(2, i)) === 0) pos.push(msg.length - 1 - i);
  if (pos.length !== errs) return false;
  // Forney: how big each error is
  const coefPos = pos.map((p) => msg.length - 1 - p);
  let eloc = [1];
  for (const c of coefPos) eloc = pmul(eloc, padd([1], [gpow(2, c), 0]));
  const sr = synd.slice().reverse();
  const evalr = pdivRem(pmul(sr, eloc), [1].concat(new Array(eloc.length).fill(0))).reverse();
  const X = coefPos.map((c) => gpow(2, c));
  for (let i = 0; i < X.length; i++) {
    const xi = ginv(X[i]);
    let prime = 1;
    for (let j = 0; j < X.length; j++) if (j !== i) prime = gmul(prime, 1 ^ gmul(xi, X[j]));
    if (!prime) return false;
    const y = gmul(X[i], peval(evalr.slice().reverse(), xi));
    msg[pos[i]] ^= gdiv(y, prime);
  }
  for (let i = 0; i < nsym; i++) if (peval(msg, gpow(2, i))) return false;
  return true;
}

// ---------- the QR grid
function rawModules(ver) {
  let r = (16 * ver + 128) * ver + 64;
  if (ver >= 2) { const na = Math.floor(ver / 7) + 2; r -= (25 * na - 10) * na - 55; if (ver >= 7) r -= 36; }
  return r;
}
function alignPositions(ver) {
  if (ver === 1) return [];
  const size = ver * 4 + 17, na = Math.floor(ver / 7) + 2, step = Math.ceil((ver * 4 + 4) / (na * 2 - 2)) * 2, pos = [6];
  for (let p = size - 7; pos.length < na; p -= step) pos.splice(1, 0, p);
  return pos;
}
// Which modules are fixed patterns (not data), exactly as the encoder marks them
function functionMask(ver) {
  const size = ver * 4 + 17, fn = Array.from({ length: size }, () => new Uint8Array(size));
  const mark = (x, y) => { if (x >= 0 && x < size && y >= 0 && y < size) fn[y][x] = 1; };
  for (let i = 0; i < size; i++) { mark(6, i); mark(i, 6); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) mark(cx + dx, cy + dy);
  const pos = alignPositions(ver), last = pos.length - 1;
  pos.forEach((px, i) => pos.forEach((py, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(px + dx, py + dy);
  }));
  for (let i = 0; i <= 8; i++) { mark(8, i); mark(i, 8); }
  for (let i = 0; i < 8; i++) mark(size - 1 - i, 8);
  for (let i = 0; i < 8; i++) mark(8, size - 1 - i);
  if (ver >= 7) for (let i = 0; i < 18; i++) { const a = size - 11 + (i % 3), c = Math.floor(i / 3); mark(a, c); mark(c, a); }
  return fn;
}
const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];
const FORMATS = [];
for (let ec = 0; ec < 4; ec++) for (let mask = 0; mask < 8; mask++) {
  const d = (ec << 3) | mask; let rem = d;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  FORMATS.push({ bits: ((d << 10) | rem) ^ 0x5412, ec, mask });
}
const popcount = (x) => { let n = 0; while (x) { n += x & 1; x >>>= 1; } return n; };

// A sampled grid (get(x, y) → 1 dark) → text, or null
function readGrid(get, size) {
  const ver = (size - 17) / 4;
  if (!Number.isInteger(ver) || ver < 1 || ver > 10) return null;
  let f1 = 0, f2 = 0;
  const b1 = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  b1.forEach(([x, y], i) => { if (get(x, y)) f1 |= 1 << i; });
  for (let i = 0; i < 8; i++) if (get(size - 1 - i, 8)) f2 |= 1 << i;
  for (let i = 8; i < 15; i++) if (get(8, size - 15 + i)) f2 |= 1 << i;
  let best = null, bestD = 99;
  for (const f of FORMATS) { const d = Math.min(popcount(f.bits ^ f1), popcount(f.bits ^ f2)); if (d < bestD) { bestD = d; best = f; } }
  if (!best || bestD > 3 || best.ec !== 0) return null; // SportsVIA codes use level M
  const fn = functionMask(ver), m = MASKS[best.mask], bits = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - vert : vert;
      if (!fn[y][x]) bits.push((get(x, y) ? 1 : 0) ^ (m(x, y) ? 1 : 0));
    }
  }
  const raw = Math.floor(rawModules(ver) / 8), nb = NUM_BLOCKS[ver], ecc = ECC_PER_BLOCK[ver];
  const cw = []; for (let i = 0; i < raw; i++) { let b = 0; for (let k = 0; k < 8; k++) b = (b << 1) | bits[i * 8 + k]; cw.push(b); }
  const numShort = nb - (raw % nb), shortLen = Math.floor(raw / nb), dataShort = shortLen - ecc;
  const blocks = Array.from({ length: nb }, (_, j) => new Array(j < numShort ? shortLen : shortLen + 1));
  let k = 0;
  for (let i = 0; i <= shortLen; i++) for (let j = 0; j < nb; j++) {
    if (j < numShort) { if (i === dataShort) continue; if (i > shortLen) continue; blocks[j][i < dataShort ? i : i - 1] = cw[k++]; }
    else blocks[j][i] = cw[k++];
  }
  const data = [];
  for (let j = 0; j < nb; j++) {
    if (!rsCorrect(blocks[j], ecc)) return null;
    data.push(...blocks[j].slice(0, blocks[j].length - ecc));
  }
  // Byte mode only
  let p = 0; const take = (n) => { let v = 0; for (let i = 0; i < n; i++) { const byte = data[(p >> 3)] ?? 0; v = (v << 1) | ((byte >> (7 - (p & 7))) & 1); p++; } return v; };
  if (take(4) !== 4) return null;
  const len = take(ver < 10 ? 8 : 16);
  if (len * 8 + p > data.length * 8) return null;
  const out = new Uint8Array(len); for (let i = 0; i < len; i++) out[i] = take(8);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(out); } catch { return null; }
}

// ---------- finding the code in a picture
function binarize({ data, width: w, height: h }) {
  const lum = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < lum.length; i++, j += 4) lum[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
  const B = 8, bw = Math.ceil(w / B), bh = Math.ceil(h / B), avg = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    let s = 0, n = 0, lo = 255, hi = 0;
    for (let y = by * B; y < Math.min(h, by * B + B); y++) for (let x = bx * B; x < Math.min(w, bx * B + B); x++) { const v = lum[y * w + x]; s += v; n++; if (v < lo) lo = v; if (v > hi) hi = v; }
    avg[by * bw + bx] = hi - lo < 24 ? lo / 2 : s / n; // flat areas lean light
  }
  const bits = new Uint8Array(w * h);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    let s = 0, n = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const x = bx + dx, y = by + dy; if (x >= 0 && y >= 0 && x < bw && y < bh) { s += avg[y * bw + x]; n++; } }
    const t = s / n;
    for (let y = by * B; y < Math.min(h, by * B + B); y++) for (let x = bx * B; x < Math.min(w, bx * B + B); x++) bits[y * w + x] = lum[y * w + x] <= t ? 1 : 0;
  }
  return { bits, w, h, at: (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : bits[(y | 0) * w + (x | 0)]) };
}
const ratioOk = (s, want) => {
  const total = s.reduce((a, b) => a + b, 0), unit = want.reduce((a, b) => a + b, 0);
  if (total < unit) return false;
  const m = total / unit;
  return s.every((v, i) => Math.abs(v - want[i] * m) < want[i] * m * 0.6 + m * 0.2);
};
const FINDER = [1, 1, 3, 1, 1];
// Walk along a line through (cx, cy) and measure the five runs around the centre
function runsAlong(img, cx, cy, dx, dy, maxRun) {
  const s = [0, 0, 0, 0, 0];
  let x = cx, y = cy;
  if (!img.at(x, y)) return null;
  while (img.at(x, y) && s[2] <= maxRun) { s[2]++; x -= dx; y -= dy; }
  while (!img.at(x, y) && s[1] <= maxRun && x >= 0 && y >= 0) { s[1]++; x -= dx; y -= dy; }
  while (img.at(x, y) && s[0] <= maxRun) { s[0]++; x -= dx; y -= dy; }
  const start = s[2];
  x = cx + dx; y = cy + dy;
  while (img.at(x, y) && s[2] <= maxRun * 3) { s[2]++; x += dx; y += dy; }
  while (!img.at(x, y) && s[3] <= maxRun && x < img.w && y < img.h) { s[3]++; x += dx; y += dy; }
  while (img.at(x, y) && s[4] <= maxRun) { s[4]++; x += dx; y += dy; }
  if (s.some((v) => v === 0)) return null;
  // centre along this line, relative to (cx, cy)
  const offset = (s[2] / 2) - start + 0.5;
  return { s, offset };
}
function findFinders(img) {
  const found = [];
  const add = (x, y, size) => {
    for (const f of found) if (Math.abs(f.x - x) < f.size * 2 && Math.abs(f.y - y) < f.size * 2 && Math.abs(f.size - size) < Math.max(f.size, size) * 0.6) {
      f.x = (f.x * f.n + x) / (f.n + 1); f.y = (f.y * f.n + y) / (f.n + 1); f.size = (f.size * f.n + size) / (f.n + 1); f.n++; return; }
    found.push({ x, y, size, n: 1 });
  };
  const step = Math.max(1, Math.floor(img.h / 240));
  for (let y = 0; y < img.h; y += step) {
    const s = [0, 0, 0, 0, 0]; let st = 0;
    for (let x = 0; x <= img.w; x++) {
      const dark = x < img.w && img.bits[y * img.w + x];
      if (dark) { if (st & 1) st++; s[st]++; continue; }
      if (st & 1) { s[st]++; continue; }
      if (st < 4) { st++; s[st]++; continue; }
      if (ratioOk(s, FINDER)) {
        const total = s.reduce((a, b) => a + b, 0);
        let cx = x - s[4] - s[3] - s[2] / 2;
        const v = runsAlong(img, Math.round(cx), y, 0, 1, total);
        if (v && ratioOk(v.s, FINDER)) {
          const cy = y + v.offset;
          const hz = runsAlong(img, Math.round(cx), Math.round(cy), 1, 0, total);
          if (hz && ratioOk(hz.s, FINDER)) {
            cx = Math.round(cx) + hz.offset;
            const d = runsAlong(img, Math.round(cx), Math.round(cy), 1, 1, total);
            if (!d || ratioOk(d.s, FINDER)) add(cx, cy, (total + v.s.reduce((a, b) => a + b, 0) + hz.s.reduce((a, b) => a + b, 0)) / 21);
          }
        }
      }
      s[0] = s[2]; s[1] = s[3]; s[2] = s[4]; s[3] = 1; s[4] = 0; st = 3;
    }
  }
  return found;
}
// Rank sets of three corner squares by how well they make a right-angled corner (strong, repeated finds count more)
function pickThree(fs) {
  const c = fs.sort((a, b) => b.n - a.n).slice(0, 9), out = [];
  for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) for (let k = j + 1; k < c.length; k++) {
    const p = [c[i], c[j], c[k]], sizes = p.map((q) => q.size), ms = (sizes[0] + sizes[1] + sizes[2]) / 3;
    if (Math.max(...sizes) > Math.min(...sizes) * 2.2) continue;
    const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const sides = [[d(p[1], p[2]), 0], [d(p[0], p[2]), 1], [d(p[0], p[1]), 2]].sort((a, b) => b[0] - a[0]);
    const tl = p[sides[0][1]], o = p.filter((q) => q !== tl);
    const l1 = d(tl, o[0]), l2 = d(tl, o[1]);
    if (l1 < ms * 12 || l2 < ms * 12) continue;
    const cos = ((o[0].x - tl.x) * (o[1].x - tl.x) + (o[0].y - tl.y) * (o[1].y - tl.y)) / (l1 * l2);
    const score = Math.abs(cos) * 2 + Math.abs(l1 - l2) / Math.max(l1, l2) * 0.5 + p.reduce((a, q) => a + 1 / q.n, 0) * 0.6;
    if (Math.abs(cos) > 0.6) continue;
    let [tr, bl] = o;
    if ((tr.x - tl.x) * (bl.y - tl.y) - (tr.y - tl.y) * (bl.x - tl.x) < 0) [tr, bl] = [bl, tr];
    out.push({ tl, tr, bl, score });
  }
  return out.sort((a, b) => a.score - b.score).slice(0, 4);
}
// Perspective maths (unit square ↔ any four-sided shape)
function sq2quad(x0, y0, x1, y1, x2, y2, x3, y3) {
  const dx3 = x0 - x1 + x2 - x3, dy3 = y0 - y1 + y2 - y3;
  if (Math.abs(dx3) < 1e-9 && Math.abs(dy3) < 1e-9) return [x1 - x0, x2 - x1, x0, y1 - y0, y2 - y1, y0, 0, 0, 1];
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, den = dx1 * dy2 - dx2 * dy1;
  const a13 = (dx3 * dy2 - dx2 * dy3) / den, a23 = (dx1 * dy3 - dx3 * dy1) / den;
  return [x1 - x0 + a13 * x1, x3 - x0 + a23 * x3, x0, y1 - y0 + a13 * y1, y3 - y0 + a23 * y3, y0, a13, a23, 1];
}
const adj = ([a11, a21, a31, a12, a22, a32, a13, a23, a33]) => [a22 * a33 - a23 * a32, a23 * a31 - a21 * a33, a21 * a32 - a22 * a31,
  a13 * a32 - a12 * a33, a11 * a33 - a13 * a31, a12 * a31 - a11 * a32, a12 * a23 - a13 * a22, a13 * a21 - a11 * a23, a11 * a22 - a12 * a21];
const times = ([a11, a21, a31, a12, a22, a32, a13, a23, a33], [b11, b21, b31, b12, b22, b32, b13, b23, b33]) => [
  a11 * b11 + a21 * b12 + a31 * b13, a11 * b21 + a21 * b22 + a31 * b23, a11 * b31 + a21 * b32 + a31 * b33,
  a12 * b11 + a22 * b12 + a32 * b13, a12 * b21 + a22 * b22 + a32 * b23, a12 * b31 + a22 * b32 + a32 * b33,
  a13 * b11 + a23 * b12 + a33 * b13, a13 * b21 + a23 * b22 + a33 * b23, a13 * b31 + a23 * b32 + a33 * b33];
const quad2quad = (src, dst) => times(sq2quad(...dst), adj(sq2quad(...src)));
const apply = (t, x, y) => { const d = t[6] * x + t[7] * y + t[8]; return [(t[0] * x + t[1] * y + t[2]) / d, (t[3] * x + t[4] * y + t[5]) / d]; };

// The small square near the bottom-right corner (versions 2+): look for it around where it should be
function findAlignment(img, ex, ey, ms, reach) {
  const r = Math.max(4, Math.round(Math.max(ms * 5, reach)));
  const found = [];
  for (let y = Math.round(ey - r); y <= ey + r; y++) for (let x = Math.round(ex - r); x <= ex + r; x++) {
    if (!img.at(x, y)) continue;
    const h = runsAlong(img, x, y, 1, 0, Math.ceil(ms * 2));
    if (!h || !ratioOk(h.s, [1, 1, 1, 1, 1])) continue;
    const cx = x + h.offset, v = runsAlong(img, Math.round(cx), y, 0, 1, Math.ceil(ms * 2));
    if (!v || !ratioOk(v.s, [1, 1, 1, 1, 1])) continue;
    const tot = h.s.reduce((a, b) => a + b, 0) / 5;
    if (Math.abs(tot - ms) > ms * 0.6) continue;
    const cy = y + v.offset, d = Math.hypot(cx - ex, cy - ey);
    if (!found.some((f) => Math.hypot(f[0] - cx, f[1] - cy) < ms)) found.push([cx, cy, d]);
  }
  return found.sort((a, b) => a[2] - b[2]).slice(0, 6);
}
function sampleAndRead(img, t, size) {
  const grid = Array.from({ length: size }, () => new Uint8Array(size));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const [px, py] = apply(t, x + 0.5, y + 0.5);
    if (px < -1 || py < -1 || px > img.w || py > img.h) return null;
    grid[y][x] = img.at(Math.round(px), Math.round(py));
  }
  return readGrid((x, y) => grid[y][x], size);
}

export function decodeQR(imageData) {
  const img = binarize(imageData);
  for (const three of pickThree(findFinders(img))) { const text = readFrom(img, three); if (text) return text; }
  return null;
}
function readFrom(img, { tl, tr, bl }) {
  const ms = (tl.size + tr.size + bl.size) / 3;
  let dim = Math.round((Math.hypot(tr.x - tl.x, tr.y - tl.y) + Math.hypot(bl.x - tl.x, bl.y - tl.y)) / 2 / ms) + 7;
  if (dim % 4 === 0) dim++; else if (dim % 4 === 2) dim--; else if (dim % 4 === 3) dim -= 2;
  for (const size of [dim, dim + 4, dim - 4]) {
    if (size < 21 || size > 57) continue;
    const brx = tr.x - tl.x + bl.x, bry = tr.y - tl.y + bl.y;
    const tries = [];
    if (size > 21) {
      // where the alignment square should be, from the three corners alone
      const aff = quad2quad([3.5, 3.5, size - 3.5, 3.5, size - 3.5, size - 3.5, 3.5, size - 3.5], [tl.x, tl.y, tr.x, tr.y, brx, bry, bl.x, bl.y]);
      const [ex, ey] = apply(aff, size - 6.5, size - 6.5);
      const reach = Math.min(Math.hypot(tr.x - tl.x, tr.y - tl.y), Math.hypot(bl.x - tl.x, bl.y - tl.y)) * 0.5;
      for (const al of findAlignment(img, ex, ey, ms, reach)) tries.push(quad2quad([3.5, 3.5, size - 3.5, 3.5, size - 6.5, size - 6.5, 3.5, size - 3.5], [tl.x, tl.y, tr.x, tr.y, al[0], al[1], bl.x, bl.y]));
    }
    tries.push(quad2quad([3.5, 3.5, size - 3.5, 3.5, size - 3.5, size - 3.5, 3.5, size - 3.5], [tl.x, tl.y, tr.x, tr.y, brx, bry, bl.x, bl.y]));
    for (const t of tries) { const text = sampleAndRead(img, t, size); if (text) return text; }
  }
  return null;
}

// Exposed for tests
export const _test = { readGrid, rsCorrect, quad2quad, apply };
