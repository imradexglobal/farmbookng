import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { ALL_PERMISSIONS_TRUE } from '../types/permissions';

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;

function parseHostPort(raw: string | undefined): { host: string; port: number } {
  if (!raw) return { host: '127.0.0.1', port: 8080 };
  const [host, portStr] = raw.split(':');
  return { host: host || '127.0.0.1', port: Number(portStr) || 8080 };
}

describe.runIf(Boolean(emulatorHost))('Firestore Multi-Tenant Security Rules', () => {
  let testEnv: RulesTestEnvironment;

  beforeAll(async () => {
    const { host, port } = parseHostPort(emulatorHost);
    const rules = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
    testEnv = await initializeTestEnvironment({
      projectId: 'farmbookng',
      firestore: { host, port, rules },
    });
  });

  afterAll(async () => {
    await testEnv?.cleanup();
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  async function seedTwoFarms() {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'farms', 'farm-a'), {
        tenantId: 'farm-a',
        farmName: 'Alpha Poultry',
        farmCode: 'AL-01',
        ownerUid: 'owner-a',
        status: 'active',
        schemaVersion: 1,
      });
      await setDoc(doc(db, 'farms', 'farm-a', 'members', 'owner-a'), {
        uid: 'owner-a',
        tenantId: 'farm-a',
        email: 'ownera@test.local',
        role: 'owner',
        active: true,
        inviteStatus: 'accepted',
        permissions: { ...ALL_PERMISSIONS_TRUE },
        authorizedUnits: ['*'],
        hasAllUnitsAccess: true,
      });
      await setDoc(doc(db, 'farms', 'farm-a', 'members', 'staff-a'), {
        uid: 'staff-a',
        tenantId: 'farm-a',
        email: 'staffa@test.local',
        role: 'staff',
        active: true,
        inviteStatus: 'accepted',
        permissions: {
          can_read_batches: true,
          can_read_production: true,
          can_create_production: true,
          can_manage_users: true,
          can_manage_permissions: true,
        },
        assignedUnitIds: ['u1'],
        authorizedUnits: ['u1', 'Pen 1'],
        hasAllUnitsAccess: false,
      });
      await setDoc(doc(db, 'farms', 'farm-a', 'batches', 'B1'), {
        tenantId: 'farm-a',
        batchId: 'B1',
        farmId: 1,
        unitId: 'u1',
        buildingName: 'Pen 1',
      });
      await setDoc(doc(db, 'farms', 'farm-a', 'batches', 'B2'), {
        tenantId: 'farm-a',
        batchId: 'B2',
        farmId: 1,
        unitId: 'u2',
        buildingName: 'Pen 2',
      });
      await setDoc(doc(db, 'farms', 'farm-a', 'dailyRecords', 'R1'), {
        tenantId: 'farm-a',
        batchId: 'B1',
        unitId: 'u1',
        unitName: 'Pen 1',
        recordDate: '2026-01-10',
      });
      await setDoc(doc(db, 'farms', 'farm-a', 'dailyRecords', 'R2'), {
        tenantId: 'farm-a',
        batchId: 'B2',
        unitId: 'u2',
        unitName: 'Pen 2',
        recordDate: '2026-01-10',
      });
      await setDoc(doc(db, 'farms', 'farm-a', 'orders', '1'), {
        tenantId: 'farm-a',
        orderType: 'Sale',
        totalAmount: 50000,
      });
      await setDoc(doc(db, 'farms', 'farm-a', 'summaries', 'farmTotals'), {
        tenantId: 'farm-a',
        updatedAt: '2026-01-10',
      });
      await setDoc(doc(db, 'farms', 'farm-a', 'farmConfig', 'info'), {
        tenantId: 'farm-a',
        farmName: 'Alpha Poultry',
      });

      await setDoc(doc(db, 'farms', 'farm-b'), {
        tenantId: 'farm-b',
        farmName: 'Beta Eggs',
        farmCode: 'BE-02',
        ownerUid: 'owner-b',
        status: 'active',
        schemaVersion: 1,
      });
      await setDoc(doc(db, 'farms', 'farm-b', 'members', 'owner-b'), {
        uid: 'owner-b',
        tenantId: 'farm-b',
        email: 'ownerb@test.local',
        role: 'owner',
        active: true,
        inviteStatus: 'accepted',
        permissions: { ...ALL_PERMISSIONS_TRUE },
        authorizedUnits: ['*'],
        hasAllUnitsAccess: true,
      });
      await setDoc(doc(db, 'farms', 'farm-b', 'batches', 'B1'), {
        tenantId: 'farm-b',
        batchId: 'B1',
        farmId: 2,
        unitId: 'u1',
        buildingName: 'Pen 1',
      });
      await setDoc(doc(db, 'farms', 'farm-b', 'orders', '1'), {
        tenantId: 'farm-b',
        orderType: 'Sale',
        totalAmount: 99000,
      });
      await setDoc(doc(db, 'farms', 'farm-b', 'summaries', 'farmTotals'), {
        tenantId: 'farm-b',
        updatedAt: '2026-01-10',
      });
      await setDoc(doc(db, 'farms', 'farm-b', 'farmConfig', 'info'), {
        tenantId: 'farm-b',
        farmName: 'Beta Eggs',
      });
      await setDoc(doc(db, 'farms', 'farm-b', 'products', 'P1'), {
        tenantId: 'farm-b',
        productId: 1,
        productName: 'Layer Mash',
      });
      await setDoc(doc(db, 'farms', 'farm-b', 'customersVendors', 'C1'), {
        tenantId: 'farm-b',
        customerId: 1,
        companyName: 'Beta Customer',
      });
      await setDoc(doc(db, 'farms', 'farm-b', 'payments', 'PAY1'), {
        tenantId: 'farm-b',
        paymentId: 1,
        amountPaid: 5000,
      });
      await setDoc(doc(db, 'farms', 'farm-b', 'expenses', 'EXP1'), {
        tenantId: 'farm-b',
        expenseId: 1,
        amount: 2500,
      });
      await setDoc(doc(db, 'farms', 'farm-b', 'staff', '1'), {
        tenantId: 'farm-b',
        staffId: 1,
        email: 'limited@test.local',
      });
      await setDoc(doc(db, 'farms', 'farm-b', 'lookups', 'customPositions'), {
        tenantId: 'farm-b',
        items: ['Attendant'],
      });
      await setDoc(doc(db, 'farms', 'farm-b', 'auditLogs', 'LOG1'), {
        tenantId: 'farm-b',
        action: 'create',
        entity: 'batches',
      });

      // Legacy root doc should be inaccessible to clients
      await setDoc(doc(db, 'batches', 'LEGACY_B1'), { batchId: 'LEGACY_B1', buildingName: 'Pen 1' });
    });
  }

  it('denies unauthenticated and unverified users from accessing or creating farms', async () => {
    await seedTwoFarms();
    const unauthDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(unauthDb, 'farms', 'farm-a')));
    await assertFails(getDoc(doc(unauthDb, 'farms', 'farm-a', 'batches', 'B1')));
    await assertFails(getDoc(doc(unauthDb, 'batches', 'LEGACY_B1')));

    const unverifiedDb = testEnv
      .authenticatedContext('new-user', { email: 'new@test.local', email_verified: false })
      .firestore();
    await assertFails(getDoc(doc(unverifiedDb, 'farms', 'farm-a', 'batches', 'B1')));
    const unverifiedBatch = writeBatch(unverifiedDb);
    unverifiedBatch.set(doc(unverifiedDb, 'farms', 'farm-new'), {
      tenantId: 'farm-new',
      farmName: 'Unverified Farm',
      ownerUid: 'new-user',
      status: 'active',
    });
    unverifiedBatch.set(doc(unverifiedDb, 'farms', 'farm-new', 'members', 'new-user'), {
      uid: 'new-user',
      tenantId: 'farm-new',
      role: 'owner',
      active: true,
      inviteStatus: 'accepted',
    });
    await assertFails(unverifiedBatch.commit());
  });

  it('enforces atomic farm + owner member creation and blocks forged ownership', async () => {
    const db = testEnv
      .authenticatedContext('founder-1', { email: 'founder@test.local', email_verified: true })
      .firestore();

    // Missing member doc in batch -> denied
    await assertFails(
      setDoc(doc(db, 'farms', 'farm-1'), {
        tenantId: 'farm-1',
        farmName: 'Founder Poultry',
        ownerUid: 'founder-1',
        status: 'active',
      })
    );

    // Non-owner role in batch -> denied
    const nonOwnerBatch = writeBatch(db);
    nonOwnerBatch.set(doc(db, 'farms', 'farm-2'), {
      tenantId: 'farm-2',
      farmName: 'Founder Poultry',
      ownerUid: 'founder-1',
      status: 'active',
    });
    nonOwnerBatch.set(doc(db, 'farms', 'farm-2', 'members', 'founder-1'), {
      uid: 'founder-1',
      tenantId: 'farm-2',
      role: 'staff',
      active: true,
      inviteStatus: 'accepted',
    });
    await assertFails(nonOwnerBatch.commit());

    // Valid atomic farm + owner creation -> allowed
    const okBatch = writeBatch(db);
    okBatch.set(doc(db, 'farms', 'farm-3'), {
      tenantId: 'farm-3',
      farmName: 'Founder Poultry',
      ownerUid: 'founder-1',
      status: 'active',
    });
    okBatch.set(doc(db, 'farms', 'farm-3', 'members', 'founder-1'), {
      uid: 'founder-1',
      tenantId: 'farm-3',
      role: 'owner',
      active: true,
      inviteStatus: 'accepted',
      permissions: { ...ALL_PERMISSIONS_TRUE },
    });
    await assertSucceeds(okBatch.commit());
  });

  it('strictly isolates reads, lists, writes, deletes, and duplicate doc IDs across farms and denies legacy root paths', async () => {
    await seedTwoFarms();
    const ownerADb = testEnv
      .authenticatedContext('owner-a', { email: 'ownera@test.local', email_verified: true })
      .firestore();
    const ownerBDb = testEnv
      .authenticatedContext('owner-b', { email: 'ownerb@test.local', email_verified: true })
      .firestore();

    // Same business IDs work independently in own farm
    await assertSucceeds(getDoc(doc(ownerADb, 'farms', 'farm-a', 'batches', 'B1')));
    await assertSucceeds(getDoc(doc(ownerADb, 'farms', 'farm-a', 'orders', '1')));
    await assertSucceeds(getDoc(doc(ownerADb, 'farms', 'farm-a', 'summaries', 'farmTotals')));
    await assertSucceeds(getDocs(collection(ownerADb, 'farms', 'farm-a', 'batches')));

    await assertSucceeds(getDoc(doc(ownerBDb, 'farms', 'farm-b', 'batches', 'B1')));
    await assertSucceeds(getDoc(doc(ownerBDb, 'farms', 'farm-b', 'orders', '1')));

    // Cross-tenant reads/lists/writes/deletes denied even knowing exact doc IDs
    await assertFails(getDoc(doc(ownerADb, 'farms', 'farm-b')));
    await assertFails(getDocs(collection(ownerADb, 'farms')));
    await assertFails(getDoc(doc(ownerADb, 'farms', 'farm-b', 'batches', 'B1')));
    await assertFails(getDocs(collection(ownerADb, 'farms', 'farm-b', 'batches')));
    await assertFails(getDoc(doc(ownerADb, 'farms', 'farm-b', 'orders', '1')));
    await assertFails(getDoc(doc(ownerADb, 'farms', 'farm-b', 'summaries', 'farmTotals')));
    await assertFails(getDoc(doc(ownerADb, 'farms', 'farm-b', 'farmConfig', 'info')));
    await assertFails(getDoc(doc(ownerADb, 'farms', 'farm-b', 'products', 'P1')));
    await assertFails(getDoc(doc(ownerADb, 'farms', 'farm-b', 'customersVendors', 'C1')));
    await assertFails(getDoc(doc(ownerADb, 'farms', 'farm-b', 'payments', 'PAY1')));
    await assertFails(getDoc(doc(ownerADb, 'farms', 'farm-b', 'expenses', 'EXP1')));
    await assertFails(getDoc(doc(ownerADb, 'farms', 'farm-b', 'staff', '1')));
    await assertFails(getDoc(doc(ownerADb, 'farms', 'farm-b', 'lookups', 'customPositions')));
    await assertFails(getDoc(doc(ownerADb, 'farms', 'farm-b', 'auditLogs', 'LOG1')));
    await assertFails(
      setDoc(doc(ownerADb, 'farms', 'farm-b', 'batches', 'HACK'), {
        tenantId: 'farm-b',
        batchId: 'HACK',
      })
    );
    await assertFails(updateDoc(doc(ownerADb, 'farms', 'farm-b', 'orders', '1'), { totalAmount: 0 }));
    await assertFails(deleteDoc(doc(ownerADb, 'farms', 'farm-b', 'batches', 'B1')));
    await assertFails(updateDoc(doc(ownerADb, 'farms', 'farm-b'), { farmName: 'Hijacked' }));

    // Own farm root metadata update allowed for admin when ownerUid stays immutable
    await assertSucceeds(updateDoc(doc(ownerADb, 'farms', 'farm-a'), { farmName: 'Alpha Poultry Ltd' }));
    await assertFails(updateDoc(doc(ownerADb, 'farms', 'farm-a'), { ownerUid: 'someone-else' }));

    // Missing, mismatched, or mutated tenantId denied in own farm
    await assertFails(
      setDoc(doc(ownerADb, 'farms', 'farm-a', 'batches', 'B_BAD'), {
        batchId: 'B_BAD',
        buildingName: 'Pen 1',
      })
    );
    await assertFails(
      setDoc(doc(ownerADb, 'farms', 'farm-a', 'batches', 'B_WRONG'), {
        tenantId: 'farm-b',
        batchId: 'B_WRONG',
        buildingName: 'Pen 1',
      })
    );
    await assertFails(updateDoc(doc(ownerADb, 'farms', 'farm-a', 'batches', 'B1'), { tenantId: 'farm-b' }));

    // Legacy root collection path denied
    await assertFails(getDoc(doc(ownerADb, 'batches', 'LEGACY_B1')));
  });

  it('prevents role, permission, unit, and username privilege escalation', async () => {
    await seedTwoFarms();
    const staffADb = testEnv
      .authenticatedContext('staff-a', { email: 'staffa@test.local', email_verified: true })
      .firestore();

    // Non-owner cannot promote self or others to owner/admin
    await assertFails(updateDoc(doc(staffADb, 'farms', 'farm-a', 'members', 'staff-a'), { role: 'owner' }));
    await assertFails(
      setDoc(doc(staffADb, 'farms', 'farm-a', 'members', 'other-user'), {
        uid: 'other-user',
        tenantId: 'farm-a',
        role: 'admin',
        active: true,
        inviteStatus: 'accepted',
        permissions: {},
      })
    );

    // Non-owner with can_manage_permissions cannot grant permissions they do not hold
    await assertFails(
      setDoc(doc(staffADb, 'farms', 'farm-a', 'members', 'other-user'), {
        uid: 'other-user',
        tenantId: 'farm-a',
        role: 'staff',
        active: true,
        inviteStatus: 'accepted',
        permissions: { can_delete_orders: true },
        authorizedUnits: ['u1'],
        hasAllUnitsAccess: false,
      })
    );

    // Non-owner cannot grant all-units access when they only hold Pen 1
    await assertFails(
      setDoc(doc(staffADb, 'farms', 'farm-a', 'members', 'other-user'), {
        uid: 'other-user',
        tenantId: 'farm-a',
        role: 'staff',
        active: true,
        inviteStatus: 'accepted',
        permissions: { can_read_production: true },
        authorizedUnits: ['*'],
        hasAllUnitsAccess: true,
      })
    );

    // Non-owner CAN invite/create non-admin member with a subset of held permissions & units
    await assertSucceeds(
      setDoc(doc(staffADb, 'farms', 'farm-a', 'members', 'other-user'), {
        uid: 'other-user',
        tenantId: 'farm-a',
        role: 'staff',
        active: true,
        inviteStatus: 'accepted',
        permissions: { can_read_production: true },
        authorizedUnits: ['u1'],
        hasAllUnitsAccess: false,
      })
    );

    // Non-owner CAN update non-admin member permissions using held permissions or revocations, NOT unheld permissions
    await assertSucceeds(
      updateDoc(doc(staffADb, 'farms', 'farm-a', 'members', 'other-user'), {
        permissions: { can_read_production: true, can_create_production: true },
      })
    );
    await assertFails(
      updateDoc(doc(staffADb, 'farms', 'farm-a', 'members', 'other-user'), {
        permissions: { can_read_production: true, can_delete_orders: true },
      })
    );
    await assertSucceeds(
      updateDoc(doc(staffADb, 'farms', 'farm-a', 'members', 'other-user'), {
        permissions: {},
      })
    );

    // Staff A cannot touch Farm B usernames or members
    await assertFails(
      setDoc(doc(staffADb, 'usernames', 'farmb.user'), {
        username: 'farmb.user',
        email: 'x@test.local',
        uid: 'staff-a',
        tenantId: 'farm-b',
      })
    );
  });

  it('enforces unit scoping within the same farm', async () => {
    await seedTwoFarms();
    const staffADb = testEnv
      .authenticatedContext('staff-a', { email: 'staffa@test.local', email_verified: true })
      .firestore();

    await assertSucceeds(getDoc(doc(staffADb, 'farms', 'farm-a', 'batches', 'B1')));
    await assertSucceeds(getDoc(doc(staffADb, 'farms', 'farm-a', 'dailyRecords', 'R1')));
    await assertSucceeds(
      setDoc(doc(staffADb, 'farms', 'farm-a', 'dailyRecords', 'R1_NEW'), {
        tenantId: 'farm-a',
        batchId: 'B1',
        unitId: 'u1',
        unitName: 'Pen 1',
      })
    );

    // Pen 2 is outside Staff A's authorizedUnits
    await assertFails(getDoc(doc(staffADb, 'farms', 'farm-a', 'batches', 'B2')));
    await assertFails(getDoc(doc(staffADb, 'farms', 'farm-a', 'dailyRecords', 'R2')));
    await assertFails(
      setDoc(doc(staffADb, 'farms', 'farm-a', 'dailyRecords', 'R2_NEW'), {
        tenantId: 'farm-a',
        batchId: 'B2',
        unitId: 'u2',
        unitName: 'Pen 2',
      })
    );
  });

  it('supports collectionGroup discovery and secure pending invite acceptance', async () => {
    await seedTwoFarms();
    const ownerBDb = testEnv
      .authenticatedContext('owner-b', { email: 'ownerb@test.local', email_verified: true })
      .firestore();
    const staffADb = testEnv
      .authenticatedContext('staff-a', { email: 'staffa@test.local', email_verified: true })
      .firestore();

    // Farm B Owner invites existing Farm A staff by email
    await assertSucceeds(
      setDoc(doc(ownerBDb, 'farms', 'farm-b', 'invites', 'staffa@test.local'), {
        id: 'staffa@test.local',
        tenantId: 'farm-b',
        farmName: 'Beta Eggs',
        email: 'staffa@test.local',
        role: 'manager',
        permissions: { can_read_production: true, can_read_batches: true },
        assignedUnitIds: [],
        authorizedUnits: ['*'],
        hasAllUnitsAccess: true,
        status: 'pending',
        invitedByEmail: 'ownerb@test.local',
      })
    );

    // Staff A discovers memberships and pending invites via collectionGroup queries
    await assertSucceeds(getDocs(query(collectionGroup(staffADb, 'members'), where('uid', '==', 'staff-a'))));
    await assertSucceeds(
      getDocs(
        query(
          collectionGroup(staffADb, 'invites'),
          where('email', '==', 'staffa@test.local'),
          where('status', '==', 'pending')
        )
      )
    );

    // Cannot escalate role when claiming invite
    await assertFails(
      setDoc(doc(staffADb, 'farms', 'farm-b', 'members', 'staff-a'), {
        uid: 'staff-a',
        tenantId: 'farm-b',
        email: 'staffa@test.local',
        role: 'owner',
        active: true,
        inviteStatus: 'accepted',
        permissions: { can_read_production: true, can_read_batches: true },
      })
    );

    // Claiming matching role & permissions succeeds
    await assertSucceeds(
      setDoc(doc(staffADb, 'farms', 'farm-b', 'members', 'staff-a'), {
        uid: 'staff-a',
        tenantId: 'farm-b',
        email: 'staffa@test.local',
        role: 'manager',
        active: true,
        inviteStatus: 'accepted',
        permissions: { can_read_production: true, can_read_batches: true },
        assignedUnitIds: [],
        authorizedUnits: ['*'],
        hasAllUnitsAccess: true,
      })
    );

    // Limited invite cannot escalate unit scope or tamper with staff accountRole
    const limitedDb = testEnv
      .authenticatedContext('limited-1', { email: 'limited@test.local', email_verified: true })
      .firestore();
    await assertSucceeds(
      setDoc(doc(ownerBDb, 'farms', 'farm-b', 'invites', 'limited@test.local'), {
        id: 'limited@test.local',
        tenantId: 'farm-b',
        farmName: 'Beta Eggs',
        email: 'limited@test.local',
        staffProfileId: '1',
        role: 'staff',
        permissions: { can_read_production: true },
        assignedUnitIds: ['u1'],
        authorizedUnits: ['u1', 'Pen 1'],
        hasAllUnitsAccess: false,
        status: 'pending',
        invitedByEmail: 'ownerb@test.local',
      })
    );
    await assertFails(
      setDoc(doc(limitedDb, 'farms', 'farm-b', 'members', 'limited-1'), {
        uid: 'limited-1',
        tenantId: 'farm-b',
        email: 'limited@test.local',
        role: 'staff',
        active: true,
        inviteStatus: 'accepted',
        permissions: { can_read_production: true },
        assignedUnitIds: ['u1'],
        authorizedUnits: ['*'],
        hasAllUnitsAccess: true,
      })
    );
    await assertFails(
      updateDoc(doc(limitedDb, 'farms', 'farm-b', 'staff', '1'), {
        tenantId: 'farm-b',
        authUid: 'limited-1',
        inviteStatus: 'accepted',
        accountActive: true,
        accountRole: 'owner',
      })
    );
    const validAcceptBatch = writeBatch(limitedDb);
    validAcceptBatch.set(doc(limitedDb, 'farms', 'farm-b', 'members', 'limited-1'), {
      uid: 'limited-1',
      tenantId: 'farm-b',
      email: 'limited@test.local',
      role: 'staff',
      active: true,
      inviteStatus: 'accepted',
      permissions: { can_read_production: true },
      assignedUnitIds: ['u1'],
      authorizedUnits: ['u1', 'Pen 1'],
      hasAllUnitsAccess: false,
    });
    validAcceptBatch.update(doc(limitedDb, 'farms', 'farm-b', 'staff', '1'), {
      tenantId: 'farm-b',
      authUid: 'limited-1',
      inviteStatus: 'accepted',
      accountActive: true,
      accountRole: 'staff',
    });
    validAcceptBatch.update(doc(limitedDb, 'farms', 'farm-b', 'invites', 'limited@test.local'), {
      tenantId: 'farm-b',
      status: 'accepted',
      acceptedByUid: 'limited-1',
    });
    await assertSucceeds(validAcceptBatch.commit());
  });
});
