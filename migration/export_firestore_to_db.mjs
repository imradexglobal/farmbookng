#!/usr/bin/env node
/**
 * Export all Firestore collections (excluding auditLogs) into a local SQLite .db
 * file matching Farm Book Ng's DatabaseWorkbookPanel schema (plus full tables for
 * StockMovements, Staff, TargetProduction, Lookups, FarmConfig, Summaries, Users,
 * Usernames, Members, Invites, SyncOperations, SyncConflicts, and any extra collections).
 *
 * Usage (root single-farm database):
 *   node migration/export_firestore_to_db.mjs --project-id farmbookng --out ../farmbookng-backup.db
 *
 * Usage (multi-tenant farm):
 *   node migration/export_firestore_to_db.mjs --project-id farmbookng --tenant-id babagiwafarm --out ../babagiwafarm-backup.db
 *
 * Emulator usage:
 *   node migration/export_firestore_to_db.mjs --emulator --project-id farmbookng --out ./emulator-backup.db
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { exportCollectionsToSqlite, IGNORED_COLLECTIONS } from './export_firestore_to_db_helpers.mjs';

const rawArgs = process.argv.slice(2);
function argument(name, fallback = undefined) {
  const index = rawArgs.indexOf(name);
  return index >= 0 && index + 1 < rawArgs.length ? rawArgs[index + 1] : fallback;
}
function hasFlag(name) {
  return rawArgs.includes(name);
}

const projectId = argument('--project-id', process.env.FIREBASE_PROJECT_ID || 'farmbookng');
const tenantId = argument('--tenant-id', '');
const emulator = hasFlag('--emulator');
const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const defaultFileName = tenantId ? `farmbook-${tenantId}-${timestamp}.db` : `farmbook-${projectId}-${timestamp}.db`;
const outPath = path.resolve(argument('--out', path.join('..', defaultFileName)));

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

async function readCol(colRef) {
  const snap = await colRef.get();
  return snap.docs.map((docSnap) => ({ id: docSnap.id, data: docSnap.data() }));
}

async function main() {
  const collectionsMap = {};
  const skipped = [];

  if (tenantId) {
    const farmRef = firestore.collection('farms').doc(tenantId);
    const farmSnap = await farmRef.get();
    if (!farmSnap.exists) {
      throw new Error(`Farm document farms/${tenantId} does not exist in project ${projectId}.`);
    }
    collectionsMap.farms = [{ id: farmSnap.id, data: farmSnap.data() }];

    const subcollections = await farmRef.listCollections();
    for (const subcol of subcollections) {
      if (IGNORED_COLLECTIONS.has(subcol.id)) {
        skipped.push(`farms/${tenantId}/${subcol.id}`);
        continue;
      }
      collectionsMap[subcol.id] = await readCol(subcol);
    }

    const [usersSnap, usernamesSnap] = await Promise.all([
      firestore.collection('users').get(),
      firestore.collection('usernames').get(),
    ]);
    const memberUids = new Set((collectionsMap.members || []).map((m) => m.id));
    collectionsMap.users = usersSnap.docs
      .filter((d) => memberUids.has(d.id))
      .map((d) => ({ id: d.id, data: d.data() }));
    collectionsMap.usernames = usernamesSnap.docs
      .filter((d) => d.data()?.tenantId === tenantId || memberUids.has(d.data()?.uid))
      .map((d) => ({ id: d.id, data: d.data() }));
  } else {
    const rootCollections = await firestore.listCollections();
    for (const colRef of rootCollections) {
      if (IGNORED_COLLECTIONS.has(colRef.id)) {
        skipped.push(colRef.id);
        continue;
      }
      collectionsMap[colRef.id] = await readCol(colRef);
    }
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  if (fs.existsSync(outPath)) {
    fs.unlinkSync(outPath);
  }

  const db = new DatabaseSync(outPath);
  let counts;
  let integrity;
  let fkIssues;
  try {
    counts = exportCollectionsToSqlite(db, collectionsMap, {
      exported_at: new Date().toISOString(),
      project_id: projectId,
      tenant_id: tenantId || 'root',
      ignored_collections: Array.from(IGNORED_COLLECTIONS).join(','),
    });
    integrity = db.prepare('PRAGMA integrity_check').get()?.integrity_check;
    fkIssues = db.prepare('PRAGMA foreign_key_check').all();
  } finally {
    db.close();
  }

  console.log(`\nExported Firestore (${tenantId ? `farms/${tenantId}` : 'all root collections'}) -> ${outPath}`);
  console.log(`SQLite integrity_check: ${integrity}`);
  if (skipped.length) console.log(`Ignored collections: ${skipped.join(', ')}`);
  if (fkIssues.length) {
    console.warn(`Warning: ${fkIssues.length} foreign-key reference warning(s) found in historical data (rows preserved safely).`);
  }
  console.table(Object.entries(counts).map(([table, rows]) => ({ table, rows })));
}

main().catch((error) => {
  console.error(`\nExport failed: ${error?.stack || error}\n`);
  process.exitCode = 1;
});
