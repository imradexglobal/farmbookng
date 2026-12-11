import {
  addDoc,
  deleteDoc,
  getDoc,
  getDocFromCache,
  getDocs,
  getDocsFromCache,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  setDoc,
  where,
  type QueryConstraint,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import type {
  Batch,
  CustomerVendor,
  DailyRecord,
  FeedStockAdjustment,
  FarmExpense,
  FarmSummaries,
  LookupItem,
  Order,
  Payment,
  Product,
  StaffMember,
  StockMovement,
  TargetProduction,
  UserRole,
} from '../types/farm';
import { compactPermissions, type PermissionMap, type PositionTemplate } from '../types/permissions';
import { extractPenFromBatchId, extractPenFromProductName } from '../utils/farmCalculations';
import { validateOrderItems } from '../utils/transactionValidation';
import { buildOrderStockMovements, buildStockMovementReversal } from '../utils/stockMovementBuilder';
import { validatePaymentAllocations } from '../utils/paymentAllocation';
import { isFeedItem, isNonEggInventoryItem } from '../utils/inventoryCategories';
import { buildFarmSummariesFromData, type SummaryBuilderInput } from '../utils/summaryBuilder';
import { queueMutation } from './outboxService';
import {
  farmDocRef,
  getActiveTenantId,
  requireActiveTenantId,
  subscribeToActiveTenantChange,
  tenantCacheKey,
  tenantCollection,
  tenantDoc,
  withTenantId,
  type TenantSubcollection,
} from './tenantPaths';

/**
 * Recursively strips `undefined` properties because Firestore rejects `undefined` values in set/transaction calls.
 */
function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

export async function logAudit(
  userEmail: string,
  userRole: UserRole,
  action: 'create' | 'update' | 'delete',
  entity: string,
  entityId: string,
  summary: string
) {
  const tenantId = getActiveTenantId();
  if (!tenantId) return;
  try {
    await addDoc(
      tenantCollection('auditLogs', tenantId),
      withTenantId(
        {
          timestamp: new Date().toISOString(),
          userEmail,
          userRole,
          action,
          entity,
          entityId,
          summary,
        },
        tenantId
      )
    );
  } catch {
    // Non-blocking when offline; Firestore queues writes automatically
  }
}

export async function fetchCollection<T>(
  name: TenantSubcollection,
  ...constraints: QueryConstraint[]
): Promise<T[]> {
  const tenantId = requireActiveTenantId();
  const baseCollection = tenantCollection(name, tenantId);
  const q = constraints.length > 0 ? query(baseCollection, ...constraints) : baseCollection;
  // One collection listener performs the initial download and then receives
  // only server changes. UI reads are always served from Firestore's IndexedDB
  // cache, so route changes do not rerun billed server queries.
  const queryKey = tenantCacheKey(`${name}:${JSON.stringify(constraints)}`, tenantId);
  await ensureQuerySync(name, q, queryKey);
  const snap = await getDocsFromCache(q).catch(() => null);
  if (!snap) return [];
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<T, 'id'>) }) as T);
}

const collectionSyncs = new Map<string, Promise<void>>();
const documentSyncs = new Map<string, Promise<void>>();
const syncUnsubscribers = new Map<string, () => void>();
const localDataChangeListeners = new Set<() => void>();
const SYNC_INITIAL_WAIT_MS = 8000;

export function subscribeToLocalDataChanges(callback: () => void): () => void {
  localDataChangeListeners.add(callback);
  return () => localDataChangeListeners.delete(callback);
}

function notifyLocalDataChanged() {
  localDataChangeListeners.forEach((callback) => callback());
}

function ensureQuerySync(name: string, q: ReturnType<typeof query>, queryKey: string): Promise<void> {
  const running = collectionSyncs.get(queryKey);
  if (running) return running;
  const firstSync = new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => { if (!settled) { settled = true; resolve(); } };
    const unsubscribe = onSnapshot(q, { includeMetadataChanges: true }, (snapshot) => {
      if (!snapshot.metadata.fromCache) {
        finish();
        notifyLocalDataChanged();
      }
    }, (error) => {
      console.warn(`[Local data sync] ${name}:`, error.message);
      collectionSyncs.delete(queryKey);
      syncUnsubscribers.delete(queryKey);
      finish();
    });
    syncUnsubscribers.set(queryKey, unsubscribe);
    window.setTimeout(finish, SYNC_INITIAL_WAIT_MS);
  });
  collectionSyncs.set(queryKey, firstSync);
  return firstSync;
}

export async function getDocumentCacheFirst<T>(ref: ReturnType<typeof tenantDoc>): Promise<T | null> {
  const key = ref.path;
  let firstSync = documentSyncs.get(key);
  if (!firstSync) {
    firstSync = new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => { if (!settled) { settled = true; resolve(); } };
      const unsubscribe = onSnapshot(ref, { includeMetadataChanges: true }, (snapshot) => {
        if (!snapshot.metadata.fromCache) {
          finish();
          notifyLocalDataChanged();
        }
      }, (error) => {
        console.warn(`[Local data sync] ${key}:`, error.message);
        documentSyncs.delete(key);
        syncUnsubscribers.delete(key);
        finish();
      });
      syncUnsubscribers.set(key, unsubscribe);
      window.setTimeout(finish, SYNC_INITIAL_WAIT_MS);
    });
    documentSyncs.set(key, firstSync);
  }
  let snap = await getDocFromCache(ref).catch(() => null);
  if (!snap || !snap.exists()) {
    await firstSync;
    snap = await getDocFromCache(ref).catch(() => null);
  }
  return snap?.exists() ? snap.data() as T : null;
}

export function stopBackgroundReadSync() {
  syncUnsubscribers.forEach((unsubscribe) => unsubscribe());
  syncUnsubscribers.clear();
  collectionSyncs.clear();
  documentSyncs.clear();
}

subscribeToActiveTenantChange(() => {
  stopBackgroundReadSync();
});

export async function getFarmSummaries(explicitTenantId?: string): Promise<FarmSummaries | null> {
  return getDocumentCacheFirst<FarmSummaries>(tenantDoc('summaries', 'farmTotals', explicitTenantId));
}

export async function fetchLookups(): Promise<Record<string, LookupItem[]>> {
  const result: Record<string, LookupItem[]> = {};
  const lookups = await fetchCollection<{ id: string; items?: LookupItem[] }>('lookups');
  lookups.forEach((lookup) => {
    result[lookup.id] = lookup.items ?? [];
  });
  return result;
}

export const getAllLookupDocs = () =>
  fetchCollection<{ id: string; [key: string]: unknown }>('lookups');

export async function saveLookupDoc(
  docId: string,
  data: Record<string, unknown>,
  userEmail: string,
  role: UserRole,
  isNew: boolean
) {
  const tenantId = requireActiveTenantId();
  const { id: _id, tenantId: _tenantId, ...rest } = data;
  const cleanPayload = stripUndefined(withTenantId(rest, tenantId));
  await setDoc(tenantDoc('lookups', docId, tenantId), cleanPayload, { merge: false });
  await logAudit(userEmail, role, isNew ? 'create' : 'update', 'lookups', docId, `Saved lookup ${docId}`);
}

export const getAllFarmConfigDocs = () =>
  fetchCollection<{ id: string; [key: string]: unknown }>('farmConfig');

export async function saveFarmConfigDoc(
  docId: string,
  data: Record<string, unknown>,
  userEmail: string,
  role: UserRole,
  isNew: boolean
) {
  const tenantId = requireActiveTenantId();
  const { id: _id, tenantId: _tenantId, ...rest } = data;
  const updatedAt = new Date().toISOString();
  const cleanPayload = stripUndefined(withTenantId({ ...rest, updatedAt }, tenantId));
  await setDoc(tenantDoc('farmConfig', docId, tenantId), cleanPayload, { merge: true });
  if (docId === 'info' && typeof rest.farmName === 'string' && rest.farmName.trim()) {
    await setDoc(
      farmDocRef(tenantId),
      {
        tenantId,
        farmName: rest.farmName.trim(),
        farmCode: typeof rest.farmCode === 'string' ? rest.farmCode.trim() : '',
        updatedAt,
      },
      { merge: true }
    ).catch(() => {
      // Non-admin users with setup/import permissions may update farmConfig/info without root farm write access.
    });
  }
  await logAudit(userEmail, role, isNew ? 'create' : 'update', 'farmConfig', docId, `Saved farm configuration ${docId}`);
}

export const getAllSummariesDocs = () =>
  fetchCollection<{ id: string; [key: string]: unknown }>('summaries');

export async function saveSummaryDoc(docId: string, data: Record<string, unknown>) {
  const tenantId = requireActiveTenantId();
  const { id: _id, tenantId: _tenantId, ...rest } = data;
  const cleanPayload = stripUndefined(withTenantId(rest, tenantId));
  await setDoc(tenantDoc('summaries', docId, tenantId), cleanPayload, { merge: false });
}

export const getBatches = () => fetchCollection<Batch>('batches', orderBy('registrationId', 'desc'));

export async function saveBatch(batch: Omit<Batch, 'id'>, userEmail: string, role: UserRole) {
  const tenantId = requireActiveTenantId();
  const docRef = tenantDoc('batches', batch.batchId, tenantId);
  const sumRef = tenantDoc('summaries', 'farmTotals', tenantId);
  const existing = await getDoc(docRef);
  const cleanBatch = stripUndefined(withTenantId(batch, tenantId));
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await setDoc(docRef, cleanBatch, { merge: true });
  } else {
    await runTransaction(db, async (tx) => {
      const [prevSnap, sumSnap] = await Promise.all([tx.get(docRef), tx.get(sumRef)]);
      if (sumSnap.exists()) {
        const summary = sumSnap.data() as FarmSummaries;
        const prevQty = prevSnap.exists() ? Number((prevSnap.data() as Batch).quantityReceived || 0) : 0;
        const cur = summary.batchBalances[batch.batchId] ?? {
          closingBalance: 0,
          totalMortality: 0,
          totalCulled: 0,
          totalSold: 0,
          totalLab: 0,
          totalReconciliation: 0,
          latestRecordDate: batch.receivedDate,
        };
        cur.closingBalance += batch.quantityReceived - prevQty;
        summary.batchBalances[batch.batchId] = cur;
        if (!prevSnap.exists()) summary.counts.batches += 1;
        summary.updatedAt = new Date().toISOString();
        tx.set(sumRef, stripUndefined(withTenantId(summary, tenantId)));
      }
      tx.set(docRef, cleanBatch, { merge: true });
    });
  }
  await queueMutation('batches', batch.batchId, 'upsert', cleanBatch, `batch:${batch.batchId}`);
  await logAudit(userEmail, role, existing.exists() ? 'update' : 'create', 'batches', batch.batchId, `Saved batch ${batch.batchId}`);
}

export async function deleteBatch(batchId: string, userEmail: string, role: UserRole) {
  const tenantId = requireActiveTenantId();
  const batchRef = tenantDoc('batches', batchId, tenantId);
  const sumRef = tenantDoc('summaries', 'farmTotals', tenantId);
  await runTransaction(db, async (tx) => {
    const sumSnap = await tx.get(sumRef);
    if (sumSnap.exists()) {
      const summary = sumSnap.data() as FarmSummaries;
      delete summary.batchBalances[batchId];
      if (summary.counts.batches > 0) summary.counts.batches -= 1;
      summary.updatedAt = new Date().toISOString();
      tx.set(sumRef, stripUndefined(withTenantId(summary, tenantId)));
    }
    tx.delete(batchRef);
  });
  await queueMutation('batches', batchId, 'delete', undefined, `batch:${batchId}`);
  await logAudit(userEmail, role, 'delete', 'batches', batchId, `Deleted empty batch ${batchId}`);
}

export const getDailyRecords = (maxRows = 100) =>
  fetchCollection<DailyRecord>('dailyRecords', orderBy('recordDate', 'desc'), limit(maxRows));
export const getAllDailyRecords = () =>
  fetchCollection<DailyRecord>('dailyRecords', orderBy('recordDate', 'desc'));

export const getDailyRecordsByDate = (recordDate: string) =>
  fetchCollection<DailyRecord>('dailyRecords', where('recordDate', '==', recordDate));

export const getDailyRecordsByBatch = (batchId: string) =>
  fetchCollection<DailyRecord>('dailyRecords', where('batchId', '==', batchId), orderBy('recordDate', 'desc'));

function applyDailyDelta(summary: FarmSummaries, rec: Omit<DailyRecord, 'id'>, sign: 1 | -1) {
  if (!summary.batchBalances[rec.batchId]) {
    summary.batchBalances[rec.batchId] = {
      closingBalance: 0,
      totalMortality: 0,
      totalCulled: 0,
      totalSold: 0,
      totalLab: 0,
      totalReconciliation: 0,
      latestRecordDate: rec.recordDate,
    };
  }
  const bb = summary.batchBalances[rec.batchId];
  bb.totalMortality += sign * rec.mortality;
  bb.totalCulled += sign * rec.culled;
  bb.totalSold += sign * rec.sold;
  bb.totalLab += sign * rec.lab;
  bb.totalReconciliation += sign * rec.reconciliation;
  bb.closingBalance += sign * (-rec.mortality - rec.culled - rec.sold - rec.lab + rec.reconciliation);
  if (sign === 1 && rec.recordDate > bb.latestRecordDate) bb.latestRecordDate = rec.recordDate;
  if (rec.eggProduction) {
    const pen = extractPenFromBatchId(rec.batchId);
    if (!summary.eggStoreByPen[pen]) summary.eggStoreByPen[pen] = { producedEggs: 0, soldEggs: 0, balanceEggs: 0 };
    const eggs = rec.eggProduction.cratesProduced * 30 + rec.eggProduction.piecesProduced;
    summary.eggStoreByPen[pen].producedEggs += sign * eggs;
    summary.eggStoreByPen[pen].balanceEggs =
      summary.eggStoreByPen[pen].producedEggs - summary.eggStoreByPen[pen].soldEggs;
  }
  if (!summary.batchFinancials) summary.batchFinancials = {};
  if (!summary.batchFinancials[rec.batchId]) {
    summary.batchFinancials[rec.batchId] = { feedCost: 0, medCost: 0, operatingExpenses: 0 };
  }
  const bf = summary.batchFinancials[rec.batchId];

  for (const f of rec.feedUsage || []) {
    if (!f.productUniqueId) continue;
    if (!summary.feedLots[f.productUniqueId]) {
      summary.feedLots[f.productUniqueId] = { purchased: 0, used: 0, balance: 0, unitCost: 0, purchasedCost: 0, usedCost: 0, stockValue: 0 };
    }
    const lot = summary.feedLots[f.productUniqueId];
    lot.used += sign * f.bagUsed;
    lot.balance = lot.purchased - lot.used + (lot.adjustments ?? 0);
    const cost = sign * f.bagUsed * (lot.unitCost ?? 0);
    lot.usedCost = (lot.usedCost ?? 0) + cost;
    lot.stockValue = lot.balance * (lot.unitCost ?? 0);
    bf.feedCost += cost;
  }
  for (const m of rec.medicationUsage || []) {
    if (!m.productUniqueId) continue;
    if (!summary.medLots[m.productUniqueId]) {
      summary.medLots[m.productUniqueId] = { category: m.category || '', purchased: 0, used: 0, balance: 0, unitCost: 0, purchasedCost: 0, usedCost: 0, stockValue: 0 };
    }
    const lot = summary.medLots[m.productUniqueId];
    lot.used += sign * m.qtyUsed;
    lot.balance = lot.purchased - lot.used;
    const cost = sign * m.qtyUsed * (lot.unitCost ?? 0);
    lot.usedCost = (lot.usedCost ?? 0) + cost;
    lot.stockValue = lot.balance * (lot.unitCost ?? 0);
    bf.medCost += cost;
  }
}

export async function saveDailyRecord(record: Omit<DailyRecord, 'id'>, docId: string, userEmail: string, role: UserRole, isNew: boolean) {
  const tenantId = requireActiveTenantId();
  const recRef = tenantDoc('dailyRecords', docId, tenantId);
  const sumRef = tenantDoc('summaries', 'farmTotals', tenantId);
  const cleanRecord = stripUndefined(withTenantId(record, tenantId));
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await setDoc(recRef, cleanRecord, { merge: true });
  } else {
    await runTransaction(db, async (tx) => {
      const [prevSnap, sumSnap] = await Promise.all([tx.get(recRef), tx.get(sumRef)]);
      if (sumSnap.exists()) {
        const summary = sumSnap.data() as FarmSummaries;
        if (prevSnap.exists()) {
          applyDailyDelta(summary, prevSnap.data() as Omit<DailyRecord, 'id'>, -1);
        } else {
          summary.counts.dailyRecords += 1;
        }
        applyDailyDelta(summary, cleanRecord, 1);
        summary.updatedAt = new Date().toISOString();
        tx.set(sumRef, stripUndefined(withTenantId(summary, tenantId)));
      }
      tx.set(recRef, cleanRecord, { merge: true });
    });
  }
  await queueMutation('dailyRecords', docId, 'upsert', cleanRecord, `daily-record:${record.batchId}:${record.recordDate}`);
  await logAudit(userEmail, role, isNew ? 'create' : 'update', 'dailyRecords', docId, `${record.batchId} on ${record.recordDate}`);
}

export async function deleteDailyRecord(docId: string, userEmail: string, role: UserRole) {
  const tenantId = requireActiveTenantId();
  const recRef = tenantDoc('dailyRecords', docId, tenantId);
  const sumRef = tenantDoc('summaries', 'farmTotals', tenantId);
  await runTransaction(db, async (tx) => {
    const [prevSnap, sumSnap] = await Promise.all([tx.get(recRef), tx.get(sumRef)]);
    if (prevSnap.exists() && sumSnap.exists()) {
      const summary = sumSnap.data() as FarmSummaries;
      applyDailyDelta(summary, prevSnap.data() as Omit<DailyRecord, 'id'>, -1);
      summary.updatedAt = new Date().toISOString();
      tx.set(sumRef, stripUndefined(withTenantId(summary, tenantId)));
    }
    tx.delete(recRef);
  });
  await queueMutation('dailyRecords', docId, 'delete', undefined, `daily-record:${docId}`);
  await logAudit(userEmail, role, 'delete', 'dailyRecords', docId, `Deleted daily record ${docId}`);
}

export const getTargetProduction = () => fetchCollection<TargetProduction>('targetProduction', orderBy('week', 'asc'));

export async function saveTargetProduction(target: TargetProduction, userEmail: string, role: UserRole, isNew: boolean) {
  if (!Number.isInteger(target.week) || target.week < 1) throw new Error('Production target week must be a positive whole number.');
  const tenantId = requireActiveTenantId();
  const payload = stripUndefined(withTenantId(target as unknown as Record<string, unknown>, tenantId));
  await setDoc(tenantDoc('targetProduction', target.id, tenantId), payload, { merge: true });
  await queueMutation('targetProduction', target.id, 'upsert', payload, `target-production:${target.week}`);
  await logAudit(userEmail, role, isNew ? 'create' : 'update', 'targetProduction', target.id, `Saved production target for week ${target.week}`);
}

export async function deleteTargetProduction(target: TargetProduction, userEmail: string, role: UserRole) {
  const tenantId = requireActiveTenantId();
  await deleteDoc(tenantDoc('targetProduction', target.id, tenantId));
  await queueMutation('targetProduction', target.id, 'delete', undefined, `target-production:${target.week}`);
  await logAudit(userEmail, role, 'delete', 'targetProduction', target.id, `Deleted production target for week ${target.week}`);
}

export const getProducts = () => fetchCollection<Product>('products', orderBy('productName', 'asc'));

export async function saveProduct(product: Omit<Product, 'id'>, docId: string, userEmail: string, role: UserRole, isNew: boolean) {
  const tenantId = requireActiveTenantId();
  const cleanProduct = stripUndefined(withTenantId(product, tenantId));
  await setDoc(tenantDoc('products', docId, tenantId), cleanProduct, { merge: true });
  await queueMutation('products', docId, 'upsert', cleanProduct, `product:${docId}`);
  await logAudit(userEmail, role, isNew ? 'create' : 'update', 'products', docId, product.productName);
}

export async function deleteProduct(docId: string, productName: string, userEmail: string, role: UserRole) {
  const tenantId = requireActiveTenantId();
  await deleteDoc(tenantDoc('products', docId, tenantId));
  await queueMutation('products', docId, 'delete', undefined, `product:${docId}`);
  await logAudit(userEmail, role, 'delete', 'products', docId, `Deleted unused product ${productName}`);
}

export const getCustomersVendors = () => fetchCollection<CustomerVendor>('customersVendors', orderBy('companyName', 'asc'));

export async function saveCustomerVendor(cv: Omit<CustomerVendor, 'id'>, docId: string, userEmail: string, role: UserRole, isNew: boolean) {
  const tenantId = requireActiveTenantId();
  const cvRef = tenantDoc('customersVendors', docId, tenantId);
  const sumRef = tenantDoc('summaries', 'farmTotals', tenantId);
  const cleanCustomer = stripUndefined(withTenantId(cv, tenantId));
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await setDoc(cvRef, cleanCustomer, { merge: true });
  } else {
    await runTransaction(db, async (tx) => {
      const [prevSnap, sumSnap] = await Promise.all([tx.get(cvRef), tx.get(sumRef)]);
      if (sumSnap.exists()) {
        const summary = sumSnap.data() as FarmSummaries;
        const cid = String(cv.customerId);
        const prevOpening = prevSnap.exists() ? Number((prevSnap.data() as CustomerVendor).openingBalance || 0) : 0;
        const cur = summary.customerBalances[cid] ?? { totalPurchased: 0, totalPaid: 0, netBalance: 0 };
        cur.netBalance += cv.openingBalance - prevOpening;
        summary.customerBalances[cid] = cur;
        if (!prevSnap.exists()) summary.counts.customers += 1;
        summary.updatedAt = new Date().toISOString();
        tx.set(sumRef, stripUndefined(withTenantId(summary, tenantId)));
      }
      tx.set(cvRef, cleanCustomer, { merge: true });
    });
  }
  await queueMutation('customersVendors', docId, 'upsert', cleanCustomer, `customer-vendor:${docId}`);
  await logAudit(userEmail, role, isNew ? 'create' : 'update', 'customersVendors', docId, cv.companyName);
}

export async function deleteCustomerVendor(docId: string, customer: CustomerVendor, userEmail: string, role: UserRole) {
  const tenantId = requireActiveTenantId();
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await deleteDoc(tenantDoc('customersVendors', docId, tenantId));
    await queueMutation('customersVendors', docId, 'delete', undefined, `customer-vendor:${docId}`);
    await logAudit(userEmail, role, 'delete', 'customersVendors', docId, `Queued deletion of account ${customer.companyName}`);
    return;
  }
  const cvRef = tenantDoc('customersVendors', docId, tenantId);
  const sumRef = tenantDoc('summaries', 'farmTotals', tenantId);
  const orderQuery = query(tenantCollection('orders', tenantId), where('customerId', '==', customer.customerId));
  const paymentQuery = query(tenantCollection('payments', tenantId), where('customerId', '==', customer.customerId));
  const [orderSnaps, paymentSnaps] = await Promise.all([getDocs(orderQuery), getDocs(paymentQuery)]);
  if (!orderSnaps.empty || !paymentSnaps.empty) {
    throw new Error('This account has linked orders or payments and cannot be deleted. You can edit its details or retain it instead.');
  }
  await runTransaction(db, async (tx) => {
    const [customerSnap, sumSnap] = await Promise.all([tx.get(cvRef), tx.get(sumRef)]);
    if (!customerSnap.exists()) return;
    if (Math.abs(Number((customerSnap.data() as CustomerVendor).openingBalance || 0)) > 0.005) {
      throw new Error('This account has an opening balance and cannot be deleted. Edit the opening balance or retain the account so its balance history is preserved.');
    }
    if (sumSnap.exists()) {
      const summary = sumSnap.data() as FarmSummaries;
      delete summary.customerBalances[String(customer.customerId)];
      summary.counts.customers = Math.max(0, summary.counts.customers - 1);
      summary.updatedAt = new Date().toISOString();
      tx.set(sumRef, stripUndefined(withTenantId(summary, tenantId)));
    }
    tx.delete(cvRef);
  });
  await queueMutation('customersVendors', docId, 'delete', undefined, `customer-vendor:${docId}`);
  await logAudit(userEmail, role, 'delete', 'customersVendors', docId, `Deleted unused account ${customer.companyName}`);
}

export const getOrders = (maxRows = 100) =>
  fetchCollection<Order>('orders', orderBy('recordDate', 'desc'), limit(maxRows));
export const getAllOrders = () =>
  fetchCollection<Order>('orders', orderBy('recordDate', 'desc'));

export async function getOrdersByAccess(access: { sales: boolean; purchases: boolean; legacyCombined?: boolean }): Promise<Order[]> {
  if (access.legacyCombined) return getAllOrders();
  const requests: Promise<Order[]>[] = [];
  if (access.sales) {
    requests.push(fetchCollection<Order>('orders', where('orderType', '==', 'Sale')));
    requests.push(fetchCollection<Order>('orders', where('orderType', '==', 'Return')));
    requests.push(fetchCollection<Order>('orders', where('orderType', '==', 'Other'), where('partyType', '==', 'customer')));
  }
  if (access.purchases) {
    requests.push(fetchCollection<Order>('orders', where('orderType', '==', 'Purchase')));
    requests.push(fetchCollection<Order>('orders', where('orderType', '==', 'Other'), where('partyType', '==', 'supplier')));
  }
  const groups = await Promise.all(requests);
  const unique = new Map(groups.flat().map((order) => [order.id, order]));
  return Array.from(unique.values()).sort((a, b) => b.recordDate.localeCompare(a.recordDate) || b.purchaseId - a.purchaseId);
}

function applyOrderDelta(summary: FarmSummaries, ord: Omit<Order, 'id'>, sign: 1 | -1) {
  if (!summary.financeTotals) {
    summary.financeTotals = { totalSales: 0, totalPurchases: 0, totalExpenses: 0, totalPaymentsReceived: 0, bankInflow: 0, cashInflow: 0 };
  }
  if (ord.orderType === 'Sale') {
    summary.financeTotals.totalSales += sign * ord.totalAmount;
  } else if (ord.orderType === 'Return') {
    summary.financeTotals.totalSales -= sign * ord.totalAmount;
  } else if (ord.orderType === 'Purchase') {
    summary.financeTotals.totalPurchases += sign * ord.totalAmount;
  }

  const cid = String(ord.customerId ?? '');
  if (cid) {
    if (!summary.customerBalances[cid]) {
      summary.customerBalances[cid] = { totalPurchased: 0, totalPaid: 0, netBalance: 0 };
    }
    const balanceSign = ord.orderType === 'Return' ? -sign : sign;
    summary.customerBalances[cid].totalPurchased += balanceSign * ord.totalAmount;
    summary.customerBalances[cid].netBalance -= balanceSign * ord.totalAmount;
  }
  if (ord.orderType === 'Sale' || ord.orderType === 'Return') {
    for (const it of ord.items || []) {
      if (it.productName.startsWith('Pen ')) {
        const pen = extractPenFromProductName(it.productName);
        if (!summary.eggStoreByPen[pen]) summary.eggStoreByPen[pen] = { producedEggs: 0, soldEggs: 0, balanceEggs: 0 };
        summary.eggStoreByPen[pen].soldEggs += (ord.orderType === 'Return' ? -sign : sign) * Math.round(it.quantity * 30);
        summary.eggStoreByPen[pen].balanceEggs =
          summary.eggStoreByPen[pen].producedEggs - summary.eggStoreByPen[pen].soldEggs;
      }
    }
  } else if (ord.orderType === 'Purchase') {
    for (const it of ord.items || []) {
      const uid = it.productUniqueId;
      if (!uid) continue;
      const effectiveUnitCost = it.quantity > 0 ? it.totalPrice / it.quantity : it.unitPrice;
      if (isFeedItem(it)) {
        if (!summary.feedLots[uid]) {
          summary.feedLots[uid] = { productName: it.productName, purchased: 0, used: 0, balance: 0, unitCost: effectiveUnitCost, purchasedCost: 0, usedCost: 0, stockValue: 0 };
        }
        const lot = summary.feedLots[uid];
        lot.productName = lot.productName || it.productName;
        if (sign === 1 && effectiveUnitCost > 0) lot.unitCost = effectiveUnitCost;
        lot.purchased += sign * it.quantity;
        lot.purchasedCost = (lot.purchasedCost ?? 0) + sign * it.totalPrice;
        lot.balance = lot.purchased - lot.used + (lot.adjustments ?? 0);
        lot.stockValue = lot.balance * (lot.unitCost ?? 0);
      } else if (isNonEggInventoryItem(it)) {
        if (!summary.medLots[uid]) {
          summary.medLots[uid] = { productName: it.productName, category: it.category || '', purchased: 0, used: 0, balance: 0, unitCost: effectiveUnitCost, purchasedCost: 0, usedCost: 0, stockValue: 0 };
        }
        const lot = summary.medLots[uid];
        lot.productName = lot.productName || it.productName;
        if (sign === 1 && effectiveUnitCost > 0) lot.unitCost = effectiveUnitCost;
        lot.purchased += sign * it.quantity;
        lot.purchasedCost = (lot.purchasedCost ?? 0) + sign * it.totalPrice;
        lot.balance = lot.purchased - lot.used;
        lot.stockValue = lot.balance * (lot.unitCost ?? 0);
      }
    }
  }
}

function repriceFeedLotUsage(summary: FarmSummaries, records: DailyRecord[], lotId: string, nextUnitCost: number) {
  const lot = summary.feedLots[lotId];
  if (!lot || !Number.isFinite(nextUnitCost)) return;
  const usageByBatch = new Map<string, number>();
  for (const record of records) {
    const usedBags = (record.feedUsage ?? [])
      .filter((usage) => usage.productUniqueId === lotId)
      .reduce((total, usage) => total + (Number.isFinite(usage.bagUsed) ? usage.bagUsed : 0), 0);
    if (usedBags !== 0) usageByBatch.set(record.batchId, (usageByBatch.get(record.batchId) ?? 0) + usedBags);
  }
  const recordedUse = [...usageByBatch.values()].reduce((total, bags) => total + bags, 0);
  if (Math.abs(recordedUse - lot.used) > 0.01) {
    throw new Error(`Cannot safely update this feed purchase: daily records show ${recordedUse.toFixed(2)} bags used from ${lotId}, but the stock summary shows ${lot.used.toFixed(2)}. Refresh data or ask an administrator to reconcile the feed history first.`);
  }

  if (!summary.batchFinancials) summary.batchFinancials = {};
  lot.unitCost = nextUnitCost;
  lot.usedCost = lot.used * nextUnitCost;
  lot.stockValue = lot.balance * nextUnitCost;
  for (const batchId of usageByBatch.keys()) {
    if (!summary.batchFinancials[batchId]) summary.batchFinancials[batchId] = { feedCost: 0, medCost: 0, operatingExpenses: 0 };
    const batchFeedCost = records
      .filter((record) => record.batchId === batchId)
      .reduce((recordTotal, record) => recordTotal + (record.feedUsage ?? []).reduce((usageTotal, usage) => {
        const unitCost = summary.feedLots[usage.productUniqueId]?.unitCost ?? 0;
        return usageTotal + usage.bagUsed * unitCost;
      }, 0), 0);
    summary.batchFinancials[batchId].feedCost = batchFeedCost;
  }
}

export async function saveOrder(order: Omit<Order, 'id'>, docId: string, userEmail: string, role: UserRole, isNew: boolean) {
  const tenantId = requireActiveTenantId();
  const ordRef = tenantDoc('orders', docId, tenantId);
  const sumRef = tenantDoc('summaries', 'farmTotals', tenantId);
  const validationIssues = validateOrderItems(order.items || [], order.orderType, order.totalAmount);
  if (validationIssues.length > 0) {
    throw new Error(validationIssues.map((issue) => issue.message).join(' '));
  }
  const cleanOrder = stripUndefined(withTenantId(order, tenantId));
  const canRepriceFromCurrentHistory = typeof navigator === 'undefined' || navigator.onLine;
  const dailyRecordsForRepricing = order.orderType === 'Purchase' && !isNew && canRepriceFromCurrentHistory
    ? await getAllDailyRecords()
    : [];
  const createdAt = new Date().toISOString();
  const isPosted = order.status !== 'Cancelled' && order.status !== 'Draft';
  const movementIdPrefix = isNew ? docId : `${docId}__edit_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const builtMovements = isPosted ? buildOrderStockMovements(order, docId, userEmail, createdAt, movementIdPrefix) : { ids: [], movements: [] };
  const orderWithMovementIds = stripUndefined(withTenantId({ ...cleanOrder, stockMovementIds: builtMovements.ids }, tenantId));
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await setDoc(ordRef, orderWithMovementIds, { merge: true });
    for (const movement of builtMovements.movements) {
      await setDoc(
        tenantDoc('stockMovements', movement.id, tenantId),
        stripUndefined(withTenantId(movement.data, tenantId)),
        { merge: false }
      );
    }
  } else {
    await runTransaction(db, async (tx) => {
      const [prevSnap, sumSnap] = await Promise.all([tx.get(ordRef), tx.get(sumRef)]);
      if (isNew && prevSnap.exists()) {
        throw new Error(`Transaction reference ${order.purchaseId} already exists. Refresh the page and try again.`);
      }
      const previousOrder = prevSnap.exists() ? prevSnap.data() as Omit<Order, 'id'> : null;
      const previousMovementSnaps = previousOrder?.stockMovementIds?.length
        ? await Promise.all(previousOrder.stockMovementIds.map((movementId) => tx.get(tenantDoc('stockMovements', movementId, tenantId))))
        : [];
      if (sumSnap.exists()) {
        const summary = sumSnap.data() as FarmSummaries;
        const existingFeedLotIds = new Set<string>();
        if (previousOrder?.orderType === 'Purchase') {
          for (const item of cleanOrder.items ?? []) {
            if (item.category !== 'Feed' || !item.productUniqueId) continue;
            if (summary.feedLots[item.productUniqueId]) existingFeedLotIds.add(item.productUniqueId);
          }
        }
        if (previousOrder) {
          if (previousOrder.status !== 'Cancelled' && previousOrder.status !== 'Draft') applyOrderDelta(summary, previousOrder, -1);
        } else {
          summary.counts.orders += 1;
        }
        if (cleanOrder.status !== 'Cancelled' && cleanOrder.status !== 'Draft') applyOrderDelta(summary, cleanOrder, 1);
        if (cleanOrder.orderType === 'Purchase') {
          for (const item of cleanOrder.items ?? []) {
            if (item.category !== 'Feed' || !item.productUniqueId) continue;
            if (!existingFeedLotIds.has(item.productUniqueId)) continue;
            const enteredUnitCost = item.quantity > 0 ? item.totalPrice / item.quantity : item.unitPrice;
            const effectiveUnitCost = enteredUnitCost > 0 ? enteredUnitCost : summary.feedLots[item.productUniqueId].unitCost ?? 0;
            repriceFeedLotUsage(summary, dailyRecordsForRepricing, item.productUniqueId, effectiveUnitCost);
          }
        }
        summary.updatedAt = new Date().toISOString();
        tx.set(sumRef, stripUndefined(withTenantId(summary, tenantId)));
      }
      for (const movementSnap of previousMovementSnaps) {
        if (!movementSnap.exists()) continue;
        const movement = { id: movementSnap.id, ...(movementSnap.data() as Omit<StockMovement, 'id'>) };
        const reversal = buildStockMovementReversal(movement, docId, userEmail, createdAt);
        tx.set(tenantDoc('stockMovements', reversal.id, tenantId), stripUndefined(withTenantId(reversal.data, tenantId)), { merge: false });
      }
      for (const movement of builtMovements.movements) {
        tx.set(tenantDoc('stockMovements', movement.id, tenantId), stripUndefined(withTenantId(movement.data, tenantId)), { merge: false });
      }
      tx.set(ordRef, orderWithMovementIds, { merge: true });
    });
  }
  await queueMutation('orders', docId, 'upsert', orderWithMovementIds, `order:${order.purchaseId}`);
  await logAudit(userEmail, role, isNew ? 'create' : 'update', 'orders', docId, `${order.orderType} #${order.purchaseId} (${order.totalAmount})`);
}

export async function cancelOrder(docId: string, userEmail: string, role: UserRole) {
  const tenantId = requireActiveTenantId();
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const cancelledAt = new Date().toISOString();
    const cancelled = withTenantId({ status: 'Cancelled' as const, notes: `[Cancelled ${cancelledAt.slice(0, 10)} by ${userEmail}]` }, tenantId);
    await setDoc(tenantDoc('orders', docId, tenantId), cancelled, { merge: true });
    await queueMutation('orders', docId, 'upsert', cancelled, `order:${docId}:cancel`);
    await logAudit(userEmail, role, 'update', 'orders', docId, `Queued cancellation of order ${docId}`);
    return;
  }
  const ordRef = tenantDoc('orders', docId, tenantId);
  const sumRef = tenantDoc('summaries', 'farmTotals', tenantId);
  await runTransaction(db, async (tx) => {
    const orderSnap = await tx.get(ordRef);
    if (!orderSnap.exists()) throw new Error('Order was not found. Refresh and try again.');
    const current = orderSnap.data() as Omit<Order, 'id'>;
    if (current.status === 'Cancelled') throw new Error('This order has already been cancelled.');
    const [sumSnap, ...movementSnaps] = await Promise.all([
      tx.get(sumRef),
      ...(current.stockMovementIds ?? []).map((movementId) => tx.get(tenantDoc('stockMovements', movementId, tenantId))),
    ]);
    if (sumSnap.exists() && current.status !== 'Draft') {
      const summary = sumSnap.data() as FarmSummaries;
      applyOrderDelta(summary, current, -1);
      summary.updatedAt = new Date().toISOString();
      tx.set(sumRef, stripUndefined(withTenantId(summary, tenantId)));
    }
    const reversedAt = new Date().toISOString();
    movementSnaps.forEach((movementSnap) => {
      if (!movementSnap.exists()) return;
      const movement = { id: movementSnap.id, ...(movementSnap.data() as Omit<StockMovement, 'id'>) };
      tx.set(
        tenantDoc('stockMovements', `${movement.id}__reversal`, tenantId),
        stripUndefined(withTenantId(buildStockMovementReversal(movement, docId, userEmail, reversedAt).data, tenantId)),
        { merge: false }
      );
    });
    tx.set(ordRef, stripUndefined(withTenantId({
      ...current,
      status: 'Cancelled',
      notes: `${current.notes ? `${current.notes} ` : ''}[Cancelled ${reversedAt.slice(0, 10)} by ${userEmail}]`,
    }, tenantId)), { merge: true });
  });
  await queueMutation('orders', docId, 'upsert', withTenantId({ status: 'Cancelled' }, tenantId), `order:${docId}:cancel`);
  await logAudit(userEmail, role, 'update', 'orders', docId, `Cancelled order ${docId} with reversal events`);
}

export async function deleteOrder(docId: string, userEmail: string, role: UserRole) {
  const tenantId = requireActiveTenantId();
  const ordRef = tenantDoc('orders', docId, tenantId);
  const sumRef = tenantDoc('summaries', 'farmTotals', tenantId);
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await deleteDoc(ordRef);
    await queueMutation('orders', docId, 'delete', undefined, `order:${docId}`);
    await logAudit(userEmail, role, 'delete', 'orders', docId, `Queued deletion of order ${docId}`);
    return;
  }
  await runTransaction(db, async (tx) => {
    const [prevSnap, sumSnap] = await Promise.all([tx.get(ordRef), tx.get(sumRef)]);
    const previous = prevSnap.exists() ? prevSnap.data() as Omit<Order, 'id'> : null;
    const movementSnaps = previous?.stockMovementIds?.length
      ? await Promise.all(previous.stockMovementIds.map((movementId) => tx.get(tenantDoc('stockMovements', movementId, tenantId))))
      : [];
    if (prevSnap.exists() && sumSnap.exists()) {
      const summary = sumSnap.data() as FarmSummaries;
      if (previous && previous.status !== 'Cancelled' && previous.status !== 'Draft') applyOrderDelta(summary, previous, -1);
      summary.counts.orders = Math.max(0, summary.counts.orders - 1);
      summary.updatedAt = new Date().toISOString();
      tx.set(sumRef, stripUndefined(withTenantId(summary, tenantId)));
    }
    const deletedAt = new Date().toISOString();
    movementSnaps.forEach((movementSnap) => {
      if (!movementSnap.exists()) return;
      const movement = { id: movementSnap.id, ...(movementSnap.data() as Omit<StockMovement, 'id'>) };
      const reversal = buildStockMovementReversal(movement, docId, userEmail, deletedAt);
      tx.set(tenantDoc('stockMovements', reversal.id, tenantId), stripUndefined(withTenantId(reversal.data, tenantId)), { merge: false });
    });
    tx.delete(ordRef);
  });
  await queueMutation('orders', docId, 'delete', undefined, `order:${docId}`);
  await logAudit(userEmail, role, 'delete', 'orders', docId, `Deleted order ${docId}`);
}

export const getPayments = (maxRows = 100) =>
  fetchCollection<Payment>('payments', orderBy('paymentDate', 'desc'), limit(maxRows));
export const getAllPayments = () =>
  fetchCollection<Payment>('payments', orderBy('paymentDate', 'desc'));

export const getStockMovements = (maxRows = 200) =>
  fetchCollection<StockMovement>('stockMovements', orderBy('movementDate', 'desc'), limit(maxRows));
export const getAllStockMovements = () =>
  fetchCollection<StockMovement>('stockMovements', orderBy('movementDate', 'desc'));

export const getAllFeedStockAdjustments = () =>
  fetchCollection<FeedStockAdjustment>('feedStockAdjustments', orderBy('adjustmentDate', 'desc'));

function applyFeedStockAdjustmentDelta(summary: FarmSummaries, adjustment: Omit<FeedStockAdjustment, 'id'>, sign: 1 | -1) {
  const uid = adjustment.productUniqueId;
  if (!summary.feedLots[uid]) {
    summary.feedLots[uid] = { productName: adjustment.productName, purchased: 0, used: 0, adjustments: 0, balance: 0, unitCost: adjustment.unitCost, purchasedCost: 0, usedCost: 0, stockValue: 0 };
  }
  const lot = summary.feedLots[uid];
  lot.adjustments = (lot.adjustments ?? 0) + sign * (adjustment.direction === 'in' ? adjustment.quantity : -adjustment.quantity);
  lot.productName = lot.productName || adjustment.productName;
  if (adjustment.unitCost > 0) lot.unitCost = adjustment.unitCost;
  lot.balance = lot.purchased - lot.used + lot.adjustments;
  lot.stockValue = lot.balance * (lot.unitCost ?? 0);
}

export async function saveFeedStockAdjustment(
  adjustment: Omit<FeedStockAdjustment, 'id'>,
  docId: string,
  userEmail: string,
  role: UserRole,
  isNew: boolean
) {
  if (!adjustment.productUniqueId || !adjustment.productName || !adjustment.adjustmentDate) {
    throw new Error('Feed stock adjustment requires a product lot, product name and date.');
  }
  if (!Number.isFinite(adjustment.quantity) || adjustment.quantity <= 0) {
    throw new Error('Feed stock adjustment quantity must be greater than zero.');
  }
  if (!Number.isFinite(adjustment.unitCost) || adjustment.unitCost < 0) {
    throw new Error('Feed stock adjustment unit cost cannot be negative.');
  }

  const tenantId = requireActiveTenantId();
  const adjustmentRef = tenantDoc('feedStockAdjustments', docId, tenantId);
  const sumRef = tenantDoc('summaries', 'farmTotals', tenantId);
  const cleanAdjustment = stripUndefined(withTenantId(adjustment, tenantId));
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await setDoc(adjustmentRef, cleanAdjustment, { merge: true });
  } else {
    await runTransaction(db, async (tx) => {
      const [prevSnap, sumSnap] = await Promise.all([tx.get(adjustmentRef), tx.get(sumRef)]);
      if (sumSnap.exists()) {
        const summary = sumSnap.data() as FarmSummaries;
        if (prevSnap.exists()) applyFeedStockAdjustmentDelta(summary, prevSnap.data() as Omit<FeedStockAdjustment, 'id'>, -1);
        applyFeedStockAdjustmentDelta(summary, cleanAdjustment, 1);
        summary.updatedAt = new Date().toISOString();
        tx.set(sumRef, stripUndefined(withTenantId(summary, tenantId)));
      }
      tx.set(adjustmentRef, cleanAdjustment, { merge: true });
    });
  }
  await queueMutation('feedStockAdjustments', docId, 'upsert', cleanAdjustment, `feed-adjustment:${docId}`);
  await logAudit(userEmail, role, isNew ? 'create' : 'update', 'feedStockAdjustments', docId, `${adjustment.direction === 'out' ? 'Removed' : 'Added'} ${adjustment.quantity} bags from ${adjustment.productName}`);
}

export async function saveStockMovement(
  movement: Omit<StockMovement, 'id'>,
  docId: string,
  userEmail: string,
  role: UserRole
) {
  if (!Number.isFinite(movement.quantity) || movement.quantity <= 0) {
    throw new Error('Stock movement quantity must be greater than zero.');
  }
  if (!Number.isFinite(movement.unitCost) || movement.unitCost < 0) {
    throw new Error('Stock movement unit cost cannot be negative.');
  }
  const tenantId = requireActiveTenantId();
  const cleanMovement = stripUndefined(withTenantId(movement, tenantId));
  await setDoc(tenantDoc('stockMovements', docId, tenantId), cleanMovement, { merge: false });
  await queueMutation('stockMovements', docId, 'upsert', cleanMovement, `stock-movement:${docId}`);
  await logAudit(userEmail, role, 'create', 'stockMovements', docId, `${movement.movementType}: ${movement.productName} (${movement.quantity} ${movement.unit})`);
}

export async function importStockMovement(
  movement: Omit<StockMovement, 'id'>,
  docId: string,
  userEmail: string,
  role: UserRole,
  isNew: boolean
) {
  if (!Number.isFinite(movement.quantity) || movement.quantity < 0) {
    throw new Error('Stock movement quantity cannot be negative.');
  }
  if (!Number.isFinite(movement.unitCost) || movement.unitCost < 0) {
    throw new Error('Stock movement unit cost cannot be negative.');
  }
  const tenantId = requireActiveTenantId();
  const cleanMovement = stripUndefined(withTenantId(movement, tenantId));
  await setDoc(tenantDoc('stockMovements', docId, tenantId), cleanMovement, { merge: !isNew });
  await queueMutation('stockMovements', docId, 'upsert', cleanMovement, `stock-movement:${docId}`);
  await logAudit(
    userEmail,
    role,
    isNew ? 'create' : 'update',
    'stockMovements',
    docId,
    `${movement.movementType}: ${movement.productName} (${movement.quantity} ${movement.unit})`
  );
}

function applyPaymentDelta(summary: FarmSummaries, payment: Omit<Payment, 'id'>, sign: 1 | -1) {
  if (!summary.financeTotals) {
    summary.financeTotals = { totalSales: 0, totalPurchases: 0, totalExpenses: 0, totalPaymentsReceived: 0, totalPaymentsMade: 0, bankInflow: 0, cashInflow: 0, bankOutflow: 0, cashOutflow: 0 };
  }
  const totals = summary.financeTotals;
  const customerId = String(payment.customerId ?? '');
  if (customerId) {
    if (!summary.customerBalances[customerId]) summary.customerBalances[customerId] = { totalPurchased: 0, totalPaid: 0, netBalance: 0 };
    const effectiveAmount = (payment.paymentType === 'refund' ? -1 : 1) * payment.amountPaid;
    summary.customerBalances[customerId].totalPaid += sign * effectiveAmount;
    summary.customerBalances[customerId].netBalance += sign * effectiveAmount;
  }
  const isCash = String(payment.paymentChannel).toLowerCase() === 'cash';
  if (payment.partyType === 'supplier') {
    const effectiveAmount = (payment.paymentType === 'refund' ? -1 : 1) * payment.amountPaid;
    totals.totalPaymentsMade = (totals.totalPaymentsMade ?? 0) + sign * effectiveAmount;
    if (isCash) totals.cashOutflow = (totals.cashOutflow ?? 0) + sign * effectiveAmount;
    else totals.bankOutflow = (totals.bankOutflow ?? 0) + sign * effectiveAmount;
  } else {
    const effectiveAmount = (payment.paymentType === 'refund' ? -1 : 1) * payment.amountPaid;
    totals.totalPaymentsReceived += sign * effectiveAmount;
    if (isCash) totals.cashInflow += sign * effectiveAmount;
    else totals.bankInflow += sign * effectiveAmount;
  }
}

export async function savePayment(
  payment: Omit<Payment, 'id'>,
  docId: string,
  userEmail: string,
  role: UserRole,
  isNew: boolean,
  validationCache?: { orders: Order[]; payments: Payment[] }
) {
  const tenantId = requireActiveTenantId();
  const payRef = tenantDoc('payments', docId, tenantId);
  const sumRef = tenantDoc('summaries', 'farmTotals', tenantId);
  const cleanPayment = stripUndefined(withTenantId(payment, tenantId));
  if (!Number.isFinite(payment.amountPaid) || payment.amountPaid <= 0) {
    throw new Error('Payment amount must be greater than zero.');
  }
  if (payment.allocations && payment.allocations.length > 0) {
    const [ordersForValidation, allPaymentsForValidation]: [Order[], Payment[]] = validationCache
      ? [validationCache.orders, validationCache.payments]
      : await Promise.all([getOrders(5000), getPayments(5000)]);
    const paymentsForValidation = allPaymentsForValidation.filter((candidate) => candidate.id !== docId);
    const allocationIssues = validatePaymentAllocations(
      payment.amountPaid,
      payment.allocations,
      ordersForValidation,
      paymentsForValidation,
      { customerId: payment.customerId, partyType: payment.partyType }
    );
    if (allocationIssues.length > 0) throw new Error(allocationIssues.join(' '));
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await setDoc(payRef, cleanPayment, { merge: true });
  } else {
    await runTransaction(db, async (tx) => {
      const [prevSnap, sumSnap] = await Promise.all([tx.get(payRef), tx.get(sumRef)]);
      if (isNew && prevSnap.exists()) {
        throw new Error(`Payment reference ${payment.paymentId} already exists. Refresh the page and try again.`);
      }
      if (sumSnap.exists()) {
        const summary = sumSnap.data() as FarmSummaries;
        if (!summary.financeTotals) {
          summary.financeTotals = { totalSales: 0, totalPurchases: 0, totalExpenses: 0, totalPaymentsReceived: 0, totalPaymentsMade: 0, bankInflow: 0, cashInflow: 0, bankOutflow: 0, cashOutflow: 0 };
        }
        if (prevSnap.exists()) {
          const prev = prevSnap.data() as Omit<Payment, 'id'>;
          applyPaymentDelta(summary, prev, -1);
        } else {
          summary.counts.payments += 1;
        }
        applyPaymentDelta(summary, payment, 1);
        summary.updatedAt = new Date().toISOString();
        tx.set(sumRef, stripUndefined(withTenantId(summary, tenantId)));
      }
      tx.set(payRef, cleanPayment, { merge: true });
    });
  }
  await queueMutation('payments', docId, 'upsert', cleanPayment, `payment:${payment.paymentId}`);
  await logAudit(userEmail, role, isNew ? 'create' : 'update', 'payments', docId, `Payment #${payment.paymentId} (${payment.amountPaid})`);
}

export async function deletePayment(docId: string, userEmail: string, role: UserRole) {
  const tenantId = requireActiveTenantId();
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await deleteDoc(tenantDoc('payments', docId, tenantId));
    await queueMutation('payments', docId, 'delete', undefined, `payment:${docId}`);
    await logAudit(userEmail, role, 'delete', 'payments', docId, `Queued deletion of payment ${docId}`);
    return;
  }
  const payRef = tenantDoc('payments', docId, tenantId);
  const sumRef = tenantDoc('summaries', 'farmTotals', tenantId);
  const deletedPayment: { value: Payment | null } = { value: null };
  await runTransaction(db, async (tx) => {
    const [paySnap, sumSnap] = await Promise.all([tx.get(payRef), tx.get(sumRef)]);
    if (!paySnap.exists()) return;
    const payment = { id: paySnap.id, ...(paySnap.data() as Omit<Payment, 'id'>) };
    deletedPayment.value = payment;
    if (sumSnap.exists()) {
      const summary = sumSnap.data() as FarmSummaries;
      applyPaymentDelta(summary, payment, -1);
      summary.counts.payments = Math.max(0, summary.counts.payments - 1);
      summary.updatedAt = new Date().toISOString();
      tx.set(sumRef, stripUndefined(withTenantId(summary, tenantId)));
    }
    tx.delete(payRef);
  });
  if (deletedPayment.value) {
    await queueMutation('payments', docId, 'delete', undefined, `payment:${deletedPayment.value.paymentId}`);
    await logAudit(userEmail, role, 'delete', 'payments', docId, `Deleted payment #${deletedPayment.value.paymentId} (${deletedPayment.value.amountPaid})`);
  }
}

export const getExpenses = (maxRows = 200) =>
  fetchCollection<FarmExpense>('expenses', orderBy('expenseDate', 'desc'), limit(maxRows));
export const getAllExpenses = () => fetchCollection<FarmExpense>('expenses', orderBy('expenseDate', 'desc'));

export async function saveExpense(expense: Omit<FarmExpense, 'id'>, docId: string, userEmail: string, role: UserRole, isNew: boolean) {
  const tenantId = requireActiveTenantId();
  const expRef = tenantDoc('expenses', docId, tenantId);
  const sumRef = tenantDoc('summaries', 'farmTotals', tenantId);
  const cleanExp = stripUndefined(withTenantId(expense, tenantId));
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await setDoc(expRef, cleanExp, { merge: true });
  } else {
    await runTransaction(db, async (tx) => {
      const [prevSnap, sumSnap] = await Promise.all([tx.get(expRef), tx.get(sumRef)]);
      if (isNew && prevSnap.exists()) {
        throw new Error(`Expense reference ${expense.expenseId} already exists. Refresh the page and try again.`);
      }
      if (sumSnap.exists()) {
        const summary = sumSnap.data() as FarmSummaries;
        if (!summary.financeTotals) {
          summary.financeTotals = { totalSales: 0, totalPurchases: 0, totalExpenses: 0, totalPaymentsReceived: 0, bankInflow: 0, cashInflow: 0 };
        }
        if (!summary.batchFinancials) summary.batchFinancials = {};
        if (prevSnap.exists()) {
          const prev = prevSnap.data() as Omit<FarmExpense, 'id'>;
          summary.financeTotals.totalExpenses -= prev.amount;
          if (prev.batchId && summary.batchFinancials[prev.batchId]) {
            summary.batchFinancials[prev.batchId].operatingExpenses -= prev.amount;
          }
        } else {
          summary.counts.expenses = (summary.counts.expenses ?? 0) + 1;
        }
        summary.financeTotals.totalExpenses += cleanExp.amount;
        if (cleanExp.batchId) {
          if (!summary.batchFinancials[cleanExp.batchId]) {
            summary.batchFinancials[cleanExp.batchId] = { feedCost: 0, medCost: 0, operatingExpenses: 0 };
          }
          summary.batchFinancials[cleanExp.batchId].operatingExpenses += cleanExp.amount;
        }
        summary.updatedAt = new Date().toISOString();
        tx.set(sumRef, stripUndefined(withTenantId(summary, tenantId)));
      }
      tx.set(expRef, cleanExp, { merge: true });
    });
  }
  await queueMutation('expenses', docId, 'upsert', cleanExp, `expense:${expense.expenseId}`);
  await logAudit(userEmail, role, isNew ? 'create' : 'update', 'expenses', docId, `${expense.category}: ${expense.amount}`);
}

export async function deleteExpense(docId: string, userEmail: string, role: UserRole) {
  const tenantId = requireActiveTenantId();
  const expRef = tenantDoc('expenses', docId, tenantId);
  const sumRef = tenantDoc('summaries', 'farmTotals', tenantId);
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await deleteDoc(expRef);
    await queueMutation('expenses', docId, 'delete', undefined, `expense:${docId}`);
    await logAudit(userEmail, role, 'delete', 'expenses', docId, `Queued deletion of expense ${docId}`);
    return;
  }
  await runTransaction(db, async (tx) => {
    const [prevSnap, sumSnap] = await Promise.all([tx.get(expRef), tx.get(sumRef)]);
    if (prevSnap.exists() && sumSnap.exists()) {
      const prev = prevSnap.data() as Omit<FarmExpense, 'id'>;
      const summary = sumSnap.data() as FarmSummaries;
      if (summary.financeTotals) summary.financeTotals.totalExpenses -= prev.amount;
      summary.counts.expenses = Math.max(0, (summary.counts.expenses ?? 0) - 1);
      if (prev.batchId && summary.batchFinancials?.[prev.batchId]) {
        summary.batchFinancials[prev.batchId].operatingExpenses -= prev.amount;
      }
      summary.updatedAt = new Date().toISOString();
      tx.set(sumRef, stripUndefined(withTenantId(summary, tenantId)));
    }
    tx.delete(expRef);
  });
  await queueMutation('expenses', docId, 'delete', undefined, `expense:${docId}`);
  await logAudit(userEmail, role, 'delete', 'expenses', docId, `Deleted expense ${docId}`);
}

export const getStaff = () => fetchCollection<StaffMember>('staff', orderBy('staffId', 'asc'));

export async function saveStaff(member: Omit<StaffMember, 'id'>, docId: string, userEmail: string, role: UserRole, isNew: boolean) {
  const tenantId = requireActiveTenantId();
  const cleanMember = stripUndefined(withTenantId(member, tenantId));
  await setDoc(tenantDoc('staff', docId, tenantId), cleanMember, { merge: true });
  await queueMutation('staff', docId, 'upsert', cleanMember, `staff:${docId}`);
  await logAudit(userEmail, role, isNew ? 'create' : 'update', 'staff', docId, `${member.surname} ${member.firstName}`);
}

export async function deleteStaffMember(member: StaffMember, userEmail: string, role: UserRole) {
  if (member.authUid) {
    throw new Error('This staff profile is linked to a login account. Deactivate the login and retain the HR profile so access and audit history stay connected.');
  }
  const tenantId = requireActiveTenantId();
  await deleteDoc(tenantDoc('staff', member.id, tenantId));
  await queueMutation('staff', member.id, 'delete', undefined, `staff:${member.id}`);
  await logAudit(userEmail, role, 'delete', 'staff', member.id, `Deleted unlinked staff profile ${member.surname} ${member.firstName}`);
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  userEmail: string;
  userRole: UserRole;
  action: string;
  entity: string;
  entityId: string;
  summary: string;
  tenantId?: string;
}

export async function approveDailyRecord(
  docId: string,
  approverEmail: string,
  approverRole: UserRole
) {
  const tenantId = requireActiveTenantId();
  const recRef = tenantDoc('dailyRecords', docId, tenantId);
  await setDoc(
    recRef,
    withTenantId(
      {
        approvalStatus: 'approved',
        approvedBy: approverEmail,
        approvedAt: new Date().toISOString(),
      },
      tenantId
    ),
    { merge: true }
  );
  await logAudit(approverEmail, approverRole, 'update', 'dailyRecords', docId, `Approved production record ${docId}`);
}

export async function getUserPermissions(uid: string): Promise<PermissionMap> {
  const snap = await getDoc(tenantDoc('members', uid));
  if (!snap.exists()) return {};
  return (snap.data() as { permissions?: PermissionMap }).permissions ?? {};
}

export async function getUserAccountDetails(uid: string): Promise<{ permissions: PermissionMap; active: boolean | null; role?: UserRole; lastSeenAt?: unknown }> {
  const snap = await getDoc(tenantDoc('members', uid));
  if (!snap.exists()) return { permissions: {}, active: null };
  const data = snap.data() as { permissions?: PermissionMap; active?: boolean; role?: UserRole; lastSeenAt?: unknown };
  return { permissions: data.permissions ?? {}, active: data.active !== false, role: data.role, lastSeenAt: data.lastSeenAt };
}

export async function saveUserPermissions(
  uid: string,
  permissions: PermissionMap,
  adminEmail: string,
  adminRole: UserRole,
  targetLabel: string
) {
  const tenantId = requireActiveTenantId();
  await setDoc(tenantDoc('members', uid, tenantId), withTenantId({ permissions: compactPermissions(permissions) }, tenantId), { merge: true });
  await logAudit(adminEmail, adminRole, 'update', 'members', uid, `Updated granular permissions for ${targetLabel}`);
}

export async function savePositionTemplates(
  templates: PositionTemplate[],
  adminEmail: string,
  adminRole: UserRole
) {
  const tenantId = requireActiveTenantId();
  await setDoc(tenantDoc('lookups', 'positionTemplates', tenantId), withTenantId({ items: templates }, tenantId), { merge: true });
  await logAudit(adminEmail, adminRole, 'update', 'lookups', 'positionTemplates', 'Updated position permission templates');
}

export async function saveCustomPositions(
  positions: string[],
  adminEmail: string,
  adminRole: UserRole
) {
  const tenantId = requireActiveTenantId();
  await setDoc(tenantDoc('lookups', 'customPositions', tenantId), withTenantId({ items: positions }, tenantId), { merge: true });
  await logAudit(adminEmail, adminRole, 'update', 'lookups', 'customPositions', 'Updated configurable staff positions');
}

export const getAuditLogs = (maxRows = 100) =>
  fetchCollection<AuditLogEntry>('auditLogs', orderBy('timestamp', 'desc'), limit(maxRows));

export async function rebuildFarmSummaries(
  options?: Partial<SummaryBuilderInput>
): Promise<FarmSummaries> {
  const tenantId = requireActiveTenantId();
  const [
    batches,
    dailyRecords,
    orders,
    payments,
    customers,
    expenses,
    feedStockAdjustments,
  ] = await Promise.all([
    options?.batches ?? getBatches(),
    options?.dailyRecords ?? getAllDailyRecords(),
    options?.orders ?? getAllOrders(),
    options?.payments ?? getAllPayments(),
    options?.customers ?? getCustomersVendors(),
    options?.expenses ?? getAllExpenses(),
    options?.feedStockAdjustments ?? getAllFeedStockAdjustments(),
  ]);
  const summary = buildFarmSummariesFromData({
    batches,
    dailyRecords,
    orders,
    payments,
    customers,
    expenses,
    feedStockAdjustments,
    eggsPerCrate: options?.eggsPerCrate,
  });
  await setDoc(
    tenantDoc('summaries', 'farmTotals', tenantId),
    stripUndefined(withTenantId(summary, tenantId)),
    { merge: false }
  );
  return summary;
}
