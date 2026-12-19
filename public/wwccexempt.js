// Working with Children Check exemptions a staff member can claim in their passport, by state.
// Shared by the passport (what to offer), the server (what to accept) and the portal (how to describe it).
// Each claim goes to the person's organisation, which approves it into its exemptions register.
// Sources: the WWCC national rules register and the state pages it links (checked December 2026).
//   reason  = the exemptions register reason it becomes (src/wwcc.js REASONS)
//   proof   = 'required' | 'optional' | 'none' (a photo or PDF)
//   number  = label for a number to enter (required when set)
//   under   = only for people younger than this (hidden for anyone older, when their date of birth is known)
//   unpaid  = only for volunteer (unpaid) roles
export const EXEMPTIONS = {
  QLD: [
    { key: 'qld_exemption_card', reason: 'exemption_card', label: 'I hold a Queensland exemption card', help: 'Issued by Blue Card Services to registered teachers and police officers.', proof: 'required', number: 'Exemption card number' },
    { key: 'qld_young_volunteer', reason: 'young', label: 'I’m a volunteer under 18', help: 'Volunteers under 18 don’t need a blue card.', under: 18, unpaid: true, proof: 'none' },
    { key: 'qld_parent', reason: 'parent_volunteer', label: 'I’m a parent volunteering in an activity my child takes part in', help: 'Doesn’t cover overnight camps or close personal care.', unpaid: true, proof: 'none' },
    { key: 'qld_7days', reason: 'short_term', label: 'My work here is no more than 7 days a year', help: 'Doesn’t cover overnight camps or close personal care.', proof: 'none' },
  ],
  NSW: [
    { key: 'nsw_young', reason: 'young', label: 'I’m under 18', help: 'People under 18 don’t need a NSW check.', under: 18, proof: 'none' },
    { key: 'nsw_parent', reason: 'parent_volunteer', label: 'I’m a parent or close relative volunteering at my child’s usual activities', help: 'Doesn’t cover overnight camps, formal mentoring or personal care of a child with disability.', unpaid: true, proof: 'none' },
    { key: 'nsw_visitor', reason: 'interstate_visitor', label: 'I’m an interstate visitor working here fewer than 30 days a year', help: 'You need a current check from your home state.', proof: 'optional', number: 'Your home-state check number' },
    { key: 'nsw_official', reason: 'incidental', label: 'I’m a referee, umpire or official without extended contact away from other adults', help: '', proof: 'none' },
  ],
  VIC: [
    { key: 'vic_young', reason: 'young', label: 'I’m under 18', help: 'People under 18 don’t need a Victorian check.', under: 18, proof: 'none' },
    { key: 'vic_parent', reason: 'parent_volunteer', label: 'I’m a parent volunteering in an activity my child takes part in', help: '', unpaid: true, proof: 'none' },
    { key: 'vic_relative', reason: 'close_relative', label: 'I’m a close relative of the children involved', help: '', proof: 'none' },
    { key: 'vic_teacher', reason: 'teacher_police', label: 'I’m a teacher registered with the Victorian Institute of Teaching (VIT)', help: '', proof: 'optional', number: 'VIT registration number' },
    { key: 'vic_police', reason: 'teacher_police', label: 'I’m a Victoria Police or Australian Federal Police officer', help: '', proof: 'optional', number: 'Police registered number' },
    { key: 'vic_visitor', reason: 'interstate_visitor', label: 'I’m an interstate visitor working here up to 30 days a year', help: 'You need a current check from your home state.', proof: 'optional', number: 'Your home-state check number' },
  ],
  WA: [
    { key: 'wa_child_volunteer', reason: 'young', label: 'I’m a volunteer under 18', help: 'Doesn’t cover paid work.', under: 18, unpaid: true, proof: 'none' },
    { key: 'wa_student', reason: 'wa_student', label: 'I’m an unpaid student under 18 on a course placement', help: '', under: 18, unpaid: true, proof: 'optional' },
    { key: 'wa_visitor', reason: 'wa_visitor', label: 'I don’t live in WA and arrived less than 2 weeks ago', help: 'Covers the first 2 weeks after arriving, and 2 weeks a year at most.', proof: 'none' },
    { key: 'wa_parent', reason: 'parent_volunteer', label: 'I’m a parent volunteering at my child’s club or activity', help: '', unpaid: true, proof: 'none' },
    { key: 'wa_event', reason: 'national_event', label: 'I’m here for a one-off national event or national tour', help: '', proof: 'none' },
  ],
  SA: [
    { key: 'sa_young', reason: 'young', label: 'I’m under 14', help: 'South Australia’s check starts at 14.', under: 14, proof: 'none' },
    { key: 'sa_team', reason: 'same_team', label: 'I’m an adult playing in the same team as children', help: '', proof: 'none' },
    { key: 'sa_incidental', reason: 'incidental', label: 'My contact with children is only incidental', help: '', proof: 'none' },
    { key: 'sa_police', reason: 'teacher_police', label: 'I’m a police officer', help: '', proof: 'optional', number: 'Police registered number' },
    { key: 'sa_visitor', reason: 'interstate_visitor', label: 'I’m an interstate visitor at an organised event of up to 10 days in a row', help: 'You need a current check from your home state.', proof: 'optional', number: 'Your home-state check number' },
  ],
  TAS: [
    { key: 'tas_young', reason: 'young', label: 'I’m under 16', help: '', under: 16, proof: 'none' },
    { key: 'tas_relative', reason: 'close_relative', label: 'I’m a close relative of the children involved', help: 'Overnight camps are never exempt.', proof: 'none' },
    { key: 'tas_police', reason: 'teacher_police', label: 'I’m a police officer', help: '', proof: 'optional', number: 'Police registered number' },
    { key: 'tas_visitor', reason: 'interstate_visitor', label: 'I don’t live in Tasmania and I’m registered for similar work in my home state', help: 'Overnight camps are never exempt.', proof: 'optional', number: 'Your home-state registration number' },
  ],
  ACT: [
    { key: 'act_young', reason: 'young', label: 'I’m under 16', help: '', under: 16, proof: 'none' },
    { key: 'act_incidental', reason: 'incidental', label: 'My contact is no more than 3 days in 4 weeks, or 7 days in 12 months', help: '', proof: 'none' },
  ],
  NT: [
    { key: 'nt_young', reason: 'young', label: 'I’m under 15', help: '', under: 15, proof: 'none' },
    { key: 'nt_parent', reason: 'parent_volunteer', label: 'I’m a parent, only with my own child and directly supervised by someone with a clearance', help: 'Only where the organisation doesn’t require a card.', unpaid: true, proof: 'none' },
  ],
};
export const exemptionByKey = (key) => Object.values(EXEMPTIONS).flat().find((x) => x.key === key) || null;
export const stateOfExemption = (key) => Object.keys(EXEMPTIONS).find((s) => EXEMPTIONS[s].some((x) => x.key === key)) || null;
// Age in whole years on a date (YYYY-MM-DD), or null
export function ageOn(dob, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dob || ''))) return null;
  let a = Number(today.slice(0, 4)) - Number(dob.slice(0, 4));
  if (today.slice(5) < dob.slice(5)) a--;
  return a;
}
// Which exemptions to offer: hide age ones they're too old for, and volunteer-only ones for paid roles
export function offeredExemptions(state, { age = null, paid = false } = {}) {
  return (EXEMPTIONS[state] || []).filter((x) => !(x.under && age !== null && age >= x.under) && !(x.unpaid && paid))
    .map((x) => ({ ...x, likely: !!(x.under && age !== null && age < x.under) }));
}
