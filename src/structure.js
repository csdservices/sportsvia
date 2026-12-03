// An organisation's structure (sites, sports, clubs) and what each admin may see.
// An admin with no unit looks after the whole organisation. An admin of a unit
// looks after that unit and everything inside it.
import { parseJSON } from './util.js';

export const UNIT_KINDS = { site: 'Site', sport: 'Sport', club: 'Club' };
// What may sit inside what. null = directly under the organisation.
export const ALLOWED_PARENT = { site: [null], sport: [null, 'site'], club: [null, 'site', 'sport'] };

export async function loadUnits(db, orgId) {
  return (await db.prepare('SELECT id, parent_id, kind, name, archived_at FROM org_units WHERE org_id = ? ORDER BY name').bind(orgId).all()).results;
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

// "Kallangur › Swimming"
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
  return parseJSON(mem.proposed_positions, []).map((x) => (typeof x === 'string' ? { positionId: x, unitId: null } : { positionId: x.positionId, unitId: x.unitId || null }));
}

// Units for several organisations at once (for a person linked to more than one)
export async function loadUnitsFor(db, orgIds) {
  if (!orgIds.length) return [];
  return (await db.prepare(`SELECT id, org_id, parent_id, kind, name, archived_at FROM org_units WHERE org_id IN (${orgIds.map(() => '?').join(',')})`).bind(...orgIds).all()).results;
}
