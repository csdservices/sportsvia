// What each state's Working with Children Check asks of staff and organisations, for the passport and portal.
// Kept in plain words and checked against each state's official pages (December 2026). No fees or fines.
//   renewFrom  = days before expiry that renewal opens (only where the state says; null = no set window)
//   firstShift = what the person does before their first shift
//   duties     = what the organisation must do (shown in "Your obligations")
//   leaving    = what the organisation does when someone leaves
export const WWCC_STATES = {
  QLD: {
    name: 'Queensland', check: 'Blue card', renewFrom: 112, renewWords: 'from 16 weeks before it expires',
    renewUrl: 'https://www.qld.gov.au/law/laws-regulated-industries-and-accountability/queensland-laws-and-regulations/regulated-industries-and-licensing/blue-card/existing/renew',
    firstShift: ['Your blue card must be valid before your first shift: you can’t start while you wait.', 'Give your organisation your card number so they can check it and link you.'],
    duties: ['Check the card is valid and confirm the person’s identity before they start.', 'Link them in the Blue Card Services Organisation Portal, and delink them when they leave.', 'Keep an employee register (name, date of birth, card number, expiry) and a list of anyone relying on an exemption.', 'Meet Queensland’s Child Safe Standards and the Reportable Conduct Scheme.'],
    leaving: ['Delink them in the Blue Card Services Organisation Portal.'],
    link: ['Blue Card Services', 'https://www.qld.gov.au/jobs/blue-card/system/rights-and-obligations/organisations'],
  },
  NSW: {
    name: 'New South Wales', check: 'Working with Children Check (digital)', renewFrom: null,
    renewUrl: 'https://www.service.nsw.gov.au/transaction/renew-working-children-check-wwcc',
    firstShift: ['Give your organisation your WWC number (or APP number while you’re applying). They must verify it before you start.', 'Paid work needs a check valid for paid and unpaid work (number ends in E).'],
    duties: ['Register as an employer with the Office of the Children’s Guardian.', 'Verify every person’s check on the OCG employer site before they start; this also links them to you.', 'Make sure paid workers hold a check that ends in E.', 'Keep a record of who you verified and when.'],
    leaving: [],
    link: ['OCG employer site', 'https://wwccemployer.ocg.nsw.gov.au/Login'],
  },
  VIC: {
    name: 'Victoria', check: 'Working with Children Check', renewFrom: null,
    renewUrl: 'https://www.vic.gov.au/working-with-children-check',
    firstShift: ['Your organisation checks your status before you start: they can’t rely on seeing your card.', 'Add your organisation to your check in Service Victoria within 21 days of starting.'],
    duties: ['Check each person’s status on the Service Victoria status checker before they start, and that they’ve added your organisation.', 'Record every worker (within 7 days) and volunteer (within 21 days) in WWC Connect.', 'Keep their card or application number, expiry and type (E or V).'],
    leaving: [],
    link: ['Status checker', 'https://service.vic.gov.au/services/working-with-children-check-status-checker/home'],
  },
  WA: {
    name: 'Western Australia', check: 'Working with Children Check', renewFrom: 90, renewWords: 'up to 3 months before it expires',
    renewUrl: 'https://www.wa.gov.au/organisation/department-of-communities/working-children-check-application-and-renewal-process',
    firstShift: ['Ask your organisation to sign your application form, then lodge it at Australia Post.', 'Keep your Australia Post receipt: in most cases it lets you start while your application is assessed.'],
    duties: ['Sign the person’s application form, and sight their receipt or card before they start.', 'Confirm their child-related work when they renew online (you’ll get an email).', 'Keep records: card numbers and expiries, exemptions, card copies and online validations.'],
    leaving: [],
    link: ['WA obligations', 'https://www.wa.gov.au/organisation/department-of-communities/working-children-check-obligations-and-compliance'],
  },
  SA: {
    name: 'South Australia', check: 'Working with Children Check (no card)', renewFrom: null,
    renewUrl: 'https://www.sa.gov.au/topics/rights-and-law/rights-and-responsibilities/screening-checks/screening-wwcc',
    firstShift: ['Give your organisation your Screening Reference Number (SRN). They must verify it in their portal before you start: your outcome email isn’t enough.'],
    duties: ['Identify your prescribed positions.', 'Verify each person in the Screening SA organisation portal before they start (Certificate of Interrogation) and keep a record of when.', 'Register an interest in everyone in a prescribed position.', 'Re-verify every 5 years, and remove anyone prohibited or expired from the role at once.'],
    leaving: [],
    link: ['Organisation portal', 'https://organisation.workerscreening.sa.gov.au'],
  },
  TAS: {
    name: 'Tasmania', check: 'Registration to Work with Vulnerable People', renewFrom: 90, renewWords: 'up to 3 months before it expires',
    renewUrl: 'https://service.tas.gov.au/services/working-in-tasmania/working-with-vulnerable-people-including-children/apply-for-registration-to-work-with-vulnerable-people',
    firstShift: ['Name your organisation as an employer on your registration.', 'If your application is still pending, you must be supervised by an RWVP holder at all times.'],
    duties: ['Check registration with the RWVP checking tool or Employer Portal before they start: the card isn’t proof.', 'Add your organisation to their registration within 10 working days of them starting.', 'Remove your organisation within 10 working days of them leaving.', 'Check regularly that registrations haven’t expired.'],
    leaving: ['Remove your organisation from their registration on the Employer Portal within 10 working days.'],
    link: ['RWVP checking tool', 'https://www.justice.tas.gov.au/rwvp/check-a-registration'],
  },
  ACT: {
    name: 'Australian Capital Territory', check: 'Working with Vulnerable People registration', renewFrom: null,
    renewUrl: 'https://accesscanberra.act.gov.au/business-and-work/working-with-vulnerable-people/apply-for-or-renew-a-wwvp-registration',
    firstShift: ['Your organisation confirms your registration with Access Canberra before you start.', 'Tell them if your registration is role-based or has conditions.'],
    duties: ['Confirm each registration is current by emailing wwvp@act.gov.au, and that its type and conditions suit the role.', 'Keep records, track expiries, and email Access Canberra your staff list.'],
    leaving: ['Update the staff list you send Access Canberra.'],
    link: ['Access Canberra', 'https://www.accesscanberra.act.gov.au/business-and-work/working-with-vulnerable-people/wwvp-compliance-and-reporting'],
  },
  NT: {
    name: 'Northern Territory', check: 'Ochre Card', renewFrom: 60, renewWords: 'from 2 months before it expires',
    renewUrl: 'https://nt.gov.au/emergency/child-safety/working-with-children-clearance/wwcc-apply-and-renew',
    firstShift: ['You need your Ochre Card before you start, unless your organisation gets a SAFE NT short-term exemption for you.'],
    duties: ['Check each clearance is valid on Territory Services before they start.', 'Apply to SAFE NT for a short-term exemption if someone needs to start while their application is processed.'],
    leaving: [],
    link: ['Check validity', 'https://service.nt.gov.au/services/work-employment/working-with-children-clearance/check-validity'],
  },
};
