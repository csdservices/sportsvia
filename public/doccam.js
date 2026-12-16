// Document camera: a full-screen camera with a frame to line a certificate or card up in.
// The photo is cropped to the document (found automatically inside the frame), with a small
// margin. If the document can't be found, it's cropped to the frame instead. The phone's own
// camera and the Crop tool stay available as backups.

// ---- finding the document in a photo (pure, so it can be tested)
// Tries the document's straight edges first (works for cards held in a hand, coloured cards,
// white paper on white), then a brightness split. aspect: the frame's width/height, to sanity-check.
export function findDocument(gray, w, h, aspect = null) {
  const ok = (b) => b && b.w >= w * 0.35 && b.h >= h * 0.35 && (!aspect || Math.abs(Math.log((b.w / b.h) / aspect)) < Math.log(1.4));
  const e = findDocEdges(gray, w, h);
  if (ok(e)) return e;
  const t = findDocBox(gray, w, h);
  return ok(t) ? t : null;
}
// The outermost strong straight edge on each side: long horizontal edges for the top and bottom,
// long vertical edges for the sides. Inside edges (a photo on a card, a coloured band) are weaker
// or further in, so they're skipped.
export function findDocEdges(gray, w, h) {
  if (w < 20 || h < 20) return null;
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; s += gray[yy * w + xx]; n++; }
    g[y * w + x] = s / n;
  }
  // Edge maps: H = part of a horizontal line, V = part of a vertical line
  const H = new Uint8Array(w * h), V = new Uint8Array(w * h), T = 40;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const gx = (g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1]) - (g[i - w - 1] + 2 * g[i - 1] + g[i + w - 1]);
    const gy = (g[i + w - 1] + 2 * g[i + w] + g[i + w + 1]) - (g[i - w - 1] + 2 * g[i - w] + g[i - w + 1]);
    const ax = Math.abs(gx), ay = Math.abs(gy);
    if (ay > ax && ay > T) H[i] = 1;
    if (ax > ay && ax > T) V[i] = 1;
  }
  // How much of row y (columns a..b) is edge, allowing a pixel of tilt
  const rowCov = (y, a, b) => { let n = 0; for (let x = a; x <= b; x++) n += (H[y * w + x] || (y > 0 && H[(y - 1) * w + x]) || (y < h - 1 && H[(y + 1) * w + x])) ? 1 : 0; return n / Math.max(1, b - a + 1); };
  const colCov = (x, a, b) => { let n = 0; for (let y = a; y <= b; y++) n += (V[y * w + x] || (x > 0 && V[y * w + x - 1]) || (x < w - 1 && V[y * w + x + 1])) ? 1 : 0; return n / Math.max(1, b - a + 1); };
  // A document's edge runs along the document and stops at its corners; a sleeve or table edge keeps going
  const keepsGoing = (cov, p, lo, hi, len) => {
    const inside = cov(p, lo, hi);
    const outside = (lo > 3 ? cov(p, 0, lo - 3) * (lo - 2) : 0) + (hi < len - 4 ? cov(p, hi + 3, len - 1) * (len - 3 - hi) : 0);
    const outLen = (lo > 3 ? lo - 2 : 0) + (hi < len - 4 ? len - 3 - hi : 0);
    return outLen > len * 0.08 && outside / outLen > Math.max(0.3, inside * 0.6);
  };
  // Walk in from one end; the first local peak that's at least half the best on that side
  const pickSide = (from, to, val) => {
    const step = from < to ? 1 : -1, vals = [];
    for (let i = from; i !== to; i += step) vals.push([i, val(i)]);
    const best = Math.max(0, ...vals.map((v) => v[1]));
    const thr = Math.max(0.18, best * 0.5);
    for (let k = 0; k < vals.length; k++) {
      if (vals[k][1] < thr) continue;
      let j = k; while (j + 1 < vals.length && vals[j + 1][1] >= vals[j][1]) j++;
      return vals[j][0];
    }
    return null;
  };
  // First guess from whole rows and columns
  const midY = Math.floor(h / 2), midX = Math.floor(w / 2);
  let top = pickSide(0, midY, (y) => rowCov(y, 0, w - 1)), bottom = pickSide(h - 1, midY, (y) => rowCov(y, 0, w - 1));
  let left = pickSide(0, midX, (x) => colCov(x, 0, h - 1)), right = pickSide(w - 1, midX, (x) => colCov(x, 0, h - 1));
  if ([top, bottom, left, right].some((v) => v === null)) return null;
  // Then drop any edge that runs past the corners, and look further in (measured between the other edges)
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    if (keepsGoing(colCov, left, top, bottom, h)) { const v = pickSide(left + 3, midX, (x) => colCov(x, top, bottom)); if (v !== null) { left = v; changed = true; } }
    if (keepsGoing(colCov, right, top, bottom, h)) { const v = pickSide(right - 3, midX, (x) => colCov(x, top, bottom)); if (v !== null) { right = v; changed = true; } }
    if (keepsGoing(rowCov, top, left, right, w)) { const v = pickSide(top + 3, midY, (y) => rowCov(y, left, right)); if (v !== null) { top = v; changed = true; } }
    if (keepsGoing(rowCov, bottom, left, right, w)) { const v = pickSide(bottom - 3, midY, (y) => rowCov(y, left, right)); if (v !== null) { bottom = v; changed = true; } }
    if (!changed) break;
  }
  return { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}
// gray: Uint8Array of w*h brightness values. Returns {x, y, w, h} in those pixels, or null.
export function findDocBox(gray, w, h) {
  const n = w * h;
  // Otsu's threshold: the brightness that best splits the photo into two groups
  const hist = new Array(256).fill(0);
  for (let i = 0; i < n; i++) hist[gray[i]]++;
  let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = n - wB; if (!wF) break;
    sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2;
    if (v > best) { best = v; thr = t; }
  }
  let pick = null;
  // Paper is usually lighter than what it sits on; a dark card on a light table is the other way round
  for (const bright of [true, false]) {
    let mask = new Uint8Array(n);
    for (let i = 0; i < n; i++) mask[i] = (gray[i] > thr) === bright ? 1 : 0;
    mask = close(mask, w, h, Math.max(1, Math.round(Math.min(w, h) / 80)));
    const seen = new Uint8Array(n), stack = new Int32Array(n);
    for (let start = 0; start < n; start++) {
      if (!mask[start] || seen[start]) continue;
      let top = 0, area = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
      stack[top++] = start; seen[start] = 1;
      while (top) {
        const i = stack[--top], x = i % w, y = (i - x) / w;
        area++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && mask[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack[top++] = i - 1; }
        if (x < w - 1 && mask[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack[top++] = i + 1; }
        if (y > 0 && mask[i - w] && !seen[i - w]) { seen[i - w] = 1; stack[top++] = i - w; }
        if (y < h - 1 && mask[i + w] && !seen[i + w]) { seen[i + w] = 1; stack[top++] = i + w; }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1, boxFrac = (bw * bh) / n, fill = area / (bw * bh);
      // Touching three or four edges means it's the background, not the document
      const edges = (x0 === 0) + (y0 === 0) + (x1 === w - 1) + (y1 === h - 1);
      if (boxFrac < 0.12 || boxFrac > 0.97 || fill < 0.6 || edges > 2) continue;
      const score = area * (bright ? 1.15 : 1); // prefer paper
      if (!pick || score > pick.score) pick = { x: x0, y: y0, w: bw, h: bh, score };
    }
  }
  return pick ? { x: pick.x, y: pick.y, w: pick.w, h: pick.h } : null;
}
// Fills small gaps (text, lines) so the document is one piece: dilate, then erode
function close(mask, w, h, r) {
  const grow = (src, val) => {
    const out = new Uint8Array(src.length);
    // separable square filter: rows then columns
    const tmp = new Uint8Array(src.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let hit = !val; for (let d = -r; d <= r; d++) { const xx = x + d; if (xx < 0 || xx >= w) continue; if (src[y * w + xx] === val) { hit = val; break; } }
      tmp[y * w + x] = hit ? 1 : 0;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let hit = !val; for (let d = -r; d <= r; d++) { const yy = y + d; if (yy < 0 || yy >= h) continue; if (tmp[yy * w + x] === val) { hit = val; break; } }
      out[y * w + x] = hit ? 1 : 0;
    }
    return out;
  };
  return grow(grow(mask, 1), 0);
}

// ---- the camera screen
const SHAPES = [['portrait', 'Certificate', 1 / 1.414], ['landscape', 'Landscape', 1.414], ['card', 'Card', 1.586]];
const MARGIN = 0.03; // a little room around the document

// Opens the camera. Resolves with a JPEG File, or null if they close it.
// onFallback: called if the camera can't be used (they then use the phone's own camera).
export function openDocCamera({ title = 'Photo of your certificate', onFallback } = {}) {
  return new Promise((resolve) => {
    let shape = localStorageGet('sv-docshape') || 'portrait';
    let stream = null, track = null, torchOn = false, closed = false;
    const el = document.createElement('div');
    el.className = 'doccam';
    el.innerHTML = `
      <div class="dc-top"><button type="button" class="dc-x" aria-label="Close">✕</button><b>${title}</b><button type="button" class="dc-torch" hidden aria-label="Light">⚡</button></div>
      <div class="dc-view"><video playsinline muted autoplay></video><div class="dc-frame"><i></i><i></i><i></i><i></i></div></div>
      <p class="dc-hint">Fit the whole document inside the frame. Lay it flat, with no glare.</p>
      <div class="dc-shapes" role="group" aria-label="Document shape">${SHAPES.map(([id, label]) => `<button type="button" data-s="${id}">${label}</button>`).join('')}</div>
      <div class="dc-bottom"><button type="button" class="dc-alt">Phone camera</button><button type="button" class="dc-shoot" aria-label="Take photo"><span></span></button><span class="dc-sp"></span></div>
      <div class="dc-review" hidden><img alt="The cropped photo"><div class="dc-rbtns"><button type="button" class="btn ghost dc-retake">Retake</button><button type="button" class="btn dc-use">Use photo</button></div>
        <button type="button" class="dc-whole">Use the whole photo instead</button></div>`;
    document.body.appendChild(el);
    document.body.classList.add('doccam-open');
    const video = el.querySelector('video'), frame = el.querySelector('.dc-frame'), view = el.querySelector('.dc-view');
    const setShape = (s) => {
      shape = s; localStorageSet('sv-docshape', s);
      el.querySelectorAll('[data-s]').forEach((b) => b.classList.toggle('on', b.dataset.s === s));
      const ratio = SHAPES.find((x) => x[0] === s)[2];
      const vw = view.clientWidth, vh = view.clientHeight;
      let fw = vw * 0.86, fh = fw / ratio;
      if (fh > vh * 0.8) { fh = vh * 0.8; fw = fh * ratio; }
      Object.assign(frame.style, { width: `${fw}px`, height: `${fh}px`, left: `${(vw - fw) / 2}px`, top: `${(vh - fh) / 2}px` });
    };
    const finish = (file) => {
      if (closed) return; closed = true;
      stream?.getTracks().forEach((t) => t.stop());
      window.removeEventListener('resize', onResize);
      el.remove(); document.body.classList.remove('doccam-open');
      resolve(file);
    };
    const onResize = () => setShape(shape);
    window.addEventListener('resize', onResize);
    el.querySelectorAll('[data-s]').forEach((b) => { b.onclick = () => setShape(b.dataset.s); });
    el.querySelector('.dc-x').onclick = () => finish(null);
    el.querySelector('.dc-alt').onclick = () => { finish(null); onFallback?.(); };
    requestAnimationFrame(() => setShape(shape));

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      } catch { finish(null); onFallback?.(); return; }
      if (closed) { stream.getTracks().forEach((t) => t.stop()); return; }
      video.srcObject = stream;
      try { await video.play(); } catch { /* autoplay */ }
      track = stream.getVideoTracks()[0];
      try { if (track.getCapabilities?.().torch) { const t = el.querySelector('.dc-torch'); t.hidden = false; t.onclick = async () => { torchOn = !torchOn; t.classList.toggle('on', torchOn); try { await track.applyConstraints({ advanced: [{ torch: torchOn }] }); } catch { /* not supported */ } }; } } catch { /* ignore */ }
    })();

    let whole = null, cropped = null;
    el.querySelector('.dc-shoot').onclick = async () => {
      if (!video.videoWidth) return;
      navigator.vibrate?.(20);
      const vw = video.videoWidth, vh = video.videoHeight;
      const full = document.createElement('canvas'); full.width = vw; full.height = vh;
      full.getContext('2d').drawImage(video, 0, 0);
      // Where the frame is in the video's own pixels (the video fills the view, cropped to cover)
      const r = view.getBoundingClientRect(), fr = frame.getBoundingClientRect();
      const k = Math.max(r.width / vw, r.height / vh), ox = (vw * k - r.width) / 2, oy = (vh * k - r.height) / 2;
      const fx = (fr.left - r.left + ox) / k, fy = (fr.top - r.top + oy) / k, fw = fr.width / k, fh = fr.height / k;
      // Look a little beyond the frame: people rarely line it up exactly
      const pad = 0.08 * Math.max(fw, fh);
      const sx = Math.max(0, fx - pad), sy = Math.max(0, fy - pad), sw = Math.min(vw, fx + fw + pad) - sx, sh = Math.min(vh, fy + fh + pad) - sy;
      let box = null;
      try {
        const s = Math.min(1, 320 / Math.max(sw, sh)), small = document.createElement('canvas');
        small.width = Math.max(1, Math.round(sw * s)); small.height = Math.max(1, Math.round(sh * s));
        const c = small.getContext('2d', { willReadFrequently: true }); c.drawImage(full, sx, sy, sw, sh, 0, 0, small.width, small.height);
        const px = c.getImageData(0, 0, small.width, small.height).data, gray = new Uint8Array(small.width * small.height);
        for (let i = 0; i < gray.length; i++) gray[i] = (px[i * 4] * 299 + px[i * 4 + 1] * 587 + px[i * 4 + 2] * 114) / 1000;
        const b = findDocument(gray, small.width, small.height, SHAPES.find((x) => x[0] === shape)[2]);
        if (b) box = { x: sx + b.x / s, y: sy + b.y / s, w: b.w / s, h: b.h / s };
      } catch { box = null; }
      if (!box) box = { x: fx, y: fy, w: fw, h: fh }; // couldn't find it: use the frame
      const m = MARGIN * Math.max(box.w, box.h);
      const cx = Math.max(0, box.x - m), cy = Math.max(0, box.y - m), cw = Math.min(vw, box.x + box.w + m) - cx, ch = Math.min(vh, box.y + box.h + m) - cy;
      const out = document.createElement('canvas'); out.width = Math.round(cw); out.height = Math.round(ch);
      out.getContext('2d').drawImage(full, cx, cy, cw, ch, 0, 0, out.width, out.height);
      [cropped, whole] = await Promise.all([toFile(out, 'certificate.jpg'), toFile(full, 'certificate-full.jpg')]);
      const rv = el.querySelector('.dc-review'), img = rv.querySelector('img');
      if (img.src) URL.revokeObjectURL(img.src);
      img.src = URL.createObjectURL(cropped);
      rv.hidden = false;
    };
    el.querySelector('.dc-retake').onclick = () => { el.querySelector('.dc-review').hidden = true; };
    el.querySelector('.dc-use').onclick = () => finish(cropped);
    el.querySelector('.dc-whole').onclick = () => finish(whole);
  });
}
const toFile = (canvas, name) => new Promise((res) => canvas.toBlob((b) => res(new File([b], name, { type: 'image/jpeg' })), 'image/jpeg', 0.9));
function localStorageGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function localStorageSet(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } }
