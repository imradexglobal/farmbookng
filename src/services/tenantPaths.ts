import {
  collection,
  doc,
  type CollectionReference,
  type DocumentData,
  type DocumentReference,
} from 'firebase/firestore';
import { db } from '../lib/firebase';

export const TENANT_ID_PATTERN = /^[A-Za-z0-9_-]{2,80}$/;

export type TenantSubcollection =
  | 'members'
  | 'invites'
  | 'batches'
  | 'dailyRecords'
  | 'targetProduction'
  | 'products'
  | 'stockMovements'
  | 'feedStockAdjustments'
  | 'customersVendors'
  | 'orders'
  | 'payments'
  | 'expenses'
  | 'staff'
  | 'lookups'
  | 'farmConfig'
  | 'summaries'
  | 'auditLogs'
  | 'syncOperations'
  | 'syncConflicts';

let activeTenantIdState: string | null = null;
const tenantChangeListeners = new Set<(tenantId: string | null) => void>();

export function assertValidTenantId(tenantId: string | null | undefined): string {
  const clean = typeof tenantId === 'string' ? tenantId.trim() : '';
  if (!clean || !TENANT_ID_PATTERN.test(clean)) {
    throw new Error('No active farm selected or invalid farm identifier.');
  }
  return clean;
}

export function getActiveTenantId(): string | null {
  return activeTenantIdState;
}

export function requireActiveTenantId(explicitTenantId?: string | null): string {
  return assertValidTenantId(explicitTenantId ?? activeTenantIdState);
}

export function setActiveTenantContext(tenantId: string | null): string | null {
  const next = tenantId ? assertValidTenantId(tenantId) : null;
  if (activeTenantIdState === next) return next;
  activeTenantIdState = next;
  tenantChangeListeners.forEach((listener) => listener(next));
  return next;
}

export function subscribeToActiveTenantChange(listener: (tenantId: string | null) => void): () => void {
  tenantChangeListeners.add(listener);
  return () => tenantChangeListeners.delete(listener);
}

export function farmDocRef(explicitTenantId?: string | null): DocumentReference<DocumentData> {
  const tenantId = requireActiveTenantId(explicitTenantId);
  return doc(db, 'farms', tenantId);
}

export function tenantCollection(
  name: TenantSubcollection,
  explicitTenantId?: string | null
): CollectionReference<DocumentData> {
  const tenantId = requireActiveTenantId(explicitTenantId);
  return collection(db, 'farms', tenantId, name);
}

export function tenantDoc(
  name: TenantSubcollection,
  docId: string,
  explicitTenantId?: string | null
): DocumentReference<DocumentData> {
  const tenantId = requireActiveTenantId(explicitTenantId);
  const cleanDocId = docId.trim();
  if (!cleanDocId || cleanDocId.includes('/')) {
    throw new Error(`Invalid document ID "${docId}" for ${name}.`);
  }
  return doc(db, 'farms', tenantId, name, cleanDocId);
}

export function withTenantId<T extends object>(
  data: T,
  explicitTenantId?: string | null
): T & { tenantId: string } {
  const tenantId = requireActiveTenantId(explicitTenantId);
  return { ...data, tenantId };
}

export function tenantCacheKey(scope: string, explicitTenantId?: string | null): string {
  const tenantId = requireActiveTenantId(explicitTenantId);
  return `farms/${tenantId}/${scope}`;
}

export function buildActiveTenantStorageKey(uid: string): string {
  return `farmbook.activeTenant.v1:${uid}`;
}

export function buildFarmSlug(farmName: string): string {
  return farmName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36) || 'farm';
}

export function generateTenantId(farmName: string): string {
  const slug = buildFarmSlug(farmName);
  const bytes = typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function'
    ? crypto.getRandomValues(new Uint8Array(5))
    : Array.from({ length: 5 }, () => Math.floor(Math.random() * 256));
  const suffix = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `farm_${slug}_${suffix}`;
}

export function generateDefaultFarmCode(farmName: string): string {
  const letters = farmName
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word[0])
    .join('')
    .slice(0, 4) || 'FBN';
  const suffix = String(Math.floor(10 + Math.random() * 90));
  return `${letters}-${suffix}`;
}
