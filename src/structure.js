// An organisation's structure (sites, sports, clubs) and what each admin may see.
// An admin with no unit looks after the whole organisation. An admin of a unit
// looks after that unit and everything inside it.
import { parseJSON } from './util.js';

export const UNIT_KINDS = { site: 'Location', sport: 'Business', club: 'Club' };
// What may sit inside what. null = directly under the organisation.
// Everything is tied to a location: businesses sit at a location; clubs at a location or inside a business there
export const ALLOWED_PARENT = { site: [null], sport: ['site'], club: ['site', 'sport'] };

export async function loadUnits(db, orgId) {
  return (await db.prepare('SELECT id, parent_id, kind, name, archived_at, address_street, address_suburb, address_state, address_postcode, effective_state, region, code FROM org_units WHERE org_id = ? ORDER BY name').bind(orgId).all()).results;
}

// Australian states and territories
export const STATES = ['QLD', 'NSW', 'VIC', 'SA', 'WA', 'TAS', 'ACT', 'NT', 'CX', 'CC', 'JBT', 'NF'];
// External and other territories use another jurisdiction's Working with Children Check:
// Christmas Island (CX) and the Cocos (Keeling) Islands (CC) use WA's (WA's Act covers them);
// Jervis Bay Territory (JBT) uses the ACT's (ACT law applies there; Claude's understanding, to confirm).
// Norfolk Island (NF) has no scheme: WWCC systems don't apply there (Australian Government FAQ, July 2026).
export const CHECK_STATE = { CX: 'WA', CC: 'WA', JBT: 'ACT' };
export const NO_CHECK_STATES = ['NF'];
export function cleanAddress(a) {
  if (!a || typeof a !== 'object') return null;
  const t = (v, n) => String(v ?? '').trim().slice(0, n) || null;
  const out = { street: t(a.street, 120), suburb: t(a.suburb, 60), state: a.state ? String(a.state).toUpperCase() : null, postcode: t(a.postcode, 4) };
  if (!out.street && !out.suburb && !out.state && !out.postcode) return { street: null, suburb: null, state: null, postcode: null };
  if (!STATES.includes(out.state)) return { error: 'Choose the state or territory' };
  if (out.postcode && !/^\d{4}$/.test(out.postcode)) return { error: 'Postcodes have 4 digits' };
  return out;
}
const addrOut = (x) => (x.address_state || x.address_street || x.address_suburb ? { street: x.address_street, suburb: x.address_suburb, state: x.address_state, postcode: x.address_postcode } : null);
export { addrOut };

// Each part's state: its own address, or the nearest part above it that has one.
// (If none do, the organisation's own address is used when roles are worked out.)
export async function recomputeStates(db, orgId) {
  const units = await loadUnits(db, orgId);
  const byId = Object.fromEntries(units.map((u) => [u.id, u]));
  const eff = (u, depth = 0) => (u.address_state || (u.parent_id && byId[u.parent_id] && depth < 10 ? eff(byId[u.parent_id], depth + 1) : null));
  const changes = units.filter((u) => (eff(u) || null) !== (u.effective_state || null));
  if (changes.length) await db.batch(changes.map((u) => db.prepare('UPDATE org_units SET effective_state = ? WHERE id = ?').bind(eff(u) || null, u.id)));
}

// The unit and everything below it
export function subtree(units, unitId) {
  const ids = new Set([unitId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const u of units) if (u.parent_id && ids.has(u.parent_id) && !ids.has(u.id)) { ids.add(u.id); grew = true; }
  }
  return ids;
}

// "Riverbend › Learn to Swim"
export function unitPath(units, unitId) {
  const byId = Object.fromEntries(units.map((u) => [u.id, u]));
  const parts = [];
  for (let u = byId[unitId]; u; u = byId[u.parent_id]) parts.unshift(u.name);
  return parts.join(' › ');
}

// null = the whole organisation; otherwise the set of unit ids this admin covers
export const scopeFor = (link, units) => (link.unit_id ? subtree(units, link.unit_id) : null);
export const unitInScope = (scope, unitId) => scope === null || (!!unitId && scope.has(unitId));

// Roles offered with an invitation: old format is a list of position ids,
// new format is a list of { positionId, unitId }.
export function proposals(mem) {
  return parseJSON(mem.proposed_positions, []).map((x) => (typeof x === 'string' ? { positionId: x, unitId: null }
    : { positionId: x.positionId, unitId: x.unitId || null, startDate: x.startDate || null, endDate: x.endDate || null }));
}

// Units for several organisations at once (for a person linked to more than one)
export async function loadUnitsFor(db, orgIds) {
  if (!orgIds.length) return [];
  return (await db.prepare(`SELECT id, org_id, parent_id, kind, name, archived_at FROM org_units WHERE org_id IN (${orgIds.map(() => '?').join(',')})`).bind(...orgIds).all()).results;
}
