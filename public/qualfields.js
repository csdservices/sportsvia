// Which details a qualification asks for, and whether each is required, optional or not asked.
// Shared by the passport form, the server's checks and the Control Centre editor.
// SportsVIA can override these per qualification; anything not overridden follows the defaults below.
export const FIELDS = [
  ['number', 'Certificate or card number'],
  ['cardType', 'Card type: Paid (P) or Volunteer (V); NSW: type of clearance'],
  ['issueDate', 'Date obtained'],
  ['expiryDate', 'Expiry date'],
  ['provider', 'Training provider'],
];
export const MODES = ['required', 'optional', 'hidden'];

// What each qualification asked for before fields could be set (still the starting point)
export function defaultFields({ wwccState = null, expiryType = 'none', approvedProviders = null } = {}) {
  // SA: the outcome email gives the date it was issued; the check lasts 5 years from then
  if (wwccState === 'SA') return { number: 'required', cardType: 'required', issueDate: 'required', expiryDate: 'optional', provider: 'hidden' };
  if (wwccState) return { number: 'required', cardType: ['QLD', 'NSW', 'TAS', 'VIC'].includes(wwccState) ? 'required' : 'hidden', issueDate: 'hidden', expiryDate: 'required', provider: 'hidden' };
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

// How each state's Working with Children Check is described. QLD issues a Blue Card marked P or V;
// NSW issues no card at all: it's a digital check (Service NSW app), cleared for "paid and unpaid work"
// (number ends in E) or "unpaid work only" (ends in V). Stored the same way: card_type 'paid' / 'volunteer'.
export const PAID_WWCC = ['wwcc_paid', 'wwcc_paid_nsw', 'wwcc_paid_sa', 'wwcc_paid_tas', 'wwcc_paid_vic'];
// The state a WWCC qualification id belongs to (wwcc_paid = QLD)
export const wwccStateOf = (id) => (String(id || '').match(/_(nsw|vic|wa|sa|tas|act|nt)$/)?.[1] || (/^wwcc_/.test(id || '') ? 'qld' : '')).toUpperCase() || null;
export function wwccWords(state) {
  if (state === 'NSW') return {
    thing: 'check', number: 'Check number', placeholder: 'e.g. WWC0123456E', type: 'Type of clearance',
    paid: 'Paid and unpaid work', volunteer: 'Unpaid work only',
    optPaid: 'Valid for paid and unpaid work (number ends in E)', optVol: 'Unpaid work only (number ends in V)',
    choose: 'Please choose the type of clearance shown on your check',
    refuse: 'A check cleared for unpaid work only can’t be accepted for paid work. Upgrade it to paid and unpaid work with Service NSW, or add it as a volunteer check instead.',
    readFlag: 'This check looks like it’s for unpaid work only. A paid role needs a check valid for paid and unpaid work.',
    pending: 'I’ve applied and have an application (APP) number, but my check hasn’t cleared yet. I’ve attached the application email.',
    verifyUrl: 'https://wwccemployer.ocg.nsw.gov.au/Login', verifyLabel: 'Verify on the OCG employer site',
    verifyText: 'NSW employers must verify every check before the person starts.',
    pendingNote: 'Application (APP) number – check not yet cleared.',
  };
  if (state === 'VIC') return {
    thing: 'WWC card', number: 'Card no.', placeholder: 'e.g. 234567A-01', type: 'Type (on the card)',
    paid: 'Employee (E)', volunteer: 'Volunteer (V)', optPaid: 'EMPLOYEE (paid and volunteer work)', optVol: 'VOLUNTEER (volunteer work only)',
    choose: 'Please choose the type printed on your card: Employee or Volunteer',
    refuse: 'A Volunteer card can’t be accepted for paid work. Change to an Employee Check with Service Victoria.',
    readFlag: 'This looks like a Volunteer card. A paid role needs an Employee card.',
    pending: 'I’ve lodged my application and it’s being assessed. I’ve attached my application receipt.',
    pendingNote: 'Applied – Victorian application lodged and being assessed.',
    verifyUrl: 'https://service.vic.gov.au/services/working-with-children-check-status-checker/home', verifyLabel: 'Open the status checker',
    verifyText: 'Victorian organisations must check the status before the person starts (seeing the card isn’t enough), and confirm they’ve added your organisation in Service Victoria. Enter the first 8 characters of the card or application number and their surname.',
  };
  if (state === 'TAS') return {
    thing: 'RWVP card', number: 'Registration No.', placeholder: 'e.g. 060623279', type: 'Registration class (along the bottom of the card)',
    paid: 'Employee/Volunteer', volunteer: 'Volunteering', optPaid: 'EMPLOYEE/VOLUNTEER (paid and volunteer work)', optVol: 'VOLUNTEERING (volunteer work only)',
    choose: 'Please choose the class printed along the bottom of your card',
    refuse: 'A Volunteering registration can’t be accepted for paid work. Change your class to Employment/Volunteer through Service Tasmania.',
    readFlag: 'This looks like a Volunteering registration. A paid role needs an Employee/Volunteer registration.',
    pending: 'I’ve applied, named my organisation as my employer, and my registration is pending. I understand I must be supervised by someone with an RWVP at all times until it’s issued.',
    pendingNote: 'Applied – RWVP pending; must be supervised by an RWVP holder, with a risk management plan.',
    verifyUrl: 'https://www.justice.tas.gov.au/rwvp/check-a-registration', verifyLabel: 'Check on the RWVP checking tool',
    verifyText: 'Tasmanian employers must check registration with the checking tool or Employer Portal before the person starts: don’t accept the card itself as proof.',
  };
  if (state === 'SA') return {
    thing: 'outcome email', number: 'Screening Reference Number (SRN)', placeholder: 'e.g. 1162-5472', type: 'Applicant type',
    paid: 'Employee', volunteer: 'Volunteer', student: 'Tertiary student', optPaid: 'Employee (paid work)', optVol: 'Volunteer', optStudent: 'Tertiary student (also valid for paid work until it expires)',
    choose: 'Please choose your applicant type: employee, volunteer or tertiary student',
    refuse: 'A volunteer check can’t be accepted for paid work in SA. Upgrade it to an employee check in your Screening SA account.',
    readFlag: 'This looks like a volunteer check. A paid role needs an employee (or tertiary student) check.',
    pending: '', verifyUrl: 'https://organisation.workerscreening.sa.gov.au', verifyLabel: 'Open the Screening SA organisation portal',
    verifyText: 'SA organisations must verify every check in the organisation portal before the person starts: sighting the outcome email isn’t enough. Upload the Certificate of Interrogation on the Working with Children page, and register an interest.',
  };
  if (state === 'WA') return {
    thing: 'WWC Card', number: 'Notice number', placeholder: 'e.g. 123456', type: 'Card type',
    paid: 'Paid', volunteer: 'Volunteer', optPaid: 'Paid', optVol: 'Volunteer', choose: '', refuse: '', readFlag: '',
    pending: 'I’ve applied and have my Australia Post (or online) receipt, but my card hasn’t arrived yet. I’ve attached the receipt.',
    pendingNote: 'Applied – WA application receipt, card not yet received.',
  };
  if (state === 'NT') return {
    thing: 'Ochre Card', number: 'Notice number', placeholder: 'e.g. 133429', type: 'Card type',
    paid: 'Paid', volunteer: 'Volunteer', optPaid: 'Paid', optVol: 'Volunteer', choose: '', refuse: '', readFlag: '',
    pending: 'I’ve applied, and my organisation has a short-term exemption from SAFE NT so I can start before my card arrives. I’ve attached my SAFE NT receipt.',
    pendingNote: 'Applied – SAFE NT short-term exemption, card not yet received.',
    verifyUrl: 'https://service.nt.gov.au/services/work-employment/working-with-children-clearance/check-validity', verifyLabel: 'Check validity on Territory Services',
    verifyText: 'NT organisations must make sure the clearance is valid before the person starts. The checker needs their name and notice number (or date of birth).',
  };
  if (state === 'ACT') return {
    thing: 'WWVP card', number: 'Registration number', placeholder: 'e.g. 75776552', type: 'Card type',
    paid: 'Paid (P)', volunteer: 'Volunteer (V)', optPaid: 'Paid', optVol: 'Volunteer', choose: '', refuse: '', readFlag: '',
    pending: 'I’ve applied but my registration hasn’t been issued yet, and my organisation has agreed I can start. I’ve attached my application receipt.',
    verifyEmail: 'wwvp@act.gov.au', pendingNote: 'Applied – registration not yet issued; organisation agreed they can start.',
  };
  return {
    thing: 'card', number: 'Card number', placeholder: state === 'QLD' ? 'e.g. 1234567/1' : '', type: 'Card type',
    paid: 'Paid (P)', volunteer: 'Volunteer (V)', optPaid: 'Paid: P on the card', optVol: 'Volunteer: V on the card',
    // Queensland exemption card (E): "a blue card by another name", only for registered teachers and sworn police officers; covers paid and volunteer work
    ...(state === 'QLD' || !state ? { exemption: 'Exemption card (E)', optExemption: 'Exemption card: E on the card (registered teachers and police officers)' } : {}),
    choose: 'Please choose whether your card is Paid (P), Volunteer (V) or an Exemption card (E)',
    refuse: 'A Volunteer (V) Blue Card can’t be accepted for paid work. You need a Paid (P) Blue Card. You can add this one as a Volunteer Blue Card instead.',
    readFlag: 'This looks like a Volunteer (V) card. A paid role needs a Paid (P) card.',
    pending: 'I have an approval email, but my card hasn’t arrived yet. I’ve attached the email.',
  };
}
// NSW check numbers end in E (paid and unpaid work) or V (unpaid only); APP numbers have no letter yet
export function nswClearanceFromNumber(n) {
  const m = String(n || '').toUpperCase().replace(/\s/g, '').match(/^WWC\d{5,}([EV])$/);
  return m ? (m[1] === 'E' ? 'paid' : 'volunteer') : null;
}

// ACT WWVP registration numbers are digits only (8 on current cards)
// WA WWC Card and NT Ochre Card notice numbers are digits (e.g. 123 456, 133429)
export const ntNoticeOk = (n) => /^\d{4,8}$/.test(String(n || '').replace(/\s/g, ''));
// SA Screening Reference Number: 8 digits, often written SRN 1162-5472
export const saSrn = (n) => { const d = String(n || '').toUpperCase().replace(/^\s*SRN\s*/, '').replace(/[\s-]/g, ''); return /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4)}` : null; };
// Tasmanian RWVP registration numbers are digits (e.g. 060623279; keep the leading zero)
export const tasRegOk = (n) => /^\d{6,10}$/.test(String(n || '').replace(/\s/g, ''));
// Victorian card numbers: digits, a letter, then a two-digit issue number (e.g. 234567A-01)
export const vicCardOk = (n) => /^\d{6,8}[A-Z](-?\d{2})?$/i.test(String(n || '').replace(/\s/g, ''));
export const actRegistrationOk = (n) => /^\d{6,10}$/.test(String(n || '').replace(/\s/g, ''));

// ACT WWVP registration types (printed at the top of the card, e.g. "General registration")
export const ACT_REG_TYPES = [
  ['general', 'General registration'],
  ['role_based', 'Role-based registration (restricted to stated activities with a stated employer)'],
  ['conditional', 'Conditional registration (has conditions)'],
];
export const actRegWord = (t) => ({ general: 'General', role_based: 'Role-based', conditional: 'Conditional' })[t] || null;
