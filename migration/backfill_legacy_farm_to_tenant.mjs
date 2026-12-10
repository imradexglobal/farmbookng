#!/usr/bin/env node
/**
 * Backfill the existing single-farm Firestore dataset into tenant-scoped paths.
 *
 * Canonical destination:
 *   farms/{tenantId}
 *   farms/{tenantId}/members/{uid}
 *   farms/{tenantId}/{collectionName}/{legacyDocumentId}
 *
 * The script copies (does not delete or modify) legacy root documents. Every
 * copied farm record gets a string `tenantId`. Existing `farmId` fields (for
 * example the legacy numeric Batch.farmId) are preserved unchanged.
 *
 * Defaults to read-only dry-run. Apply to the emulator with:
 *   node migration/backfill_legacy_farm_to_tenant.mjs --tenant-id farmbookng-legacy --owner-uid FIREBASE_AUTH_UID --farm-name "Farm Book Ng" --apply --emulator
 *
 * Apply to production only after a verified Firestore export/backup:
 *   node migration/backfill_legacy_farm_to_tenant.mjs --tenant-id farmbookng-legacy --owner-uid FIREBASE_AUTH_UID --apply --project-id farmbookng --confirm-project-id farmbookng --confirm-tenant-id farmbookng-legacy --confirm-backup
 *
 * Production execution uses Application Default Credentials (for example
 * GOOGLE_APPLICATION_CREDENTIALS or gcloud ADC). This script intentionally
 * does not deploy rules, delete legacy data, or change authentication profiles.
 */
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const LEGACY_COLLECTIONS = [
  'auditLogs',
  'batches',
  'customersVendors',
  'dailyRecords',
  'expenses',
  'farmConfig',
  'feedStockAdjustments',
  'lookups',
  'orders',
  'payments',
  'products',
  'staff',
  'stockMovements',
  'summaries',
  'targetProduction',
];
const WRITE_CHUNK_SIZE = 400;
const MAX_ESTIMATED_DOCUMENT_BYTES = 900 * 1024;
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
const ownerUid = argument('--owner-uid');
const suppliedFarmName = argument('--farm-name');
const projectId = argument('--project-id', process.env.FIREBASE_PROJECT_ID || 'farmbookng');
const apply = hasFlag('--apply');
const emulator = hasFlag('--emulator');
const dryRun = !apply || hasFlag('--dry-run');

if (!tenantId || !/^[A-Za-z0-9_-]{2,80}$/.test(tenantId)) {
  fail('Provide --tenant-id using 2–80 letters, numbers, hyphens, or underscores.');
}
if (!ownerUid || ownerUid.includes('/')) {
  fail('Provide the existing farm owner’s Firebase Auth UID with --owner-uid.');
}
if (apply && hasFlag('--dry-run')) {
  fail('Choose either --dry-run or --apply, not both.');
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
}

if (!getApps().length) {
  initializeApp({
    projectId,
    ...(emulator ? {} : { credential: applicationDefault() }),
  });
}
const firestore = getFirestore();

const migrationMarker = {
  tool: 'backfill_legacy_farm_to_tenant_v1',
  sourceProjectId: projectId,
  tenantId,
};

function estimateBytes(value) {
  try {
    return Buffer.byteLength(JSON.stringify(value), 'utf8');
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function chunk(items, size) {
  const result = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

async function readCollection(name) {
  const snapshot = await firestore.collection(name).get();
  return snapshot.docs;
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
  const [legacyInfo, legacyUsers, ...legacySnapshots] = await Promise.all([
    firestore.collection('farmConfig').doc('info').get(),
    readCollection('users'),
    ...LEGACY_COLLECTIONS.map(readCollection),
  ]);
  const farmInfo = legacyInfo.exists ? legacyInfo.data() || {} : {};
  const farmName = suppliedFarmName || farmInfo.farmName;
  if (!farmName || typeof farmName !== 'string') {
    fail('Could not read farmConfig/info.farmName. Pass the current farm name with --farm-name.');
  }

  const operations = [];
  const collectionStats = [];
  const conflicts = [];
  const oversized = [];

  const farmTarget = await farmRef.get();
  let farmState = 'new';
  if (farmTarget.exists) {
    const data = farmTarget.data() || {};
    if (
      data.tenantId === tenantId &&
      data._tenantBackfill?.tool === migrationMarker.tool &&
      data._tenantBackfill?.sourceProjectId === projectId
    ) {
      farmState = 'already-copied';
    } else {
      farmState = 'conflict';
      conflicts.push(`farms/${tenantId} already exists without this backfill marker`);
    }
  }
  if (farmState === 'new') {
    operations.push({
      kind: 'farm',
      ref: farmRef,
      sourcePath: `farmConfig/info`,
      data: {
        tenantId,
        farmName,
        farmCode: farmInfo.farmCode || '',
        ownerUid,
        status: 'active',
        schemaVersion: 1,
        createdAt: new Date().toISOString(),
        _tenantBackfill: {
          ...migrationMarker,
          sourcePath: 'farmConfig/info',
        },
      },
    });
  }

  for (let index = 0; index < LEGACY_COLLECTIONS.length; index += 1) {
    const collectionName = LEGACY_COLLECTIONS[index];
    const sourceDocs = legacySnapshots[index];
    const candidates = [];
    let newCount = 0;
    let alreadyCopiedCount = 0;
    for (const sourceDoc of sourceDocs) {
      const sourcePath = `${collectionName}/${sourceDoc.id}`;
      const sourceData = sourceDoc.data();
      if (sourceData.tenantId && sourceData.tenantId !== tenantId) {
        conflicts.push(`${sourcePath} already declares tenantId=${sourceData.tenantId}`);
        continue;
      }
      const payload = {
        ...sourceData,
        tenantId,
        _tenantBackfill: {
          ...migrationMarker,
          sourcePath,
        },
      };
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
        const sourceId = entry.ref.id;
        conflicts.push(`farms/${tenantId}/${collectionName}/${sourceId} already exists and is not marked as this source copy`);
        continue;
      }
      if (state === 'already-copied') {
        alreadyCopiedCount += 1;
        continue;
      }
      newCount += 1;
      operations.push(entry);
    }
    collectionStats.push({ collection: collectionName, source: sourceDocs.length, new: newCount, alreadyCopied: alreadyCopiedCount });
  }

  const usersByUid = new Map(legacyUsers.map((docSnapshot) => [docSnapshot.id, docSnapshot]));
  const memberUids = new Set([...usersByUid.keys(), ownerUid]);
  const memberCandidates = [];
  let newMembers = 0;
  let alreadyCopiedMembers = 0;
  for (const uid of memberUids) {
    const userSnapshot = usersByUid.get(uid);
    const userData = userSnapshot?.data() || {};
    const sourcePath = userSnapshot ? `users/${uid}` : `owner-uid:${uid}`;
    const isOwner = uid === ownerUid;
    const memberRef = farmRef.collection('members').doc(uid);
    const memberData = {
      ...userData,
      uid,
      tenantId,
      role: isOwner ? 'owner' : (userData.role || 'staff'),
      email: userData.email || '',
      displayName: userData.displayName || userData.email || (isOwner ? 'Farm Owner' : 'Farm User'),
      active: isOwner ? true : userData.active !== false,
      inviteStatus: isOwner ? 'accepted' : (userData.inviteStatus || 'accepted'),
      permissions: userData.permissions || {},
      _tenantBackfill: {
        ...migrationMarker,
        sourcePath,
      },
    };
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
    operations.push(entry);
  }

  console.log(`\nTenant backfill ${dryRun ? '(DRY RUN — no writes)' : '(APPLY)'}`);
  console.log(`Project: ${projectId}${emulator ? ' (Firestore emulator)' : ''}`);
  console.log(`Farm: ${farmName}${farmInfo.farmCode ? ` (${farmInfo.farmCode})` : ''}`);
  console.log(`Tenant ID: ${tenantId}`);
  console.log(`Owner UID: ${ownerUid}`);
  console.log(`Farm document: ${farmState}`);
  console.table(collectionStats);
  console.log(`Memberships: ${memberUids.size} source users/owner; ${newMembers} new; ${alreadyCopiedMembers} already copied`);
  console.log(`New Firestore writes planned: ${operations.length}`);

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
    return;
  }

  for (const operationsInChunk of chunk(operations, WRITE_CHUNK_SIZE)) {
    const batch = firestore.batch();
    for (const operation of operationsInChunk) {
      batch.create(operation.ref, operation.data);
    }
    await batch.commit();
  }

  console.log(`\nBackfill complete. Created ${operations.length} farm-scoped documents.`);
  console.log(`Legacy root collections remain untouched for rollback: ${LEGACY_COLLECTIONS.join(', ')}.`);
  console.log('Re-run in dry-run mode to verify the target copies are recognized as already copied.');
}

main().catch((error) => {
  if (process.exitCode !== 1) {
    console.error(error?.stack || error);
    process.exitCode = 1;
  }
});
