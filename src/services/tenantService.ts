import {
  collectionGroup,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db } from '../lib/firebase';
import type { FarmInvite, FarmMembership, FarmSummaries, TenantFarm } from '../types/farm';
import type { FarmInfo } from '../types/farmConfig';
import { ALL_PERMISSIONS_TRUE } from '../types/permissions';
import {
  DEFAULT_FARM_INFO,
  DEFAULT_GENERAL_SETTINGS,
  makeDefaultSections,
  makeDefaultStructure,
} from './farmConfigService';
import {
  assertValidTenantId,
  generateDefaultFarmCode,
  generateTenantId,
  tenantDoc,
} from './tenantPaths';

export interface RegisterFarmInput {
  farmName: string;
  farmCode?: string;
  ownerDisplayName?: string;
  phone?: string;
  address?: string;
  currencySymbol?: string;
}

function emptySummaries(tenantId: string): FarmSummaries & { tenantId: string } {
  return {
    tenantId,
    updatedAt: new Date().toISOString(),
    counts: {
      batches: 0,
      dailyRecords: 0,
      orders: 0,
      payments: 0,
      customers: 0,
      expenses: 0,
    },
    batchBalances: {},
    eggStoreByPen: {},
    feedLots: {},
    medLots: {},
    customerBalances: {},
    batchFinancials: {},
    financeTotals: {
      totalSales: 0,
      totalPurchases: 0,
      totalExpenses: 0,
      totalPaymentsReceived: 0,
      totalPaymentsMade: 0,
      bankInflow: 0,
      cashInflow: 0,
      bankOutflow: 0,
      cashOutflow: 0,
    },
  };
}

export async function createFarmWithOwner(
  fbUser: User,
  input: RegisterFarmInput
): Promise<{ tenantId: string; farm: TenantFarm; membership: FarmMembership }> {
  if (!fbUser.emailVerified) {
    throw new Error('Verify your email address before registering a farm.');
  }
  const cleanName = input.farmName.trim();
  if (cleanName.length < 2) {
    throw new Error('Enter a farm name of at least 2 characters.');
  }

  const tenantId = assertValidTenantId(generateTenantId(cleanName));
  const farmCode = (input.farmCode || '').trim().toUpperCase() || generateDefaultFarmCode(cleanName);
  const emailLower = (fbUser.email || '').trim().toLowerCase();
  const displayName = (input.ownerDisplayName || fbUser.displayName || emailLower || 'Farm Owner').trim();
  const nowIso = new Date().toISOString();

  const farmPayload: TenantFarm = {
    tenantId,
    farmName: cleanName,
    farmCode,
    ownerUid: fbUser.uid,
    status: 'active',
    schemaVersion: 1,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const membershipPayload: FarmMembership = {
    uid: fbUser.uid,
    tenantId,
    email: emailLower,
    displayName,
    role: 'owner',
    active: true,
    inviteStatus: 'accepted',
    permissions: { ...ALL_PERMISSIONS_TRUE },
    assignedUnitIds: [],
    authorizedUnits: ['*'],
    hasAllUnitsAccess: true,
    createdAt: nowIso,
    acceptedAt: serverTimestamp(),
  };

  // Step 1: Atomic batch creating farm root + owner membership (enforced by rules getAfter/existsAfter)
  const onboardingBatch = writeBatch(db);
  onboardingBatch.set(doc(db, 'farms', tenantId), farmPayload);
  onboardingBatch.set(tenantDoc('members', fbUser.uid, tenantId), membershipPayload);
  await onboardingBatch.commit();

  // Step 2: Seed starter tenant-scoped configuration and summary counters
  const infoPayload: FarmInfo & { tenantId: string } = {
    ...DEFAULT_FARM_INFO,
    tenantId,
    farmName: cleanName,
    farmCode,
    address: (input.address || '').trim(),
    headquartersAddress: (input.address || '').trim(),
    phone: (input.phone || '').trim(),
    mobile: (input.phone || '').trim(),
    email: emailLower,
    operationalStatus: 'Active',
    updatedAt: nowIso,
  };

  const settingsPayload = {
    ...DEFAULT_GENERAL_SETTINGS,
    currencySymbol: (input.currencySymbol || DEFAULT_GENERAL_SETTINGS.currencySymbol).trim() || '₦',
    tenantId,
    updatedAt: nowIso,
  };

  const configBatch = writeBatch(db);
  configBatch.set(tenantDoc('farmConfig', 'info', tenantId), infoPayload);
  configBatch.set(tenantDoc('farmConfig', 'settings', tenantId), settingsPayload);
  configBatch.set(tenantDoc('farmConfig', 'structure', tenantId), {
    tenantId,
    items: makeDefaultStructure({}),
    updatedAt: nowIso,
  });
  configBatch.set(tenantDoc('farmConfig', 'sections', tenantId), {
    tenantId,
    ...makeDefaultSections({}),
  });
  configBatch.set(tenantDoc('summaries', 'farmTotals', tenantId), emptySummaries(tenantId));
  configBatch.set(
    doc(db, 'users', fbUser.uid),
    {
      uid: fbUser.uid,
      email: emailLower,
      displayName,
      defaultTenantId: tenantId,
      lastSeenAt: serverTimestamp(),
    },
    { merge: true }
  );
  await configBatch.commit();

  return {
    tenantId,
    farm: farmPayload,
    membership: {
      ...membershipPayload,
      farmName: cleanName,
      farmCode,
      farmStatus: 'active',
    },
  };
}

export async function fetchUserFarmMemberships(uid: string): Promise<FarmMembership[]> {
  const memberQuery = query(collectionGroup(db, 'members'), where('uid', '==', uid));
  const snap = await getDocs(memberQuery);

  const rawMemberships = snap.docs
    .map((memberSnap) => {
      const parentFarm = memberSnap.ref.parent.parent;
      const pathTenantId = parentFarm?.id;
      const data = memberSnap.data() as FarmMembership;
      const tenantId = data.tenantId || pathTenantId || '';
      if (!tenantId || (pathTenantId && pathTenantId !== tenantId)) return null;
      return { ...data, uid: data.uid || memberSnap.id, tenantId } as FarmMembership;
    })
    .filter((m): m is FarmMembership => Boolean(m));

  const hydrated = await Promise.all(
    rawMemberships.map(async (membership) => {
      try {
        const farmSnap = await getDoc(doc(db, 'farms', membership.tenantId));
        if (!farmSnap.exists()) return null;
        const farm = farmSnap.data() as TenantFarm;
        return {
          ...membership,
          farmName: farm.farmName || membership.tenantId,
          farmCode: farm.farmCode || '',
          farmStatus: farm.status || 'active',
        } as FarmMembership;
      } catch {
        return null;
      }
    })
  );

  return hydrated
    .filter((m): m is FarmMembership => Boolean(m))
    .sort((a, b) => (a.farmName || a.tenantId).localeCompare(b.farmName || b.tenantId));
}

export async function fetchPendingInvitesForEmail(email: string): Promise<FarmInvite[]> {
  const emailLower = email.trim().toLowerCase();
  if (!emailLower) return [];
  try {
    const inviteQuery = query(
      collectionGroup(db, 'invites'),
      where('email', '==', emailLower),
      where('status', '==', 'pending')
    );
    const snap = await getDocs(inviteQuery);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FarmInvite, 'id'>) }));
  } catch {
    return [];
  }
}

export async function acceptPendingFarmInvite(fbUser: User, invite: FarmInvite): Promise<void> {
  if (!fbUser.emailVerified || !fbUser.email) {
    throw new Error('Verify your email address before accepting a farm invitation.');
  }
  const emailLower = fbUser.email.trim().toLowerCase();
  if (emailLower !== invite.email.trim().toLowerCase()) {
    throw new Error('This invitation was issued for a different email address.');
  }

  const tenantId = assertValidTenantId(invite.tenantId);
  const nowIso = new Date().toISOString();
  const acceptedAt = serverTimestamp();

  const memberPayload: FarmMembership = {
    uid: fbUser.uid,
    tenantId,
    email: emailLower,
    username: invite.username,
    staffId: invite.staffId ?? null,
    staffProfileId: invite.staffProfileId,
    displayName: invite.displayName || fbUser.displayName || emailLower,
    role: invite.role,
    active: true,
    inviteStatus: 'accepted',
    permissions: invite.permissions ?? {},
    assignedUnitIds: invite.assignedUnitIds ?? [],
    authorizedUnits: invite.authorizedUnits ?? [],
    hasAllUnitsAccess: Boolean(invite.hasAllUnitsAccess),
    acceptedAt,
    createdAt: nowIso,
  };

  const batch = writeBatch(db);
  batch.set(tenantDoc('members', fbUser.uid, tenantId), memberPayload);
  batch.set(
    tenantDoc('invites', invite.id, tenantId),
    { status: 'accepted', acceptedAt, acceptedByUid: fbUser.uid, tenantId },
    { merge: true }
  );
  if (invite.staffProfileId) {
    batch.set(
      tenantDoc('staff', invite.staffProfileId, tenantId),
      {
        tenantId,
        authUid: fbUser.uid,
        inviteStatus: 'accepted',
        acceptedAt,
        accountActive: true,
        accountRole: invite.role,
      },
      { merge: true }
    );
  }
  await batch.commit();
  await setDoc(
    doc(db, 'users', fbUser.uid),
    {
      uid: fbUser.uid,
      email: emailLower,
      displayName: memberPayload.displayName,
      defaultTenantId: tenantId,
      emailChangeRequest: deleteField(),
      lastSeenAt: acceptedAt,
    },
    { merge: true }
  ).catch(() => {});
}
