import test from 'node:test';
import assert from 'node:assert/strict';
import { makeQR } from '../public/qr.js';
import { decodeQR, _test } from '../public/qrscan.js';

// Draw a QR code into a camera-like picture: rotated, in perspective, on a grey background, with noise
function picture(text, { w = 480, h = 480, scale = 7, angle = 0, noise = 0, seed = 1, cx = 240, cy = 240 } = {}) {
  const q = makeQR(text), n = q.size + 8, data = new Uint8ClampedArray(w * h * 4);
  let s = seed; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    // inverse of: centre → rotate
    const dx = x - cx, dy = y - cy;
    const ux = (dx * cos + dy * sin) / scale + n / 2, uy = (-dx * sin + dy * cos) / scale + n / 2;
    let v = 150;
    if (ux >= 0 && uy >= 0 && ux < n && uy < n) {
      const mx = Math.floor(ux) - 4, my = Math.floor(uy) - 4;
      v = mx >= 0 && my >= 0 && mx < q.size && my < q.size && q.get(mx, my) ? 30 : 235;
    }
    v += (rnd() - 0.5) * noise;
    const i = (y * w + x) * 4; data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
  }
  return { data, width: w, height: h };
}

// A camera looking at the code at an angle: the code's corners land at these four points
function angled(text, corners, w = 480, h = 480) {
  const q = makeQR(text), n = q.size + 8, data = new Uint8ClampedArray(w * h * 4);
  const t = _test.quad2quad(corners.flat(), [0, 0, n, 0, n, n, 0, n]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [ux, uy] = _test.apply(t, x, y);
    let v = 150;
    if (ux >= 0 && uy >= 0 && ux < n && uy < n) { const mx = Math.floor(ux) - 4, my = Math.floor(uy) - 4; v = mx >= 0 && my >= 0 && mx < q.size && my < q.size && q.get(mx, my) ? 30 : 235; }
    const i = (y * w + x) * 4; data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
  }
  return { data, width: w, height: h };
}

test('the scanner reads SportsVIA QR codes, straight, tilted and noisy', () => {
  const url = 'https://sportsvia.csdhello.workers.dev/#/q/AbCdEf123456';
  assert.equal(decodeQR(picture(url)), url);
  assert.equal(decodeQR(picture(url, { angle: 0.35 })), url, 'rotated');
  assert.equal(decodeQR(angled(url, [[110, 90], [380, 120], [400, 390], [80, 360]])), url, 'held at an angle');
  assert.equal(decodeQR(angled(url, [[140, 60], [340, 60], [420, 420], [60, 420]])), url, 'tilted away');
  assert.equal(decodeQR(picture(url, { angle: 0.1, noise: 60 })), url, 'noisy');
  assert.equal(decodeQR(picture(url, { scale: 4.2, angle: 1.2 })), url, 'small and turned');
  // short and long texts (versions 1 to 6)
  for (const t of ['SV-1234', 'https://example.com/#/q/' + 'x'.repeat(60)]) assert.equal(decodeQR(picture(t, { scale: t.length > 40 ? 5 : 8 })), t);
  // nothing there → null
  assert.equal(decodeQR({ data: new Uint8ClampedArray(200 * 200 * 4).fill(200), width: 200, height: 200 }), null);
});

test('damaged modules are fixed by error correction', () => {
  const text = 'https://sportsvia.csdhello.workers.dev/#/q/AbCdEf123456', q = makeQR(text);
  const flipped = new Set(['20,20', '21,22', '25,13', '13,25', '30,30', '18,27']);
  const get = (x, y) => (flipped.has(`${x},${y}`) ? !q.get(x, y) : q.get(x, y));
  assert.equal(_test.readGrid(get, q.size), text);
});
