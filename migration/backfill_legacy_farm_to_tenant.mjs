#!/usr/bin/env node
/**
 * Backfill the existing single-farm Firestore dataset into tenant-scoped paths.
 *
 * Canonical destination:
 *   farms/{tenantId}
 *   farms/{tenantId}/members/{uid}
 *   farms/{tenantId}/{collectionName}/{legacyDocumentId}
 *   usernames/{username}.tenantId (stamped on existing farm usernames)
 *
 * The script copies (does not delete or modify) legacy root farm collections.
 * Every copied farm record gets a string `tenantId`. Existing `farmId` fields
 * (for example the legacy numeric Batch.farmId) are preserved unchanged.
 *
 * Defaults to read-only dry-run. Apply to the emulator with:
 *   node migration/backfill_legacy_farm_to_tenant.mjs --tenant-id farmbookng-legacy --owner-uid FIREBASE_AUTH_UID --farm-name "Farm Book Ng" --apply --emulator
 *
 * Or resolve owner UID from Firebase Auth / users by email:
 *   node migration/backfill_legacy_farm_to_tenant.mjs --tenant-id farmbookng-legacy --owner-email owner@yourfarm.com --project-id farmbookng
 *
 * Apply to production only after a verified Firestore export/backup:
 *   node migration/backfill_legacy_farm_to_tenant.mjs --tenant-id farmbookng-legacy --owner-email owner@yourfarm.com --apply --project-id farmbookng --confirm-project-id farmbookng --confirm-tenant-id farmbookng-legacy --confirm-backup
 *
 * Optional: if legacy Auth accounts for this farm were never email-verified, pass
 * --verify-existing-auth-emails alongside --apply so existing active users can
 * sign in under the tenant rules (`request.auth.token.email_verified == true`).
 *
 * Production execution uses Application Default Credentials (for example
 * GOOGLE_APPLICATION_CREDENTIALS or gcloud ADC). This script intentionally
 * does not deploy rules, delete legacy data, or remove authentication profiles.
 */
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import {
  BACKFILL_TOOL_ID,
  buildFarmRootPayload,
  buildMemberPayload,
  buildScopedDocPayload,
  chunk,
  estimateBytes,
  LEGACY_COLLECTIONS,
  MAX_ESTIMATED_DOCUMENT_BYTES,
  planUsernameStamp,
  TENANT_ID_PATTERN,
} from './backfill_helpers.mjs';

const WRITE_CHUNK_SIZE = 400;
const rawArgs = process.argv.slice(2);

function argument(name, fallback = undefined) {
  const index = rawArgs.indexOf(name);
  return index >= 0 && index + 1 < rawArgs.length ? rawArgs[index + 1] : fallback;
}
function hasFlag(name) {
  return rawArgs.includes(name);
}
function fail(message) {
  console.error(`\nERROR: ${message}\n`);
  process.exitCode = 1;
  throw new Error(message);
}

const tenantId = argument('--tenant-id');
const suppliedOwnerUid = argument('--owner-uid');
const suppliedOwnerEmail = argument('--owner-email');
const suppliedFarmName = argument('--farm-name');
const projectId = argument('--project-id', process.env.FIREBASE_PROJECT_ID || 'farmbookng');
const apply = hasFlag('--apply');
const emulator = hasFlag('--emulator');
const dryRun = !apply || hasFlag('--dry-run');
const verifyExistingAuthEmails = hasFlag('--verify-existing-auth-emails');

if (!tenantId || !TENANT_ID_PATTERN.test(tenantId)) {
  fail('Provide --tenant-id using 2–80 letters, numbers, hyphens, or underscores.');
}
if (!suppliedOwnerUid && !suppliedOwnerEmail) {
  fail('Provide the existing farm owner with --owner-uid <UID> or --owner-email <EMAIL>.');
}
if (suppliedOwnerUid && suppliedOwnerUid.includes('/')) {
  fail('Invalid --owner-uid: must not contain "/".');
}
if (apply && hasFlag('--dry-run')) {
  fail('Choose either --dry-run or --apply, not both.');
}
if (verifyExistingAuthEmails && dryRun) {
  console.log('Note: --verify-existing-auth-emails only runs when --apply is passed (dry-run reports unverified users only).');
}
if (apply && !emulator) {
  if (!hasFlag('--confirm-backup')) {
    fail('Production apply requires --confirm-backup after a verified Firestore export/backup.');
  }
  if (argument('--confirm-project-id') !== projectId) {
    fail('Production apply requires --confirm-project-id to exactly match --project-id.');
  }
  if (argument('--confirm-tenant-id') !== tenantId) {
    fail('Production apply requires --confirm-tenant-id to exactly match --tenant-id.');
  }
}
if (emulator) {
  process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9099';
}

if (!getApps().length) {
  initializeApp({
    projectId,
    ...(emulator ? {} : { credential: applicationDefault() }),
  });
}
const firestore = getFirestore();
const auth = getAuth();

const migrationMarker = {
  tool: BACKFILL_TOOL_ID,
  sourceProjectId: projectId,
  tenantId,
};

async function readCollection(name) {
  const snapshot = await firestore.collection(name).get();
  return snapshot.docs;
}

async function resolveOwnerUid(legacyUsers) {
  if (suppliedOwnerUid) return suppliedOwnerUid;
  const emailLower = suppliedOwnerEmail.trim().toLowerCase();
  const userDocMatch = legacyUsers.find(
    (docSnap) => String(docSnap.data()?.email || '').trim().toLowerCase() === emailLower
  );
  if (userDocMatch) return userDocMatch.id;
  try {
    const authRecord = await auth.getUserByEmail(emailLower);
    return authRecord.uid;
  } catch (error) {
    fail(`Could not resolve --owner-email "${emailLower}" in Firestore users/ or Firebase Auth: ${error?.message || error}`);
  }
}

async function fetchAuthUsersMap(uids) {
  const map = new Map();
  if (!uids.length) return { map, authAvailable: true };
  try {
    for (const uidGroup of chunk(uids, 100)) {
      const result = await auth.getUsers(uidGroup.map((uid) => ({ uid })));
      for (const userRecord of result.users) {
        map.set(userRecord.uid, userRecord);
      }
    }
    return { map, authAvailable: true };
  } catch (error) {
    console.warn(`Warning: Could not query Firebase Auth user records (${error?.message || error}). Skipping Auth email/verification inspection.`);
    return { map, authAvailable: false };
  }
}

async function inspectDestinations(entries) {
  const results = [];
  for (const group of chunk(entries, 250)) {
    const snapshots = await firestore.getAll(...group.map((entry) => entry.ref));
    group.forEach((entry, index) => {
      const snapshot = snapshots[index];
      if (!snapshot.exists) {
        results.push({ entry, state: 'new' });
        return;
      }
      const data = snapshot.data() || {};
      const marker = data._tenantBackfill;
      const copied = data.tenantId === tenantId
        && marker?.tool === migrationMarker.tool
        && marker?.sourcePath === entry.sourcePath;
      results.push({ entry, state: copied ? 'already-copied' : 'conflict' });
    });
  }
  return results;
}

async function main() {
  const farmRef = firestore.collection('farms').doc(tenantId);
  const [legacyInfo, legacyStructure, legacyUsers, legacyUsernames, ...legacySnapshots] = await Promise.all([
    firestore.collection('farmConfig').doc('info').get(),
    firestore.collection('farmConfig').doc('structure').get(),
    readCollection('users'),
    readCollection('usernames'),
    ...LEGACY_COLLECTIONS.map(readCollection),
  ]);

  const ownerUid = await resolveOwnerUid(legacyUsers);
  const farmInfo = legacyInfo.exists ? legacyInfo.data() || {} : {};
  const farmUnits = Array.isArray(legacyStructure.data()?.items) ? legacyStructure.data().items : [];
  const farmName = suppliedFarmName || farmInfo.farmName;
  if (!farmName || typeof farmName !== 'string') {
    fail('Could not read farmConfig/info.farmName. Pass the current farm name with --farm-name.');
  }

  const createOperations = [];
  const updateOperations = [];
  const collectionStats = [];
  const conflicts = [];
  const oversized = [];

  const farmTarget = await farmRef.get();
  let farmState = 'new';
  if (farmTarget.exists) {
    const data = farmTarget.data() || {};
    if (
      data.tenantId === tenantId
      && data._tenantBackfill?.tool === migrationMarker.tool
      && data._tenantBackfill?.sourceProjectId === projectId
    ) {
      farmState = 'already-copied';
    } else {
      farmState = 'conflict';
      conflicts.push(`farms/${tenantId} already exists without this backfill marker`);
    }
  }
  if (farmState === 'new') {
    createOperations.push({
      kind: 'farm',
      ref: farmRef,
      sourcePath: 'farmConfig/info',
      data: buildFarmRootPayload({
        tenantId,
        farmName,
        farmCode: farmInfo.farmCode || '',
        ownerUid,
        nowIso: new Date().toISOString(),
        migrationMarker,
      }),
    });
  }

  const staffByAuthUid = new Map();
  for (let index = 0; index < LEGACY_COLLECTIONS.length; index += 1) {
    const collectionName = LEGACY_COLLECTIONS[index];
    const sourceDocs = legacySnapshots[index];
    const candidates = [];
    let newCount = 0;
    let alreadyCopiedCount = 0;

    for (const sourceDoc of sourceDocs) {
      const sourcePath = `${collectionName}/${sourceDoc.id}`;
      const sourceData = sourceDoc.data();
      if (collectionName === 'staff' && sourceData.authUid) {
        staffByAuthUid.set(sourceData.authUid, { id: sourceDoc.id, ...sourceData });
      }
      if (sourceData.tenantId && sourceData.tenantId !== tenantId) {
        conflicts.push(`${sourcePath} already declares tenantId=${sourceData.tenantId}`);
        continue;
      }
      const payload = buildScopedDocPayload({
        sourceData,
        tenantId,
        sourcePath,
        migrationMarker,
      });
      const byteSize = estimateBytes(payload);
      if (byteSize > MAX_ESTIMATED_DOCUMENT_BYTES) {
        oversized.push(`${sourcePath} (~${Math.ceil(byteSize / 1024)} KiB)`);
        continue;
      }
      const targetRef = farmRef.collection(collectionName).doc(sourceDoc.id);
      candidates.push({ kind: collectionName, ref: targetRef, sourcePath, data: payload });
    }

    const destinationStates = await inspectDestinations(candidates);
    for (const { entry, state } of destinationStates) {
      if (state === 'conflict') {
        conflicts.push(`farms/${tenantId}/${collectionName}/${entry.ref.id} already exists and is not marked as this source copy`);
        continue;
      }
      if (state === 'already-copied') {
        alreadyCopiedCount += 1;
        continue;
      }
      newCount += 1;
      createOperations.push(entry);
    }
    collectionStats.push({
      collection: collectionName,
      source: sourceDocs.length,
      new: newCount,
      alreadyCopied: alreadyCopiedCount,
    });
  }

  const usersByUid = new Map(legacyUsers.map((docSnapshot) => [docSnapshot.id, docSnapshot]));
  const memberUids = new Set([...usersByUid.keys(), ownerUid]);
  const { map: authUsersByUid, authAvailable } = await fetchAuthUsersMap([...memberUids]);

  const memberCandidates = [];
  const unverifiedMembers = [];
  let newMembers = 0;
  let alreadyCopiedMembers = 0;

  for (const uid of memberUids) {
    const userSnapshot = usersByUid.get(uid);
    const userData = userSnapshot?.data() || {};
    const authUser = authUsersByUid.get(uid) || null;
    const staffMatch = staffByAuthUid.get(uid) || null;
    const sourcePath = userSnapshot ? `users/${uid}` : `owner-uid:${uid}`;
    const memberRef = farmRef.collection('members').doc(uid);

    const memberData = buildMemberPayload({
      uid,
      tenantId,
      ownerUid,
      userData,
      staffMatch,
      authUser,
      farmUnits,
      migrationMarker,
      sourcePath,
    });

    if (authAvailable && authUser && !authUser.emailVerified && memberData.active && authUser.email) {
      unverifiedMembers.push({ uid, email: authUser.email, role: memberData.role });
    }

    if (estimateBytes(memberData) > MAX_ESTIMATED_DOCUMENT_BYTES) {
      oversized.push(`users/${uid} membership (~${Math.ceil(estimateBytes(memberData) / 1024)} KiB)`);
      continue;
    }
    memberCandidates.push({ kind: 'members', ref: memberRef, sourcePath, data: memberData });
  }

  for (const { entry, state } of await inspectDestinations(memberCandidates)) {
    if (state === 'conflict') {
      conflicts.push(`farms/${tenantId}/members/${entry.ref.id} already exists and is not marked as this source membership`);
      continue;
    }
    if (state === 'already-copied') {
      alreadyCopiedMembers += 1;
      continue;
    }
    newMembers += 1;
    createOperations.push(entry);
  }

  let newUsernames = 0;
  let alreadyStampedUsernames = 0;
  for (const usernameDoc of legacyUsernames) {
    const plan = planUsernameStamp({
      usernameId: usernameDoc.id,
      data: usernameDoc.data(),
      memberUids,
      tenantId,
      migrationMarker,
    });
    if (plan.status === 'conflict') {
      conflicts.push(plan.reason);
    } else if (plan.status === 'already-stamped') {
      alreadyStampedUsernames += 1;
    } else if (plan.status === 'stamp') {
      newUsernames += 1;
      updateOperations.push({
        kind: 'usernames',
        ref: usernameDoc.ref,
        data: plan.patch,
      });
    }
  }

  console.log(`\nTenant backfill ${dryRun ? '(DRY RUN — no writes)' : '(APPLY)'}`);
  console.log(`Project: ${projectId}${emulator ? ' (Firestore + Auth emulators)' : ''}`);
  console.log(`Farm: ${farmName}${farmInfo.farmCode ? ` (${farmInfo.farmCode})` : ''}`);
  console.log(`Tenant ID: ${tenantId}`);
  console.log(`Owner UID: ${ownerUid}`);
  console.log(`Farm document: ${farmState}`);
  console.table(collectionStats);
  console.log(`Memberships: ${memberUids.size} source users/owner; ${newMembers} new; ${alreadyCopiedMembers} already copied`);
  console.log(`Usernames: ${legacyUsernames.length} total; ${newUsernames} to stamp with tenantId; ${alreadyStampedUsernames} already stamped`);
  if (authAvailable) {
    console.log(`Auth email verification: ${unverifiedMembers.length} active member(s) currently unverified in Firebase Auth`);
    unverifiedMembers.slice(0, 20).forEach((m) => console.log(` - ${m.email} (${m.uid}, role: ${m.role})`));
  }
  console.log(`Planned Firestore writes: ${createOperations.length} creates, ${updateOperations.length} username updates`);

  if (conflicts.length) {
    console.error(`\nConflicts found (${conflicts.length}); no writes were made.`);
    conflicts.slice(0, 30).forEach((item) => console.error(` - ${item}`));
    if (conflicts.length > 30) console.error(` - …and ${conflicts.length - 30} more`);
    fail('Resolve destination conflicts before applying.');
  }
  if (oversized.length) {
    console.error(`\nDocuments near Firestore's size limit (${oversized.length}); no writes were made.`);
    oversized.slice(0, 30).forEach((item) => console.error(` - ${item}`));
    if (oversized.length > 30) console.error(` - …and ${oversized.length - 30} more`);
    fail('Review oversized records and migrate them separately before applying.');
  }

  if (dryRun) {
    console.log('\nDry run complete. The source root collections were not changed.');
    console.log('To write to the emulator, rerun with --apply --emulator.');
    console.log('To write to production, use --apply --confirm-backup plus matching --confirm-project-id and --confirm-tenant-id flags after a verified backup.');
    if (unverifiedMembers.length > 0) {
      console.log('To mark unverified existing active Auth accounts as verified during cutover, also pass --verify-existing-auth-emails alongside --apply.');
    }
    return;
  }

  for (const operationsInChunk of chunk(createOperations, WRITE_CHUNK_SIZE)) {
    const batch = firestore.batch();
    for (const operation of operationsInChunk) {
      batch.create(operation.ref, operation.data);
    }
    await batch.commit();
  }

  for (const operationsInChunk of chunk(updateOperations, WRITE_CHUNK_SIZE)) {
    const batch = firestore.batch();
    for (const operation of operationsInChunk) {
      batch.set(operation.ref, operation.data, { merge: true });
    }
    await batch.commit();
  }

  let verifiedCount = 0;
  if (verifyExistingAuthEmails && unverifiedMembers.length > 0) {
    for (const member of unverifiedMembers) {
      await auth.updateUser(member.uid, { emailVerified: true });
      verifiedCount += 1;
    }
  }

  console.log(`\nBackfill complete. Created ${createOperations.length} farm-scoped documents and stamped ${updateOperations.length} username records.`);
  if (verifyExistingAuthEmails) {
    console.log(`Marked ${verifiedCount} existing active Firebase Auth user(s) as emailVerified: true.`);
  }
  console.log(`Legacy root collections remain untouched for rollback: ${LEGACY_COLLECTIONS.join(', ')}.`);
  console.log('Re-run in dry-run mode to verify the target copies are recognized as already copied.');
}

main().catch((error) => {
  if (process.exitCode !== 1) {
    console.error(error?.stack || error);
    process.exitCode = 1;
  }
});
