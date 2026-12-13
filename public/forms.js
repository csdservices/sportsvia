// Forms: drawing a report form and reading the answers back. Shared by the passport, the
// organisation portal and the public report page, so a form looks and works the same everywhere.
// Big targets (44px+), one column, questions appear only when they apply ("show if").

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const PRIORITY = [['low', 'Low'], ['normal', 'Medium'], ['high', 'High'], ['urgent', 'Urgent']];
const PRI_WORD = Object.fromEntries(PRIORITY);
const PRI_HELP = { low: 'When someone gets to it', normal: 'In the next few days', high: 'Today', urgent: 'Right now: danger or serious harm' };
const empty = (v) => v == null || v === '' || v === false || (Array.isArray(v) && !v.length);
const dmy = (d) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '');
const todayISO = () => new Date(Date.now() + 36e6).toISOString().slice(0, 10);
const nowHM = () => new Date(Date.now() + 36e6).toISOString().slice(11, 16);

export function shown(q, answers, fields) {
  if (!q.showIf) return true;
  const src = fields.find((y) => y.id === q.showIf.field);
  if (src && !shown(src, answers, fields)) return false;
  const v = answers[q.showIf.field];
  return Array.isArray(v) ? v.includes(q.showIf.is) : v === q.showIf.is;
}

// One question's input
function inputHtml(q, v, { equipment = [] }) {
  const n = `fm-${q.id}`;
  switch (q.kind) {
    case 'heading': return '';
    case 'text': case 'person': return `<input class="fm-in" id="${n}" data-in="${q.id}" maxlength="300" value="${esc(v || '')}" autocomplete="off" ${q.kind === 'person' ? 'autocapitalize="words"' : ''}>`;
    case 'longtext': return `<textarea class="fm-in" id="${n}" data-in="${q.id}" rows="4" maxlength="5000">${esc(v || '')}</textarea>`;
    case 'number': return `<div class="fm-num">${q.unit === '$' ? '<span>$</span>' : ''}<input class="fm-in" id="${n}" data-in="${q.id}" inputmode="decimal" value="${esc(v ?? '')}">${q.unit && q.unit !== '$' ? `<span>${esc(q.unit)}</span>` : ''}</div>`;
    case 'date': return `<div class="fm-dt"><input class="fm-in" type="date" id="${n}" data-in="${q.id}" value="${esc(v || '')}" max="${todayISO()}"><button type="button" class="fm-quick" data-today="${q.id}">Today</button></div>`;
    case 'time': return `<div class="fm-dt"><input class="fm-in" type="time" id="${n}" data-in="${q.id}" value="${esc(v || '')}"><button type="button" class="fm-quick" data-now="${q.id}">Now</button></div>`;
    case 'yesno': return `<div class="fm-yn" role="radiogroup">${[['yes', 'Yes'], ['no', 'No']].map(([k, l]) => `<button type="button" role="radio" aria-checked="${v === k}" class="${v === k ? 'on' : ''}" data-pick="${q.id}" data-v="${k}">${l}</button>`).join('')}</div>`;
    case 'choice': return `<div class="fm-opts" role="radiogroup">${q.options.map((o) => `<button type="button" role="radio" aria-checked="${v === o}" class="${v === o ? 'on' : ''}" data-pick="${q.id}" data-v="${esc(o)}"><i></i><span>${esc(o)}</span></button>`).join('')}</div>`;
    case 'multi': return `<div class="fm-opts multi">${q.options.map((o) => `<button type="button" role="checkbox" aria-checked="${(v || []).includes(o)}" class="${(v || []).includes(o) ? 'on' : ''}" data-tog="${q.id}" data-v="${esc(o)}"><i></i><span>${esc(o)}</span></button>`).join('')}</div>`;
    case 'priority': return `<div class="fm-pri" role="radiogroup">${PRIORITY.map(([k, l]) => `<button type="button" role="radio" aria-checked="${v === k}" class="p-${k} ${v === k ? 'on' : ''}" data-pick="${q.id}" data-v="${k}"><b>${l}</b><small>${PRI_HELP[k]}</small></button>`).join('')}</div>`;
    case 'equipment': return equipment.length ? `<select class="fm-in" id="${n}" data-in="${q.id}"><option value="">Not in the register / not sure</option>${equipment.map((e) => `<option value="${esc(e.id)}" ${(v?.id || v) === e.id ? 'selected' : ''}>${esc(e.name)}${e.where ? ` · ${esc(e.where)}` : ''}</option>`).join('')}</select>` : '<p class="fm-help">No equipment registered yet. Describe it below.</p>';
    case 'declaration': return `<button type="button" role="checkbox" aria-checked="${!!v}" class="fm-declare ${v ? 'on' : ''}" data-tog1="${q.id}"><i></i><span>${esc(q.label)}</span></button>`;
    case 'photos': return `<div class="fm-photos" data-photos="${q.id}">${(v || []).map((src, i) => `<span class="fm-ph"><img src="${esc(src)}" alt="Photo ${i + 1}"><button type="button" aria-label="Remove photo" data-rm="${q.id}" data-i="${i}">×</button></span>`).join('')}
      ${(v || []).length < 6 ? `<label class="fm-addph"><input type="file" accept="image/*" multiple hidden data-file="${q.id}"><span>＋</span><small>Add photo</small></label>` : ''}</div>`;
    default: return '';
  }
}
function qHtml(q, v, opts) {
  if (q.kind === 'heading') return `<div class="fm-q fm-head ${q.tone ? 't-' + q.tone : ''}" data-q="${q.id}"><h3>${esc(q.label)}</h3>${q.help ? `<p>${esc(q.help)}</p>` : ''}</div>`;
  const label = q.kind === 'declaration' ? '' : `<label class="fm-label" for="fm-${q.id}">${esc(q.label)}${q.required ? '' : ' <span class="fm-opt">optional</span>'}</label>`;
  return `<div class="fm-q k-${q.kind}" data-q="${q.id}">${label}${q.help && q.kind !== 'heading' ? `<p class="fm-help">${esc(q.help)}</p>` : ''}${inputHtml(q, v, opts)}<p class="fm-err" hidden></p></div>`;
}

// Draws a form into root and keeps its answers. Returns { values, check() }:
// check() gives the first unanswered required question (and scrolls to it), or null.
export function mountForm(root, fields, { values = {}, equipment = [], onChange } = {}) {
  const state = { ...values };
  const draw = () => {
    root.innerHTML = fields.map((q) => qHtml(q, state[q.id], { equipment })).join('');
    sync();
  };
  const sync = () => {
    for (const el of root.querySelectorAll('[data-q]')) {
      const q = fields.find((x) => x.id === el.dataset.q);
      el.hidden = !shown(q, state, fields);
    }
  };
  const changed = (redraw) => { if (redraw) { const y = window.scrollY; draw(); window.scrollTo(0, y); } else sync(); onChange?.(state); };
  const fieldOf = (id) => fields.find((x) => x.id === id);
  root.addEventListener('input', (e) => {
    const id = e.target.dataset.in; if (!id) return;
    const q = fieldOf(id);
    state[id] = q.kind === 'equipment' ? (e.target.value ? { id: e.target.value, name: e.target.selectedOptions[0].textContent.split(' · ')[0] } : '') : e.target.value;
    clearErr(id); changed(false);
  });
  root.addEventListener('change', async (e) => {
    const id = e.target.dataset.file; if (!id) return;
    const files = [...e.target.files].slice(0, 6 - (state[id] || []).length);
    const box = root.querySelector(`[data-photos="${id}"]`); box?.classList.add('busy');
    const list = [...(state[id] || [])];
    for (const f of files) { try { list.push(await shrink(f)); } catch {} }
    state[id] = list; box?.classList.remove('busy'); clearErr(id); changed(true);
  });
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.pick) { const id = b.dataset.pick; state[id] = state[id] === b.dataset.v && fieldOf(id).kind !== 'priority' ? '' : b.dataset.v; clearErr(id); return changed(true); }
    if (b.dataset.tog) { const id = b.dataset.tog, cur = new Set(state[id] || []); cur.has(b.dataset.v) ? cur.delete(b.dataset.v) : cur.add(b.dataset.v); state[id] = fieldOf(id).options.filter((o) => cur.has(o)); clearErr(id); return changed(true); }
    if (b.dataset.tog1) { const id = b.dataset.tog1; state[id] = !state[id]; clearErr(id); return changed(true); }
    if (b.dataset.rm) { const id = b.dataset.rm; state[id] = (state[id] || []).filter((_, i) => i !== Number(b.dataset.i)); return changed(true); }
    if (b.dataset.today) { state[b.dataset.today] = todayISO(); clearErr(b.dataset.today); return changed(true); }
    if (b.dataset.now) { state[b.dataset.now] = nowHM(); clearErr(b.dataset.now); return changed(true); }
  });
  const clearErr = (id) => { const el = root.querySelector(`[data-q="${CSS.escape(id)}"]`); if (el) { el.classList.remove('has-err'); el.querySelector('.fm-err')?.setAttribute('hidden', ''); } };
  draw();
  return {
    values: state,
    // The answers to send: only questions that are showing
    answers() { const out = {}; for (const q of fields) if (q.kind !== 'heading' && shown(q, state, fields) && !empty(state[q.id])) out[q.id] = state[q.id]; return out; },
    check() {
      for (const q of fields) {
        if (q.kind === 'heading' || !q.required || !shown(q, state, fields) || !empty(state[q.id])) continue;
        const el = root.querySelector(`[data-q="${CSS.escape(q.id)}"]`);
        if (el) { el.classList.add('has-err'); const er = el.querySelector('.fm-err'); er.textContent = q.kind === 'declaration' ? 'Please tick to confirm' : 'Please answer this'; er.hidden = false; el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        return q;
      }
      return null;
    },
  };
}

// A photo made smaller on the device before sending (JPEG, so it can go in the PDF too)
export function shrink(file, max = 1600) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => { const k = Math.min(1, max / Math.max(img.width, img.height)); const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src); resolve(c.toDataURL('image/jpeg', 0.82)); };
    img.onerror = () => reject(new Error('That photo couldn’t be read'));
    img.src = URL.createObjectURL(file);
  });
}

// Reading answers back: label and answer, with photos (files: [{fieldId, url}])
export function answerWord(q, v) {
  if (empty(v) && q.kind !== 'number') return null;
  switch (q.kind) {
    case 'yesno': return v === 'yes' ? 'Yes' : 'No';
    case 'date': return dmy(v);
    case 'multi': return v.join(', ');
    case 'priority': return PRI_WORD[v] || v;
    case 'equipment': return v.name || null;
    case 'declaration': return 'Confirmed';
    case 'number': return v === '' || v == null ? null : `${q.unit === '$' ? '$' : ''}${v}${q.unit && q.unit !== '$' ? ' ' + q.unit : ''}`;
    default: return String(v);
  }
}
export function answersHtml(fields, answers, { files = [], stage = 'report', hideEmpty = true } = {}) {
  const qs = fields.filter((q) => q.stage === stage && shown(q, answers, fields));
  return `<dl class="fm-read">${qs.map((q) => {
    if (q.kind === 'heading') return q.tone ? '' : `<div class="fm-rhead">${esc(q.label)}</div>`;
    if (q.kind === 'photos') { const ph = files.filter((f) => f.fieldId === q.id); return ph.length ? `<div class="fm-r"><dt>${esc(q.label)}</dt><dd class="fm-rphotos">${ph.map((f) => `<a href="${esc(f.url)}" target="_blank" rel="noopener"><img src="${esc(f.url)}" alt="" loading="lazy"></a>`).join('')}</dd></div>` : ''; }
    const w = answerWord(q, answers[q.id]);
    if (!w && hideEmpty) return '';
    return `<div class="fm-r ${q.kind === 'longtext' ? 'long' : ''}"><dt>${esc(q.kind === 'declaration' ? 'Declaration' : q.label)}</dt><dd>${w ? esc(w) : '<span class="fm-none">Not answered</span>'}</dd></div>`;
  }).join('')}</dl>`;
}
