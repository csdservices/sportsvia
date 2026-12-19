// Reads a certificate or card photo (or a PDF certificate) with an automated assistant
// (Cloudflare Workers AI). It suggests the details to fill in and flags anything that looks
// wrong. A person always makes the final decision: staff check the details before
// submitting, and a SportsVIA reviewer verifies the record.
// Llama 4 Scout reads text in photos far better than Llama 3.2 Vision; 3.2 is kept as a fallback.
export const READER_MODELS = ['@cf/meta/llama-4-scout-17b-16e-instruct', '@cf/meta/llama-3.2-11b-vision-instruct'];
export const READER_MODEL = READER_MODELS[0];
export const READS_PER_DAY = 25;

const PROMPT = `You are reading a photo of an Australian sport, first aid or working-with-children qualification (a certificate, licence or card).
Reply with JSON only, no other text, using exactly these keys:
{"holder_name": string|null, "qualification": string|null, "number": string|null, "issued": "YYYY-MM-DD"|null, "expires": "YYYY-MM-DD"|null, "provider": string|null, "card_type": "paid"|"volunteer"|"exemption"|null, "registration_type": "general"|"role_based"|"conditional"|null, "readable": true|false}
- holder_name: the person the qualification belongs to
- qualification: the qualification or card title as printed
- number: the card, licence, certificate or statement number
- issued / expires: dates as YYYY-MM-DD (Australian dates are day/month/year)
- provider: the organisation that issued it
- card_type: for a Queensland Blue Card (Working with Children card), the large letter printed on it: P = "paid", V = "volunteer"; a Queensland "Positive Exemption card" with a large E = "exemption"; null if there is no such letter
- card_type also for a NSW Working with Children Check (a digital check, no card): "Valid for paid and unpaid work" = "paid"; "unpaid work only" or volunteer = "volunteer". If unclear, the check number's last letter: E = "paid", V = "volunteer"
- registration_type: only for an ACT Working with Vulnerable People card, from its heading: "General registration" = "general", "Role-based" = "role_based", "Conditional" = "conditional"; otherwise null
- card_type also for a South Australian Working with Children Check outcome email or certificate: Applicant type "Employee" = "paid", "Volunteer" = "volunteer"; a tertiary or secondary student = null
- number for a South Australian check: the Screening Reference Number, written like "SRN 1162-5472" (Unique Id)
- card_type also for a Tasmanian Working with Vulnerable People card: the class along the bottom: "EMPLOYEE/VOLUNTEER" = "paid", "VOLUNTEERING" = "volunteer"
- card_type also for a Victorian Working with Children Check card: TYPE "EMPLOYEE" = "paid", "VOLUNTEER" = "volunteer"
- readable: false if the photo is too blurry or isn't a qualification
Use null for anything you can't see. Never guess.`;

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
// Models sometimes give Australian dates (30/06/2025 or 30-06-2025) despite being asked for YYYY-MM-DD
export function toIsoDate(v) {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (isDate(t)) return t;
  // 20-Aug-2029, 20 August 2029 (Queensland Blue Cards and many certificates)
  const named = t.match(/^(\d{1,2})[\s/.-]+([A-Za-z]{3,9})[\s/.,-]+(\d{4})$/);
  if (named) {
    const mon = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(named[2].slice(0, 3).toLowerCase());
    if (mon >= 0) { const iso = `${named[3]}-${String(mon + 1).padStart(2, '0')}-${named[1].padStart(2, '0')}`; return isDate(iso) ? iso : null; }
  }
  const m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (!m) return null;
  const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return isDate(iso) && Number(m[2]) <= 12 ? iso : null;
}
const clean = (v, n = 120) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);

// Pulls the first {...} out of the model's reply
export function parseReply(text) {
  let j = text && typeof text === 'object' ? text : null;
  if (!j) {
    const m = String(text || '').replace(/```(?:json)?/g, '').match(/\{[\s\S]*\}/);
    if (!m) return null;
    try { j = JSON.parse(m[0]); } catch { return null; }
  }
  try {
    return {
      holderName: clean(j.holder_name, 100), qualification: clean(j.qualification), number: clean(j.number, 60),
      issued: toIsoDate(j.issued), expires: toIsoDate(j.expires),
      provider: clean(j.provider), cardType: ['paid', 'volunteer', 'exemption'].includes(String(j.card_type || '').toLowerCase()) ? String(j.card_type).toLowerCase() : null,
      registrationType: ['general', 'role_based', 'conditional'].includes(String(j.registration_type || '').toLowerCase()) ? String(j.registration_type).toLowerCase() : null, readable: j.readable !== false,
    };
  } catch { return null; }
}

const words = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z\s'-]/g, ' ').split(/[\s'-]+/).filter((w) => w.length > 1);

// Things a reviewer should look at
export function flagsFor(fields, { person, today }) {
  const flags = [];
  if (!fields.readable) flags.push({ code: 'unreadable', text: 'The photo was hard to read' });
  if (fields.holderName) {
    const onCard = new Set(words(fields.holderName));
    const family = words(person.family_name);
    if (family.length && !family.some((w) => onCard.has(w))) flags.push({ code: 'name', text: `Name on the card (${fields.holderName}) doesn’t match ${person.given_name} ${person.family_name}` });
  }
  if (fields.expires && fields.expires < today) flags.push({ code: 'expired', text: `The card shows it expired on ${fields.expires.split('-').reverse().join('/')}` });
  if (fields.issued && fields.expires && fields.issued > fields.expires) flags.push({ code: 'dates', text: 'The issue date is after the expiry date' });
  return flags;
}

// Runs one model, accepting its licence the first time if the account hasn't yet
async function runModel(env, model, input) {
  try { return await env.AI.run(model, input); }
  catch (e) {
    if (!/agree|licen[cs]e/i.test(String(e.message || e))) throw e;
    await env.AI.run(model, { prompt: 'agree' });
    return env.AI.run(model, input);
  }
}
const replyOf = (out) => out?.response ?? out?.result?.response ?? out?.choices?.[0]?.message?.content ?? '';

// Returns { fields, model } or throws with what went wrong (kept for SportsVIA to see)
export async function readCertificate(env, bytes, contentType) {
  if (!env.AI) return null;
  let text = null;
  // A PDF certificate: turn it into text first (works for PDFs with real text, not scans)
  if (contentType === 'application/pdf') {
    if (typeof env.AI.toMarkdown !== 'function') return null;
    const res = await env.AI.toMarkdown([{ name: 'certificate.pdf', blob: new Blob([bytes], { type: 'application/pdf' }) }]);
    text = String((Array.isArray(res) ? res[0] : res)?.data || '').slice(0, 12000);
    if (text.replace(/\s/g, '').length < 20) return { fields: null, model: 'toMarkdown' };
  }
  const image = text ? null : `data:${contentType};base64,${toBase64(bytes)}`;
  const errors = [];
  for (const model of READER_MODELS) {
    const input = text
      ? { messages: [{ role: 'system', content: PROMPT }, { role: 'user', content: `Here is the text of the certificate:\n\n${text}` }], max_tokens: 400, temperature: 0 }
      : model.includes('llama-4')
        ? { messages: [{ role: 'system', content: PROMPT }, { role: 'user', content: [{ type: 'text', text: 'Read this document and reply with the JSON.' }, { type: 'image_url', image_url: { url: image } }] }], max_tokens: 400, temperature: 0 }
        : { messages: [{ role: 'user', content: PROMPT }], image, max_tokens: 400, temperature: 0 };
    try {
      const fields = parseReply(replyOf(await runModel(env, model, input)));
      if (fields) return { fields, model };
      errors.push(`${model}: reply wasn’t JSON`);
    } catch (e) { errors.push(`${model}: ${String(e.message || e).slice(0, 200)}`); }
    if (text) break; // text-only: the first model is enough
  }
  // Every model answered but none could read it: an unreadable photo, not a fault
  if (errors.every((e) => e.endsWith('reply wasn’t JSON'))) return { fields: null, model: READER_MODELS[0] };
  const err = new Error(errors.join(' | '));
  err.readerErrors = errors;
  throw err;
}

// Compares what was read with what the person entered (stored with the record for reviewers)
export function compareWithEntered(read, entered) {
  const diffs = [];
  const norm = (s) => String(s || '').replace(/[\s/-]/g, '').toLowerCase();
  if (read.number && entered.licenceNumber && norm(read.number) !== norm(entered.licenceNumber)) diffs.push(`Number entered (${entered.licenceNumber}) differs from the card (${read.number})`);
  if (read.expires && entered.expiryDate && read.expires !== entered.expiryDate) diffs.push(`Expiry entered (${entered.expiryDate}) differs from the card (${read.expires})`);
  if (read.issued && entered.issueDate && read.issued !== entered.issueDate) diffs.push(`Issue date entered (${entered.issueDate}) differs from the card (${read.issued})`);
  if (read.cardType && entered.cardType && read.cardType !== entered.cardType) diffs.push(`Card type entered (${entered.cardType}) differs from the card (${read.cardType})`);
  return diffs;
}
