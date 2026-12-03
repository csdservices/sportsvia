// Reads a certificate or card photo with an automated assistant (Cloudflare Workers AI,
// Llama 3.2 Vision). It suggests the details to fill in and flags anything that looks
// wrong. A person always makes the final decision: staff check the details before
// submitting, and a SportsVIA reviewer verifies the record.
export const READER_MODEL = '@cf/meta/llama-3.2-11b-vision-instruct';
export const READS_PER_DAY = 25;

const PROMPT = `You are reading a photo of an Australian sport, first aid or working-with-children qualification (a certificate, licence or card).
Reply with JSON only, no other text, using exactly these keys:
{"holder_name": string|null, "qualification": string|null, "number": string|null, "issued": "YYYY-MM-DD"|null, "expires": "YYYY-MM-DD"|null, "provider": string|null, "readable": true|false}
- holder_name: the person the qualification belongs to
- qualification: the qualification or card title as printed
- number: the card, licence, certificate or statement number
- issued / expires: dates as YYYY-MM-DD (Australian dates are day/month/year)
- provider: the organisation that issued it
- readable: false if the photo is too blurry or isn't a qualification
Use null for anything you can't see. Never guess.`;

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const clean = (v, n = 120) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);

// Pulls the first {...} out of the model's reply
export function parseReply(text) {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    return {
      holderName: clean(j.holder_name, 100), qualification: clean(j.qualification), number: clean(j.number, 60),
      issued: isDate(j.issued) ? j.issued : null, expires: isDate(j.expires) ? j.expires : null,
      provider: clean(j.provider), readable: j.readable !== false,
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

export async function readCertificate(env, bytes, contentType) {
  if (!env.AI) return null;
  const image = `data:${contentType};base64,${toBase64(bytes)}`;
  const ask = () => env.AI.run(READER_MODEL, { messages: [{ role: 'user', content: PROMPT }], image, max_tokens: 300, temperature: 0 });
  let out;
  try { out = await ask(); }
  catch (e) {
    // The first use of this model needs Meta's licence accepted once for the account
    if (!/agree|licen[cs]e/i.test(String(e.message || e))) throw e;
    await env.AI.run(READER_MODEL, { prompt: 'agree' });
    out = await ask();
  }
  return parseReply(out?.response ?? out?.result?.response ?? '');
}

// Compares what was read with what the person entered (stored with the record for reviewers)
export function compareWithEntered(read, entered) {
  const diffs = [];
  const norm = (s) => String(s || '').replace(/[\s/-]/g, '').toLowerCase();
  if (read.number && entered.licenceNumber && norm(read.number) !== norm(entered.licenceNumber)) diffs.push(`Number entered (${entered.licenceNumber}) differs from the card (${read.number})`);
  if (read.expires && entered.expiryDate && read.expires !== entered.expiryDate) diffs.push(`Expiry entered (${entered.expiryDate}) differs from the card (${read.expires})`);
  if (read.issued && entered.issueDate && read.issued !== entered.issueDate) diffs.push(`Issue date entered (${entered.issueDate}) differs from the card (${read.issued})`);
  return diffs;
}
