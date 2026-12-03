// Pop-up viewer for evidence files, with an optional crop and rotate tool.
// Used by the staff app and the organisation portal.
//   openViewer({ src, filename, contentType, onCrop })
// onCrop(blob) is called with the cropped JPEG when the person saves; leave it out
// for view-only. It can return a promise; the viewer waits and shows any error.

const CSS = `
.vw-back{position:fixed;inset:0;z-index:1000;background:rgba(4,8,14,.72);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:16px;animation:vwin .15s ease}
@keyframes vwin{from{opacity:0}}
.vw{width:min(720px,100%);max-height:min(86vh,900px);display:flex;flex-direction:column;background:#141b24;color:#eef3f8;border:1px solid rgba(255,255,255,.14);border-radius:22px;box-shadow:0 24px 70px rgba(0,0,0,.55);overflow:hidden;font-family:inherit}
.vw-head{display:flex;align-items:center;gap:10px;padding:12px 12px 12px 18px;border-bottom:1px solid rgba(255,255,255,.1)}
.vw-title{flex:1;min-width:0;font-weight:700;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vw-x{flex:none;width:44px;height:44px;border-radius:50%;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:inherit;font-size:22px;line-height:1;cursor:pointer;display:grid;place-items:center}
.vw-x:hover{background:rgba(255,255,255,.14)}
.vw-stage{position:relative;flex:1;min-height:200px;display:flex;align-items:center;justify-content:center;padding:14px;overflow:hidden;background:#0b1016;touch-action:none;user-select:none;-webkit-user-select:none}
.vw-stage img,.vw-stage canvas{max-width:100%;max-height:calc(min(86vh,900px) - 150px);display:block;border-radius:6px}
.vw-stage iframe{width:100%;height:calc(min(86vh,900px) - 150px);border:0;background:#fff;border-radius:6px}
.vw-wrap{position:relative;display:inline-block;line-height:0}
.vw-crop{position:absolute;border:2px solid #fff;box-shadow:0 0 0 9999px rgba(0,0,0,.55);cursor:move;touch-action:none}
.vw-crop::before,.vw-crop::after{content:"";position:absolute;inset:33.3% 0;border-top:1px solid rgba(255,255,255,.4);border-bottom:1px solid rgba(255,255,255,.4);pointer-events:none}
.vw-crop::after{inset:0 33.3%;border:0;border-left:1px solid rgba(255,255,255,.4);border-right:1px solid rgba(255,255,255,.4)}
.vw-h{position:absolute;width:30px;height:30px;margin:-15px 0 0 -15px;touch-action:none}
.vw-h::after{content:"";position:absolute;left:8px;top:8px;width:14px;height:14px;background:#fff;border-radius:50%;box-shadow:0 1px 4px rgba(0,0,0,.5)}
.vw-h[data-h=nw]{left:0;top:0;cursor:nwse-resize}.vw-h[data-h=ne]{left:100%;top:0;cursor:nesw-resize}
.vw-h[data-h=sw]{left:0;top:100%;cursor:nesw-resize}.vw-h[data-h=se]{left:100%;top:100%;cursor:nwse-resize}
.vw-foot{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:12px;border-top:1px solid rgba(255,255,255,.1)}
.vw-foot .vw-sp{flex:1}
.vw-b{min-height:44px;padding:0 16px;border-radius:999px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:inherit;font:inherit;font-weight:700;font-size:14px;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:6px}
.vw-b:hover{background:rgba(255,255,255,.12)}
.vw-b.vw-main{background:#c8f55a;color:#111;border-color:transparent}
.vw-b:disabled{opacity:.5;cursor:default}
.vw-meta{font-size:12px;color:#9fb0c2}
.vw-err{width:100%;font-size:13px;color:#ffb4aa}
@media (max-width:600px){.vw-back{padding:8px}.vw-b{padding:0 12px;font-size:13px}.vw-foot{gap:6px}.vw{max-height:92vh}.vw-stage img,.vw-stage canvas{max-height:calc(92vh - 170px)}}
`;
let styled = false;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const kb = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

export function openViewer({ src, filename = 'File', contentType = '', onCrop, size }) {
  if (!styled) { const s = document.createElement('style'); s.textContent = CSS; document.head.append(s); styled = true; }
  document.querySelector('.vw-back')?.remove();
  const isImage = contentType.startsWith('image/') && !/hei[cf]/.test(contentType);
  const back = document.createElement('div');
  back.className = 'vw-back';
  back.innerHTML = `<div class="vw" role="dialog" aria-modal="true" aria-label="${esc(filename)}">
    <div class="vw-head"><div class="vw-title">${esc(filename)}</div><button class="vw-x" aria-label="Close">×</button></div>
    <div class="vw-stage">${isImage ? `<img alt="${esc(filename)}" src="${esc(src)}">` : contentType === 'application/pdf' ? `<iframe title="${esc(filename)}" src="${esc(src)}"></iframe>` : '<p class="vw-meta">This file can’t be previewed here.</p>'}</div>
    <div class="vw-foot"></div></div>`;
  document.body.append(back);
  const prevOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  const close = () => { back.remove(); document.body.style.overflow = prevOverflow; document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  back.addEventListener('click', (e) => { if (e.target === back) close(); });
  back.querySelector('.vw-x').onclick = close;
  back.querySelector('.vw-x').focus();
  const stage = back.querySelector('.vw-stage'), foot = back.querySelector('.vw-foot');

  const viewFoot = () => {
    foot.innerHTML = `${size ? `<span class="vw-meta">${kb(size)}</span>` : ''}<span class="vw-sp"></span>
      <a class="vw-b" href="${esc(src)}" target="_blank" rel="noopener">Open full size</a>
      ${isImage && onCrop ? '<button class="vw-b vw-main" data-a="crop">Crop or rotate</button>' : ''}
      <button class="vw-b" data-a="close">Close</button>`;
    foot.querySelector('[data-a=close]').onclick = close;
    const c = foot.querySelector('[data-a=crop]');
    if (c) c.onclick = () => startCrop();
  };
  viewFoot();

  // ---------------------------------------------------------------- crop and rotate
  async function startCrop() {
    const img = stage.querySelector('img');
    if (!img.complete) await new Promise((r) => { img.onload = r; img.onerror = r; });
    if (!img.naturalWidth) return;
    let canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    let box; // crop box as fractions of the image: x, y, w, h
    const draw = () => {
      stage.innerHTML = '<div class="vw-wrap"></div>';
      const wrap = stage.firstChild;
      wrap.append(canvas);
      const crop = document.createElement('div');
      crop.className = 'vw-crop';
      crop.innerHTML = ['nw', 'ne', 'sw', 'se'].map((h) => `<span class="vw-h" data-h="${h}"></span>`).join('');
      wrap.append(crop);
      box = { x: 0.04, y: 0.04, w: 0.92, h: 0.92 };
      const place = () => Object.assign(crop.style, { left: box.x * 100 + '%', top: box.y * 100 + '%', width: box.w * 100 + '%', height: box.h * 100 + '%' });
      place();
      let drag = null;
      crop.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        crop.setPointerCapture(e.pointerId);
        drag = { h: e.target.dataset.h || 'move', x: e.clientX, y: e.clientY, start: { ...box } };
      });
      crop.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const r = canvas.getBoundingClientRect();
        const dx = (e.clientX - drag.x) / r.width, dy = (e.clientY - drag.y) / r.height, s = drag.start, min = 0.08;
        let { x, y, w, h } = s;
        if (drag.h === 'move') { x = Math.min(Math.max(0, s.x + dx), 1 - s.w); y = Math.min(Math.max(0, s.y + dy), 1 - s.h); }
        else {
          if (drag.h.includes('w')) { x = Math.min(Math.max(0, s.x + dx), s.x + s.w - min); w = s.x + s.w - x; }
          if (drag.h.includes('e')) w = Math.min(Math.max(min, s.w + dx), 1 - s.x);
          if (drag.h.includes('n')) { y = Math.min(Math.max(0, s.y + dy), s.y + s.h - min); h = s.y + s.h - y; }
          if (drag.h.includes('s')) h = Math.min(Math.max(min, s.h + dy), 1 - s.y);
        }
        box = { x, y, w, h }; place(); sizeNote();
      });
      const end = () => { drag = null; };
      crop.addEventListener('pointerup', end); crop.addEventListener('pointercancel', end);
      sizeNote();
    };
    const outSize = () => {
      const w = Math.round(box.w * canvas.width), h = Math.round(box.h * canvas.height);
      const k = Math.min(1, 2000 / Math.max(w, h));
      return [w, h, Math.round(w * k), Math.round(h * k)];
    };
    const sizeNote = () => { const [, , w, h] = outSize(); const n = foot.querySelector('.vw-meta'); if (n) n.textContent = `${w} × ${h}`; };
    const rotate = () => {
      const r = document.createElement('canvas');
      r.width = canvas.height; r.height = canvas.width;
      const ctx = r.getContext('2d');
      ctx.translate(r.width, 0); ctx.rotate(Math.PI / 2); ctx.drawImage(canvas, 0, 0);
      canvas = r; draw();
    };
    foot.innerHTML = `<span class="vw-meta"></span><span class="vw-sp"></span>
      <button class="vw-b" data-a="rot" aria-label="Rotate">↻ Rotate</button>
      <button class="vw-b" data-a="cancel">Cancel</button>
      <button class="vw-b vw-main" data-a="save">Save</button><div class="vw-err" hidden></div>`;
    draw();
    foot.querySelector('[data-a=rot]').onclick = rotate;
    foot.querySelector('[data-a=cancel]').onclick = () => {
      stage.innerHTML = `<img alt="${esc(filename)}" src="${esc(src)}">`; viewFoot();
    };
    foot.querySelector('[data-a=save]').onclick = async (e) => {
      const btn = e.currentTarget, err = foot.querySelector('.vw-err');
      btn.disabled = true; btn.textContent = 'Saving…'; err.hidden = true;
      const [w, h, ow, oh] = outSize();
      const out = document.createElement('canvas');
      out.width = ow; out.height = oh;
      const ctx = out.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, ow, oh);
      ctx.drawImage(canvas, Math.round(box.x * canvas.width), Math.round(box.y * canvas.height), w, h, 0, 0, ow, oh);
      const blob = await new Promise((r) => out.toBlob(r, 'image/jpeg', 0.85));
      try {
        const next = await onCrop(blob);
        src = next || URL.createObjectURL(blob);
        size = blob.size;
        stage.innerHTML = `<img alt="${esc(filename)}" src="${esc(src)}">`; viewFoot();
      } catch (x) {
        btn.disabled = false; btn.textContent = 'Save';
        err.hidden = false; err.textContent = x?.message || 'Couldn’t save the crop';
      }
    };
  }
  return { close };
}
