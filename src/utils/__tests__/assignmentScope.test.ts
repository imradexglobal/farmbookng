import { describe, expect, it } from 'vitest';
import type { FarmUnit } from '../../types/farmConfig';
import { isUnitInScope, resolveAuthorizedUnits } from '../assignmentScope';

const SAMPLE_UNITS: FarmUnit[] = [
  { id: 'u_farm', code: 'F1', name: 'Main Farm', unitType: 'farm', parentId: null, displayOrder: 1, active: true, createdAt: '', updatedAt: '' },
  { id: 'u_poultry', code: 'D1', name: 'Poultry', unitType: 'department', parentId: 'u_farm', displayOrder: 2, active: true, createdAt: '', updatedAt: '' },
  { id: 'u_layer', code: 'S1', name: 'Layer Section', unitType: 'section', parentId: 'u_poultry', displayOrder: 3, active: true, createdAt: '', updatedAt: '' },
  { id: 'u_pen2', code: 'P2', name: 'Pen 2A', legacyNames: ['Pen 2'], unitType: 'pen', parentId: 'u_layer', displayOrder: 4, active: true, createdAt: '', updatedAt: '' },
  { id: 'u_pen3', code: 'P3', name: 'Pen 3', unitType: 'pen', parentId: 'u_layer', displayOrder: 5, active: true, createdAt: '', updatedAt: '' },
  { id: 'u_fish', code: 'FP1', name: 'Fish Pond 1', unitType: 'fish_pond', parentId: 'u_farm', displayOrder: 6, active: true, createdAt: '', updatedAt: '' },
];

describe('Assignment-Based Access Control Scope', () => {
  it('restricts Pen 2 attendant to Pen 2 (and renamed Pen 2A) while denying Pen 3', () => {
    const authUnits = resolveAuthorizedUnits(['u_pen2'], SAMPLE_UNITS, false);
    expect(isUnitInScope(authUnits, 'u_pen2')).toBe(true);
    expect(isUnitInScope(authUnits, 'Pen 2A')).toBe(true);
    expect(isUnitInScope(authUnits, 'Pen 2')).toBe(true); // legacy name preserved
    expect(isUnitInScope(authUnits, 'Pen 3')).toBe(false);
    expect(isUnitInScope(authUnits, 'Fish Pond 1')).toBe(false);
  });

  it('expands parent Department/Section assignments to all child pens without leaking sibling departments', () => {
    const authUnits = resolveAuthorizedUnits(['u_layer'], SAMPLE_UNITS, false);
    expect(isUnitInScope(authUnits, 'Pen 2A')).toBe(true);
    expect(isUnitInScope(authUnits, 'Pen 3')).toBe(true);
    expect(isUnitInScope(authUnits, 'Fish Pond 1')).toBe(false);
  });

  it('grants unrestricted access when hasAllUnitsAccess is true or user is admin', () => {
    const authUnits = resolveAuthorizedUnits([], SAMPLE_UNITS, true);
    expect(authUnits).toEqual(['*']);
    expect(isUnitInScope(authUnits, 'Pen 3')).toBe(true);
    expect(isUnitInScope([], 'Pen 3', true)).toBe(true);
  });
});
