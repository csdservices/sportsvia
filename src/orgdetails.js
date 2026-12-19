// About an organisation: industry, contact details, size, how they heard about us.
// Asked when a free trial starts; owners and admins can change them on the Organisation page.
import { HttpError } from './util.js';

export const INDUSTRIES = [
  'Swim school or aquatic centre', 'Community sports club', 'State or national sporting organisation', 'Regional association or league',
  'Gym, fitness or health club', 'Coaching provider or academy', 'Dance, gymnastics or martial arts', 'School or education provider',
  'Council or facility operator', 'Outdoor recreation or camps', 'Childcare, OSHC or vacation care', 'Other',
];
export const TEAM_SIZES = ['Under 20', '20–100', '100–500', 'Over 500'];
export const HEARD_FROM = ['A staff member or volunteer', 'Another organisation', 'Search engine', 'Social media', 'Event or conference', 'A sporting body or council', 'Other'];
export const STATES = ['QLD', 'NSW', 'VIC', 'ACT', 'SA', 'WA', 'TAS', 'NT', 'CX', 'CC', 'JBT', 'NF'];
export const detailLists = () => ({ industries: INDUSTRIES, teamSizes: TEAM_SIZES, heardFrom: HEARD_FROM, states: STATES });

// Australian phone numbers: landlines and mobiles, with or without +61
export function cleanPhone(v) {
  const raw = String(v || '').trim();
  let d = raw.replace(/[\s().-]/g, '');
  if (d.startsWith('+61')) d = '0' + d.slice(3);
  else if (/^61\d{9}$/.test(d)) d = '0' + d.slice(2);
  if (/^(13|18)\d{4}$/.test(d) || /^1[38]00\d{6}$/.test(d)) return d;
  if (!/^0[2-478]\d{8}$/.test(d)) return null;
  return d.startsWith('04') ? `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}` : `(${d.slice(0, 2)}) ${d.slice(2, 6)} ${d.slice(6)}`;
}
const okEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

// Checks the details; `required` for a new trial, otherwise only what's sent is changed
export function cleanOrgDetails(b, { required = false } = {}) {
  const out = {};
  if (required || b.industry !== undefined) {
    if (!INDUSTRIES.includes(b.industry)) throw new HttpError(400, 'Choose your industry from the list');
    out.industry = b.industry;
  }
  if (required || b.contactEmail !== undefined) {
    const e = String(b.contactEmail || '').trim().toLowerCase().slice(0, 160);
    if (!okEmail(e)) throw new HttpError(400, 'Enter a contact email, like office@yourclub.com.au');
    out.contact_email = e;
  }
  if (required || b.contactPhone !== undefined) {
    const ph = cleanPhone(b.contactPhone);
    if (!ph) throw new HttpError(400, 'Enter a contact number, like 07 3123 4567 or 0412 345 678');
    out.contact_phone = ph;
  }
  if (b.teamSize !== undefined && b.teamSize !== '') {
    if (!TEAM_SIZES.includes(b.teamSize)) throw new HttpError(400, 'Choose how many people from the list');
    out.team_size = b.teamSize;
  } else if (required) throw new HttpError(400, 'Choose roughly how many staff and volunteers you have');
  if (required || b.state !== undefined) {
    if (!STATES.includes(b.state)) throw new HttpError(400, 'Choose your state or territory');
    out.address_state = b.state;
  }
  if (b.heardFrom) { if (HEARD_FROM.includes(b.heardFrom)) out.heard_from = b.heardFrom; }
  return out;
}
export const detailsOut = (o) => ({ industry: o.industry || null, contactEmail: o.contact_email || null, contactPhone: o.contact_phone || null, teamSize: o.team_size || null, heardFrom: o.heard_from || null });
