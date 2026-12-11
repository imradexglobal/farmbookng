import { describe, expect, it } from 'vitest';
import {
  BACKFILL_TOOL_ID,
  buildFarmRootPayload,
  buildMemberPayload,
  buildScopedDocPayload,
  planUsernameStamp,
  resolveAuthorizedUnitsForBackfill,
} from './backfill_helpers.mjs';

const marker = {
  tool: BACKFILL_TOOL_ID,
  sourceProjectId: 'farmbookng',
  tenantId: 'farmbookng-legacy',
};

describe('backfill_helpers', () => {
  it('stamps string tenantId onto legacy business docs while preserving numeric Batch.farmId', () => {
    const doc = buildScopedDocPayload({
      sourceData: { batchId: 'B-01', farmId: 1, quantityReceived: 1200 },
      tenantId: 'farmbookng-legacy',
      sourcePath: 'batches/B-01',
      migrationMarker: marker,
    });

    expect(doc.tenantId).toBe('farmbookng-legacy');
    expect(doc.farmId).toBe(1);
    expect(doc.quantityReceived).toBe(1200);
    expect(doc._tenantBackfill).toEqual({
      ...marker,
      sourcePath: 'batches/B-01',
    });
  });

  it('builds farm root payload and promotes owner membership with full unit access', () => {
    const farm = buildFarmRootPayload({
      tenantId: 'farmbookng-legacy',
      farmName: 'AutoxL Farm',
      farmCode: 'AXL-01',
      ownerUid: 'owner-uid-1',
      nowIso: '2026-12-10T00:00:00.000Z',
      migrationMarker: marker,
    });
    expect(farm.ownerUid).toBe('owner-uid-1');
    expect(farm.status).toBe('active');

    const ownerMember = buildMemberPayload({
      uid: 'owner-uid-1',
      tenantId: 'farmbookng-legacy',
      ownerUid: 'owner-uid-1',
      userData: { email: 'Owner@Farm.com', role: 'admin', displayName: 'Farm Owner' },
      migrationMarker: marker,
      sourcePath: 'users/owner-uid-1',
    });

    expect(ownerMember.role).toBe('owner');
    expect(ownerMember.email).toBe('owner@farm.com');
    expect(ownerMember.active).toBe(true);
    expect(ownerMember.inviteStatus).toBe('accepted');
    expect(ownerMember.hasAllUnitsAccess).toBe(true);
    expect(ownerMember.authorizedUnits).toEqual(['*']);
  });

  it('links legacy staff records and expands unit scope from farmConfig/structure', () => {
    const units = [
      { id: 'sec_layer', name: 'Layer Section', parentId: 'dept_poultry' },
      { id: 'pen_1', name: 'Pen 1', parentId: 'sec_layer', legacyNames: ['House A'] },
    ];
    expect(resolveAuthorizedUnitsForBackfill(['sec_layer'], units, false)).toEqual([
      'sec_layer',
      'Layer Section',
      'pen_1',
      'Pen 1',
      'House A',
    ]);

    const staffMember = buildMemberPayload({
      uid: 'staff-uid-2',
      tenantId: 'farmbookng-legacy',
      ownerUid: 'owner-uid-1',
      userData: { role: 'staff', permissions: { can_read_production: true } },
      staffMatch: {
        id: 'staff_12',
        staffId: 12,
        username: 'john.doe',
        email: 'John@Farm.com',
        firstName: 'John',
        surname: 'Doe',
        assignedUnitIds: ['sec_layer'],
      },
      farmUnits: units,
      migrationMarker: marker,
      sourcePath: 'users/staff-uid-2',
    });

    expect(staffMember.role).toBe('staff');
    expect(staffMember.email).toBe('john@farm.com');
    expect(staffMember.displayName).toBe('John Doe');
    expect(staffMember.staffProfileId).toBe('staff_12');
    expect(staffMember.staffId).toBe(12);
    expect(staffMember.username).toBe('john.doe');
    expect(staffMember.authorizedUnits).toEqual([
      'sec_layer',
      'Layer Section',
      'pen_1',
      'Pen 1',
      'House A',
    ]);
  });

  it('plans idempotent tenantId stamping on legacy usernames and detects cross-tenant conflicts', () => {
    const memberUids = new Set(['owner-uid-1', 'staff-uid-2']);

    expect(
      planUsernameStamp({
        usernameId: 'john.doe',
        data: { uid: 'staff-uid-2', email: 'John@Farm.com' },
        memberUids,
        tenantId: 'farmbookng-legacy',
        migrationMarker: marker,
      })
    ).toEqual({
      status: 'stamp',
      patch: {
        tenantId: 'farmbookng-legacy',
        email: 'john@farm.com',
        _tenantBackfill: { ...marker, sourcePath: 'usernames/john.doe' },
      },
    });

    expect(
      planUsernameStamp({
        usernameId: 'john.doe',
        data: { uid: 'staff-uid-2', tenantId: 'farmbookng-legacy' },
        memberUids,
        tenantId: 'farmbookng-legacy',
        migrationMarker: marker,
      })
    ).toEqual({ status: 'already-stamped' });

    expect(
      planUsernameStamp({
        usernameId: 'john.doe',
        data: { uid: 'staff-uid-2', tenantId: 'other-farm' },
        memberUids,
        tenantId: 'farmbookng-legacy',
        migrationMarker: marker,
      }).status
    ).toBe('conflict');
  });
});
