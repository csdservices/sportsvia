// Minimal PDF writer for reports. No dependencies; runs in Cloudflare Workers.
// Supports: text (Helvetica / Helvetica-Bold), lines, filled boxes, JPEG
// images, and embedded file attachments (for evidence that isn't a photo).
// Coordinates are in points from the TOP-LEFT of an A4 page.

export const A4 = { w: 595.28, h: 841.89 };

// Helvetica character widths (1/1000 em) for ASCII 32–126
const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];

// Characters outside Latin-1 that WinAnsi encoding has
const WIN = { '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '…': 0x85, '€': 0x80 };

function winAnsi(str) {
  let out = '';
  for (const ch of String(str ?? '')) {
    const c = ch.codePointAt(0);
    if (WIN[ch]) out += String.fromCharCode(WIN[ch]);
    else if (c >= 32 && c <= 255 && !(c >= 127 && c < 160)) out += ch;
    else if (ch === '✓') out += 'Yes';
    else out += '?';
  }
  return out;
}

export function textWidth(str, size, bold = false) {
  let w = 0;
  for (const ch of winAnsi(str)) {
    const c = ch.charCodeAt(0);
    w += c >= 32 && c <= 126 ? HELV[c - 32] : 556;
  }
  return (w / 1000) * size * (bold ? 1.07 : 1);
}

// Shortens text with "…" so it fits in maxWidth
export function fit(str, size, maxWidth, bold = false) {
  str = String(str ?? '');
  if (textWidth(str, size, bold) <= maxWidth) return str;
  while (str.length > 1 && textWidth(str + '…', size, bold) > maxWidth) str = str.slice(0, -1);
  return str + '…';
}

// Splits text into lines no wider than maxWidth
export function wrap(str, size, maxWidth, bold = false) {
  const lines = [];
  let line = '';
  for (const word of String(str ?? '').split(/\s+/)) {
    const test = line ? line + ' ' + word : word;
    if (textWidth(test, size, bold) <= maxWidth || !line) line = test;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines.map((l) => fit(l, size, maxWidth, bold));
}

const esc = (s) => winAnsi(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
// Text strings outside page content (title, file names) use UTF-16
const u16 = (s) => '<FEFF' + [...String(s ?? '')].map((ch) => { const c = ch.codePointAt(0); return c > 0xffff ? '003F' : c.toString(16).padStart(4, '0'); }).join('').toUpperCase() + '>';
const num = (n) => (Math.round(n * 100) / 100).toString();
const rgb = (hex) => {
  const v = parseInt(hex.replace('#', ''), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((x) => num(x / 255)).join(' ');
};

// Reads width, height and colour channels from a JPEG header
export function jpegInfo(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const marker = b[i + 1];
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0xff) { i += marker === 0xff ? 1 : 2; continue; }
    const len = (b[i + 2] << 8) | b[i + 3];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8], components: b[i + 9] };
    }
    i += 2 + len;
  }
  return null;
}

class Page {
  constructor(doc) { this.doc = doc; this.ops = []; this.images = new Set(); }
  text(x, y, str, { size = 10, bold = false, color = '#13201a' } = {}) {
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${num(size)} Tf ${rgb(color)} rg ${num(x)} ${num(A4.h - y)} Td (${esc(str)}) Tj ET`);
    return this;
  }
  rect(x, y, w, h, { fill, stroke, width = 0.5 } = {}) {
    const parts = [];
    if (fill) parts.push(`${rgb(fill)} rg`);
    if (stroke) parts.push(`${rgb(stroke)} RG ${num(width)} w`);
    parts.push(`${num(x)} ${num(A4.h - y - h)} ${num(w)} ${num(h)} re ${fill && stroke ? 'B' : fill ? 'f' : 'S'}`);
    this.ops.push(parts.join(' '));
    return this;
  }
  line(x1, y1, x2, y2, { color = '#d5ddd7', width = 0.5 } = {}) {
    this.ops.push(`${rgb(color)} RG ${num(width)} w ${num(x1)} ${num(A4.h - y1)} m ${num(x2)} ${num(A4.h - y2)} l S`);
    return this;
  }
  circle(cx, cy, r, color) {
    const k = 0.5523 * r, y = A4.h - cy;
    this.ops.push(`${rgb(color)} rg ${num(cx + r)} ${num(y)} m ${num(cx + r)} ${num(y + k)} ${num(cx + k)} ${num(y + r)} ${num(cx)} ${num(y + r)} c ` +
      `${num(cx - k)} ${num(y + r)} ${num(cx - r)} ${num(y + k)} ${num(cx - r)} ${num(y)} c ${num(cx - r)} ${num(y - k)} ${num(cx - k)} ${num(y - r)} ${num(cx)} ${num(y - r)} c ` +
      `${num(cx + k)} ${num(y - r)} ${num(cx + r)} ${num(y - k)} ${num(cx + r)} ${num(y)} c f`);
    return this;
  }
  // A line through several points, with rounded ends and corners (ticks, crosses)
  path(points, { color = '#13201a', width = 1, close = false } = {}) {
    const [first, ...rest] = points;
    this.ops.push(`1 J 1 j ${rgb(color)} RG ${num(width)} w ${num(first[0])} ${num(A4.h - first[1])} m ${rest.map(([x, y]) => `${num(x)} ${num(A4.h - y)} l`).join(' ')} ${close ? 'h ' : ''}S 0 J 0 j`);
    return this;
  }
  // A rectangle with rounded corners
  roundRect(x, y, w, h, r, { fill, stroke, width = 0.75 } = {}) {
    r = Math.min(r, w / 2, h / 2);
    const k = 0.5523 * r, X = x, Y = A4.h - y - h, R = x + w, T = A4.h - y;
    const d = `${num(X + r)} ${num(Y)} m ${num(R - r)} ${num(Y)} l ${num(R - r + k)} ${num(Y)} ${num(R)} ${num(Y + r - k)} ${num(R)} ${num(Y + r)} c ` +
      `${num(R)} ${num(T - r)} l ${num(R)} ${num(T - r + k)} ${num(R - r + k)} ${num(T)} ${num(R - r)} ${num(T)} c ${num(X + r)} ${num(T)} l ` +
      `${num(X + r - k)} ${num(T)} ${num(X)} ${num(T - r + k)} ${num(X)} ${num(T - r)} c ${num(X)} ${num(Y + r)} l ${num(X)} ${num(Y + r - k)} ${num(X + r - k)} ${num(Y)} ${num(X + r)} ${num(Y)} c h`;
    const parts = [];
    if (fill) parts.push(`${rgb(fill)} rg`);
    if (stroke) parts.push(`${rgb(stroke)} RG ${num(width)} w`);
    this.ops.push(`${parts.join(' ')} ${d} ${fill && stroke ? 'B' : fill ? 'f' : 'S'}`);
    return this;
  }
  // Draws a JPEG scaled to fit inside the box, centred. Returns false if not a usable JPEG.
  image(id, x, y, boxW, boxH) {
    const img = this.doc.imgs.get(id);
    if (!img) return false;
    const scale = Math.min(boxW / img.width, boxH / img.height);
    const w = img.width * scale, h = img.height * scale;
    const ix = x + (boxW - w) / 2, iy = y + (boxH - h) / 2;
    this.images.add(id);
    this.ops.push(`q ${num(w)} 0 0 ${num(h)} ${num(ix)} ${num(A4.h - iy - h)} cm /${id} Do Q`);
    return { x: ix, y: iy, w, h };
  }
}

export class PDFDoc {
  constructor({ title = 'Report', author = 'SportsVIA' } = {}) {
    this.title = title; this.author = author;
    this.pages = []; this.imgs = new Map(); this.files = [];
  }
  addPage() { const p = new Page(this); this.pages.push(p); return p; }
  // Registers a JPEG; returns an id for page.image(), or null if not a JPEG we can embed
  addJpeg(bytes) {
    const b = new Uint8Array(bytes);
    const info = jpegInfo(b);
    if (!info || ![1, 3].includes(info.components)) return null;
    const id = 'Im' + (this.imgs.size + 1);
    this.imgs.set(id, { ...info, bytes: b });
    return id;
  }
  // Embeds any file as an attachment (shown in the reader's attachments panel)
  attach(name, bytes, mime, description) { this.files.push({ name, bytes: new Uint8Array(bytes), mime, description }); }

  async toBytes() {
    const objs = []; // index = object number - 1
    const reserve = () => { objs.push(null); return objs.length; };
    const set = (n, v) => { objs[n - 1] = v; };
    const deflate = async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());

    const catalog = reserve(), pagesObj = reserve(), f1 = reserve(), f2 = reserve(), info = reserve();
    set(f1, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    set(f2, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    set(info, `<< /Title ${u16(this.title)} /Author ${u16(this.author)} /Producer (SportsVIA) /CreationDate (D:${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z) >>`);

    const imgNum = {};
    for (const [id, img] of this.imgs) {
      const n = reserve();
      imgNum[id] = n;
      set(n, { dict: `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /${img.components === 1 ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>`, data: img.bytes });
    }
    const kids = [];
    for (const p of this.pages) {
      const content = await deflate(latin1(p.ops.join('\n')));
      const cn = reserve(); set(cn, { dict: `<< /Length ${content.length} /Filter /FlateDecode >>`, data: content });
      const xo = [...p.images].map((id) => `/${id} ${imgNum[id]} 0 R`).join(' ');
      const pn = reserve();
      set(pn, `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${A4.w} ${A4.h}] /Contents ${cn} 0 R /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >>${xo ? ` /XObject << ${xo} >>` : ''} >> >>`);
      kids.push(pn);
    }
    set(pagesObj, `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`);

    let names = '';
    if (this.files.length) {
      const entries = [];
      for (const f of this.files) {
        const data = await deflate(f.bytes);
        const ef = reserve();
        set(ef, { dict: `<< /Type /EmbeddedFile /Subtype /${f.mime.replace('/', '#2F')} /Filter /FlateDecode /Length ${data.length} /Params << /Size ${f.bytes.length} >> >>`, data });
        const fs = reserve();
        set(fs, `<< /Type /Filespec /F (${esc(f.name)}) /UF ${u16(f.name)} /Desc ${u16(f.description || f.name)} /EF << /F ${ef} 0 R >> >>`);
        entries.push([f.name, fs]);
      }
      entries.sort((a, b) => (a[0] < b[0] ? -1 : 1));
      names = ` /Names << /EmbeddedFiles << /Names [${entries.map(([n, r]) => `${u16(n)} ${r} 0 R`).join(' ')}] >> >>`;
    }
    set(catalog, `<< /Type /Catalog /Pages ${pagesObj} 0 R${names} >>`);

    // Serialise
    const chunks = [latin1('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n')];
    let offset = chunks[0].length;
    const offsets = [];
    objs.forEach((o, i) => {
      offsets.push(offset);
      const head = latin1(`${i + 1} 0 obj\n`);
      const body = typeof o === 'string' ? [latin1(o + '\nendobj\n')] : [latin1(o.dict + '\nstream\n'), o.data, latin1('\nendstream\nendobj\n')];
      for (const c of [head, ...body]) { chunks.push(c); offset += c.length; }
    });
    const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}` +
      `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${offset}\n%%EOF\n`;
    chunks.push(latin1(xref));
    const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let p = 0;
    for (const c of chunks) { out.set(c, p); p += c.length; }
    return out;
  }
}

function latin1(str) {
  const b = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) b[i] = str.charCodeAt(i) & 0xff;
  return b;
}
