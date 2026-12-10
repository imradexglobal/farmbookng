import type { FarmUnit } from '../types/farmConfig';

/**
 * Expands a list of directly assigned unit IDs through the Farm Structure parent-child hierarchy.
 * Returns all authorized unit IDs, current names, and legacyNames so Firestore Rules and UI
 * can match both stable unit IDs and historical batch/pen names in O(1).
 */
export function resolveAuthorizedUnits(
  assignedUnitIds: string[],
  allUnits: FarmUnit[],
  hasAllUnitsAccess = false
): string[] {
  if (hasAllUnitsAccess) return ['*'];
  if (!assignedUnitIds || assignedUnitIds.length === 0) return [];

  const childrenByParent = new Map<string, FarmUnit[]>();
  const unitById = new Map<string, FarmUnit>();
  for (const u of allUnits) {
    unitById.set(u.id, u);
    if (u.parentId) {
      if (!childrenByParent.has(u.parentId)) childrenByParent.set(u.parentId, []);
      childrenByParent.get(u.parentId)!.push(u);
    }
  }

  const visited = new Set<string>();
  const tokens = new Set<string>();
  const queue = [...assignedUnitIds];

  while (queue.length > 0) {
    const id = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);

    const unit = unitById.get(id);
    if (unit) {
      tokens.add(unit.id);
      tokens.add(unit.name);
      for (const leg of unit.legacyNames || []) {
        if (leg) tokens.add(leg);
      }
      for (const child of childrenByParent.get(unit.id) || []) {
        if (!visited.has(child.id)) queue.push(child.id);
      }
    } else {
      // Fallback if a raw pen name was stored directly
      tokens.add(id);
    }
  }

  return Array.from(tokens);
}

/**
 * Checks whether an authorizedUnits token list grants access to a given unitId or unitName (e.g. "Pen 2").
 */
export function isUnitInScope(
  authorizedUnits: string[] | undefined,
  unitIdOrName: string | undefined | null,
  isAdmin = false
): boolean {
  if (isAdmin) return true;
  if (!authorizedUnits || authorizedUnits.length === 0) return false;
  if (authorizedUnits.includes('*')) return true;
  if (!unitIdOrName) return false;
  return authorizedUnits.includes(unitIdOrName);
}
