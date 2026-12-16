// Finding a document in a photo, for the document camera's automatic crop
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findDocBox } from '../public/doccam.js';

function photo(w, h, bg, doc, box, text = true) {
  const g = new Uint8Array(w * h).fill(bg);
  for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) g[y * w + x] = doc;
  // Lines of dark "text" on the document
  if (text) for (let y = box.y + 20; y < box.y + box.h - 20; y += 14) for (let x = box.x + 15; x < box.x + box.w - 15; x++) if ((x >> 3) % 3) { g[y * w + x] = 30; g[(y + 1) * w + x] = 30; }
  // A little noise
  for (let i = 0; i < g.length; i += 7) g[i] = Math.max(0, Math.min(255, g[i] + ((i * 31) % 17) - 8));
  return g;
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;

test('finds white paper with text on a dark table', () => {
  const box = { x: 50, y: 60, w: 200, h: 280 };
  const b = findDocBox(photo(300, 400, 60, 235, box), 300, 400);
  assert.ok(b && near(b.x, 50, 4) && near(b.y, 60, 4) && near(b.w, 200, 6) && near(b.h, 280, 6), JSON.stringify(b));
});
test('finds a dark card on a light table', () => {
  const box = { x: 40, y: 100, w: 240, h: 150 };
  const b = findDocBox(photo(320, 320, 220, 50, box, false), 320, 320);
  assert.ok(b && near(b.x, 40, 4) && near(b.w, 240, 6), JSON.stringify(b));
});
test('gives up on a photo with no document (so the frame is used)', () => {
  assert.equal(findDocBox(new Uint8Array(200 * 200).fill(128), 200, 200), null);
  // A document filling the whole photo is the background, not something to crop to
  assert.equal(findDocBox(photo(200, 200, 60, 235, { x: 0, y: 0, w: 200, h: 200 }), 200, 200), null);
});
