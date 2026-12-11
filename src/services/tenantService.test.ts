import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from 'firebase/auth';
import { acceptPendingFarmInvite, createFarmWithOwner } from './tenantService';
import type { FarmInvite } from '../types/farm';

const batchOperations: Array<{ batchIndex: number; kind: 'set'; path: string; data: unknown; options?: unknown }> = [];
const committedBatches: number[] = [];
const standaloneSets: Array<{ path: string; data: unknown; options?: unknown }> = [];
let nextBatchIndex = 0;

vi.mock('../lib/firebase', () => ({
  db: { __isMockDb: true },
}));

vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  collectionGroup: (_db: unknown, name: string) => ({ group: name }),
  deleteField: () => '__DELETE_FIELD__',
  doc: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  query: vi.fn(),
  serverTimestamp: () => '__SERVER_TIMESTAMP__',
  setDoc: vi.fn(async (ref: { path: string }, data: unknown, options?: unknown) => {
    standaloneSets.push({ path: ref.path, data, options });
  }),
  where: vi.fn(),
  writeBatch: vi.fn(() => {
    const batchIndex = nextBatchIndex++;
    return {
      set: (ref: { path: string }, data: unknown, options?: unknown) => {
        batchOperations.push({ batchIndex, kind: 'set', path: ref.path, data, options });
      },
      commit: vi.fn(async () => {
        committedBatches.push(batchIndex);
      }),
    };
  }),
}));

function makeVerifiedUser(overrides: Partial<User> = {}): User {
  return {
    uid: 'user-owner-1',
    email: 'Owner@Example.com',
    displayName: 'Ada Lovelace',
    emailVerified: true,
    ...overrides,
  } as User;
}

describe('tenantService', () => {
  beforeEach(() => {
    batchOperations.length = 0;
    committedBatches.length = 0;
    standaloneSets.length = 0;
    nextBatchIndex = 0;
  });

  it('rejects farm creation when user email is not verified', async () => {
    await expect(
      createFarmWithOwner(makeVerifiedUser({ emailVerified: false }), { farmName: 'Sunrise Poultry' })
    ).rejects.toThrow(/verify your email/i);
    expect(committedBatches).toHaveLength(0);
  });

  it('atomically creates farm + owner membership first, then seeds starter farm config and summaries', async () => {
    const result = await createFarmWithOwner(makeVerifiedUser(), {
      farmName: 'Sunrise Poultry',
      farmCode: 'sp-01',
      currencySymbol: '₦',
    });

    expect(result.tenantId).toMatch(/^farm_sunrise-poultry_/);
    expect(result.farm.ownerUid).toBe('user-owner-1');
    expect(result.farm.farmCode).toBe('SP-01');
    expect(result.membership.role).toBe('owner');
    expect(result.membership.hasAllUnitsAccess).toBe(true);
    expect(committedBatches).toEqual([0, 1]);

    const batch0Paths = batchOperations
      .filter((op) => op.batchIndex === 0)
      .map((op) => op.path);
    expect(batch0Paths).toEqual([
      `farms/${result.tenantId}`,
      `farms/${result.tenantId}/members/user-owner-1`,
    ]);

    const batch1Paths = batchOperations
      .filter((op) => op.batchIndex === 1)
      .map((op) => op.path);
    expect(batch1Paths).toEqual([
      `farms/${result.tenantId}/farmConfig/info`,
      `farms/${result.tenantId}/farmConfig/settings`,
      `farms/${result.tenantId}/farmConfig/structure`,
      `farms/${result.tenantId}/farmConfig/sections`,
      `farms/${result.tenantId}/summaries/farmTotals`,
      'users/user-owner-1',
    ]);
  });

  it('accepts a pending invite atomically across member, invite, and staff documents', async () => {
    const invite: FarmInvite = {
      id: 'inv-1',
      tenantId: 'farm_alpha_1',
      farmName: 'Alpha Poultry',
      email: 'staff@example.com',
      displayName: 'Farm Staff',
      role: 'staff',
      staffId: 7,
      staffProfileId: 'staff_7',
      permissions: { can_read_production: true },
      assignedUnitIds: ['unit-1'],
      authorizedUnits: ['unit-1', 'Layer House A'],
      hasAllUnitsAccess: false,
      status: 'pending',
      invitedByEmail: 'owner@example.com',
      invitedAt: '2026-01-01T00:00:00.000Z',
    };

    await acceptPendingFarmInvite(
      makeVerifiedUser({ uid: 'staff-uid-1', email: 'Staff@Example.com' }),
      invite
    );

    expect(committedBatches).toEqual([0]);
    const ops = batchOperations.filter((op) => op.batchIndex === 0);
    expect(ops.map((op) => op.path)).toEqual([
      'farms/farm_alpha_1/members/staff-uid-1',
      'farms/farm_alpha_1/invites/inv-1',
      'farms/farm_alpha_1/staff/staff_7',
    ]);
    expect(standaloneSets.map((s) => s.path)).toEqual(['users/staff-uid-1']);
  });

  it('rejects invite acceptance when email does not match or is unverified', async () => {
    const invite: FarmInvite = {
      id: 'inv-1',
      tenantId: 'farm_alpha_1',
      farmName: 'Alpha Poultry',
      email: 'staff@example.com',
      displayName: 'Farm Staff',
      role: 'staff',
      permissions: {},
      assignedUnitIds: [],
      authorizedUnits: [],
      hasAllUnitsAccess: false,
      status: 'pending',
      invitedByEmail: 'owner@example.com',
      invitedAt: '2026-01-01T00:00:00.000Z',
    };

    await expect(
      acceptPendingFarmInvite(makeVerifiedUser({ email: 'other@example.com' }), invite)
    ).rejects.toThrow(/different email/i);
    await expect(
      acceptPendingFarmInvite(makeVerifiedUser({ email: 'staff@example.com', emailVerified: false }), invite)
    ).rejects.toThrow(/verify your email/i);
    expect(committedBatches).toHaveLength(0);
  });
});
