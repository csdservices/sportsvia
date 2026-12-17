// Which details a qualification asks for, and whether each is required, optional or not asked.
// Shared by the passport form, the server's checks and the Control Centre editor.
// SportsVIA can override these per qualification; anything not overridden follows the defaults below.
export const FIELDS = [
  ['number', 'Certificate or card number'],
  ['cardType', 'Card type: Paid (P) or Volunteer (V)'],
  ['issueDate', 'Date obtained'],
  ['expiryDate', 'Expiry date'],
  ['provider', 'Training provider'],
];
export const MODES = ['required', 'optional', 'hidden'];

// What each qualification asked for before fields could be set (still the starting point)
export function defaultFields({ wwccState = null, expiryType = 'none', approvedProviders = null } = {}) {
  if (wwccState) return { number: 'required', cardType: wwccState === 'QLD' ? 'required' : 'hidden', issueDate: 'hidden', expiryDate: 'required', provider: 'hidden' };
  return {
    number: 'optional', cardType: 'hidden', issueDate: 'required',
    expiryDate: ['years_from_issue', 'annual_update', 'org_managed_annual'].includes(expiryType) ? 'optional' : 'hidden',
    provider: approvedProviders && approvedProviders.length ? 'required' : 'optional',
  };
}
export function effectiveFields(t, stored) {
  const out = defaultFields(t);
  for (const [k] of FIELDS) if (stored && MODES.includes(stored[k])) out[k] = stored[k];
  return out;
}
// Settings that would leave SportsVIA unable to work out when it expires. Returns a message, or null.
export function fieldsProblem(fields, expiryType) {
  if (expiryType !== 'none' && fields.issueDate === 'hidden' && fields.expiryDate === 'hidden') return 'Ask for the date obtained or the expiry date, so SportsVIA can work out when it expires';
  if (expiryType !== 'none' && fields.issueDate !== 'required' && fields.expiryDate !== 'required') return 'Make the date obtained or the expiry date required, so SportsVIA can work out when it expires';
  return null;
}
