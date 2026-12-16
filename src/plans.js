// Self-serve sign-up: the 14-day free trial, plans and leaving.
//
// Organisations set up by SportsVIA (GSA, the demo, anything made in the
// Control Centre) have no account_status and are not affected by any of this.
// Organisations that sign up themselves at /start/ go through:
//
//   trial (14 days, up to 20 people)
//     ├─ choose a plan ─────────────► active
//     ├─ download and leave ────────► leaving (read-only for 30 days) ─► closed
//     └─ trial ends, no choice ─────► read-only for 30 days ─────────────► closed
//
// "Read-only" is worked out from the dates, so nothing has to run for a trial to end.
// Closing (ending everyone's link, so passports no longer show the organisation)
// happens in the daily job: closeEndedAccounts.

export const TRIAL_DAYS = 14;
export const TRIAL_MEMBER_CAP = 20;
export const READ_ONLY_DAYS = 30;

// Prices in Australian dollars per active linked member, plus GST. Placeholders
// until pricing is final: change them here and every screen follows.
export const PLANS = [
  { id: 'basic', name: 'Basic', available: true, monthly: 2.0, annual: 1.67, minimumMonthly: 20,
    tagline: 'Qualifications and compliance',
    features: ['Roles with required qualifications', 'Every certificate checked by SportsVIA', 'Approvals, reminders and expiry tracking', 'QLD Blue Card register', 'Compliance reports (PDF and spreadsheet)', 'Digital ID and Role check', 'Record your own in-house training', 'Sites, sports and clubs with their own admins'] },
  { id: 'plus', name: 'Plus', available: true, monthly: 3.0, annual: 2.5, minimumMonthly: 30,
    tagline: 'Adds forms, equipment, checklists and documents',
    features: ['Everything in Basic', 'Forms: incident, child safety and maintenance reports, and your own', 'Equipment registers and inspections (QR codes)', 'Checklists', 'Document uploads, with who’s read them (10 GB of storage)'] },
  { id: 'pro', name: 'Pro', available: false, monthly: 4.0, annual: 3.33, minimumMonthly: 40,
    tagline: 'Adds a training platform, policies and deeper reporting',
    features: ['Everything in Plus', '25 GB of document storage', 'A training platform for your people', 'Contractor compliance: insurance, licences and inductions before they start', 'Best-practice policy templates', 'Advanced reporting and insights'] },
  { id: 'enterprise', name: 'Enterprise', available: false, contact: true,
    tagline: 'For governing bodies and large groups',
    features: ['Everything in Pro', '100 GB of document storage', 'Roll out across affiliated clubs', 'Integrations and single sign-on', 'Dedicated support and invoicing'] },
];
export const planById = (id) => PLANS.find((p) => p.id === id) || null;

// Which plan each locked part of the portal needs. Everything else is in Basic.
export const FEATURES = {
  equipment: { plan: 'plus', name: 'Equipment, inspections and checklists' },
  documents: { plan: 'plus', name: 'Documents' },
  forms: { plan: 'plus', name: 'Forms' },
  contractors: { plan: 'pro', name: 'Contractor compliance' },
};
const RANK = { basic: 1, plus: 2, pro: 3, enterprise: 4 };
const TRIAL_PLAN = 'plus'; // a free trial gets the best plan on sale now
// The plan an organisation's features follow. Organisations SportsVIA set up
// with no plan (GSA, the demo, pilots) get everything.
export function featurePlan(org) {
  if (!org) return 'basic';
  if (org.account_status === 'trial') return TRIAL_PLAN;
  if (!org.account_status && !org.plan) return 'enterprise';
  return RANK[org.plan] ? org.plan : 'basic';
}
// Document storage by plan (current versions of the organisation's uploaded documents)
export const STORAGE_GB = { basic: 0, plus: 10, pro: 25, enterprise: 100 };
export const storageLimit = (org) => STORAGE_GB[featurePlan(org)] * 1024 ** 3;
export function featuresOf(org) {
  const have = RANK[featurePlan(org)];
  return Object.fromEntries(Object.entries(FEATURES).map(([k, f]) => [k, have >= RANK[f.plan]]));
}
// For the portal: which plan each locked part needs, and whether it can be bought yet
export const featureNeeds = () => Object.fromEntries(Object.entries(FEATURES).map(([k, f]) => { const pl = planById(f.plan); return [k, { plan: pl.id, planName: pl.name, available: !!pl.available }]; }));
// Which of these organisations have a feature (for the staff side, across organisations)
export async function orgsWith(db, orgIds, feature) {
  const ids = [...new Set(orgIds)];
  if (!ids.length) return new Set();
  const rows = (await db.prepare(`SELECT id, plan, account_status FROM organisations WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all()).results || [];
  return new Set(rows.filter((o) => featuresOf(o)[feature]).map((o) => o.id));
}

// Price for a number of members: per member, with the plan's monthly minimum.
export function priceFor(plan, members, cycle = 'monthly') {
  if (!plan || plan.contact) return null;
  const rate = cycle === 'annual' ? plan.annual : plan.monthly;
  const perMonth = Math.max(rate * members, plan.minimumMonthly);
  return { rate, perMonth: round(perMonth), perYear: round(perMonth * 12), minimumApplies: rate * members < plan.minimumMonthly };
}
const round = (n) => Math.round(n * 100) / 100;

const addDays = (iso, days) => new Date(new Date(iso).getTime() + days * 86400e3).toISOString();

// Where an organisation's account stands right now.
export function accountState(org, now = new Date()) {
  const t = now.toISOString();
  // Deactivated by SportsVIA: the portal is locked, whatever the plan
  if (org.suspended_at) return { kind: 'suspended', since: org.suspended_at, reason: org.suspended_reason || null };
  const s = org.account_status;
  if (!s) return { kind: 'unmanaged' };
  if (s === 'closed') return { kind: 'closed', closedAt: org.closed_at };
  if (s === 'active') {
    // A plan with an end date (a licence, or set by SportsVIA): once it ends, read-only for 30 days, then closed
    if (org.plan_ends_at && t >= org.plan_ends_at) {
      const until = addDays(org.plan_ends_at, READ_ONLY_DAYS);
      return t < until ? { kind: 'read_only', reason: 'plan_ended', planEndedAt: org.plan_ends_at, readOnlyUntil: until } : { kind: 'closed', due: true };
    }
    return { kind: 'active', plan: org.plan, cycle: org.billing_cycle || 'monthly', since: org.plan_chosen_at, endsAt: org.plan_ends_at || null, licensed: !!org.licence_id };
  }
  if (s === 'trial') {
    if (t < org.trial_ends_at) {
      const daysLeft = Math.max(1, Math.ceil((new Date(org.trial_ends_at) - now) / 86400e3));
      return { kind: 'trial', trialEndsAt: org.trial_ends_at, daysLeft, memberCap: TRIAL_MEMBER_CAP };
    }
    const until = addDays(org.trial_ends_at, READ_ONLY_DAYS);
    return t < until ? { kind: 'read_only', reason: 'trial_ended', trialEndsAt: org.trial_ends_at, readOnlyUntil: until } : { kind: 'closed', due: true };
  }
  if (s === 'leaving') {
    return t < org.read_only_until ? { kind: 'read_only', reason: 'leaving', readOnlyUntil: org.read_only_until } : { kind: 'closed', due: true };
  }
  return { kind: 'unmanaged' };
}

// What the apps get to see (no internal fields)
export function publicAccount(org, now = new Date()) {
  const a = accountState(org, now);
  if (a.kind === 'unmanaged') return null;
  return { ...a, due: undefined, planName: a.plan ? planById(a.plan)?.name || a.plan : undefined };
}

// Columns for a new trial organisation
export function trialColumns(personId, now = new Date()) {
  return { account_status: 'trial', trial_ends_at: addDays(now.toISOString(), TRIAL_DAYS), signup_by: personId };
}
export { addDays };
