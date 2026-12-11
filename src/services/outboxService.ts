import { deleteDoc, onSnapshot, setDoc } from 'firebase/firestore';
import {
  createIdempotencyKey,
  createOperation,
  ConflictResolver,
  type SyncEntity,
  type SyncOperation,
  type SyncOperationKind,
  type SyncVersion,
} from './offlineSync';
import {
  getActiveTenantId,
  requireActiveTenantId,
  tenantCollection,
  tenantDoc,
  withTenantId,
} from './tenantPaths';

type OutboxStatus = 'pending' | 'uploaded';
interface StoredOperation<T extends Record<string, unknown> = Record<string, unknown>> {
  operation: SyncOperation<T>;
  status: OutboxStatus;
  lastAttemptAt?: string;
  lastError?: string;
}

const DB_NAME = 'farmbook-outbox';
const DB_VERSION = 1;
const STORE = 'operations';
let onlineListenerInstalled = false;
let activeSyncTenantId: string | null = null;
let stopOperationListener: (() => void) | null = null;
const flushPromises = new Map<string, Promise<void>>();
let retryTimer: number | null = null;
const statusListeners = new Set<() => void>();

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable; offline outbox cannot be opened.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => reject(request.error ?? new Error('Unable to open offline outbox.'));
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE, { keyPath: 'operation.operationId' });
    };
    request.onsuccess = () => resolve(request.result);
  });
}

async function putStored(value: StoredOperation): Promise<void> {
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).put(value);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('Unable to store offline operation.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Offline operation storage was aborted.'));
    });
  } finally {
    database.close();
  }
}

async function allStored(): Promise<StoredOperation[]> {
  const database = await openDatabase();
  try {
    return await new Promise<StoredOperation[]>((resolve, reject) => {
      const transaction = database.transaction(STORE, 'readonly');
      const request = transaction.objectStore(STORE).getAll();
      let values: StoredOperation[] = [];
      request.onsuccess = () => { values = request.result as StoredOperation[]; };
      request.onerror = () => reject(request.error ?? new Error('Unable to read offline outbox.'));
      transaction.oncomplete = () => resolve(values);
      transaction.onerror = () => reject(transaction.error ?? new Error('Unable to read offline outbox.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Offline outbox read was aborted.'));
    });
  } finally {
    database.close();
  }
}

function withoutUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.filter((child) => child !== undefined).map(withoutUndefined);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, child]) => child !== undefined)
        .map(([key, child]) => [key, withoutUndefined(child)])
    );
  }
  return value;
}

function notifyStatusChanged(): void {
  statusListeners.forEach((listener) => listener());
}

export function subscribeToOutboxStatus(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

export async function getPendingOutboxCount(explicitTenantId?: string | null): Promise<number> {
  const tenantId = explicitTenantId ?? getActiveTenantId();
  if (!tenantId) return 0;
  try {
    return (await allStored()).filter(
      (entry) => entry.status === 'pending' && entry.operation.tenantId === tenantId
    ).length;
  } catch {
    return 0;
  }
}

export async function getPendingOutboxError(explicitTenantId?: string | null): Promise<string | null> {
  const tenantId = explicitTenantId ?? getActiveTenantId();
  if (!tenantId) return null;
  try {
    const failed = (await allStored())
      .filter((entry) => entry.status === 'pending' && entry.operation.tenantId === tenantId && entry.lastError)
      .sort((a, b) => (b.lastAttemptAt ?? '').localeCompare(a.lastAttemptAt ?? ''));
    return failed[0]?.lastError ?? null;
  } catch {
    return null;
  }
}

export async function enqueueOutboxOperation<T extends Record<string, unknown>>(
  input: Omit<SyncOperation<T>, 'operationId' | 'version' | 'createdAt' | 'schemaVersion'> & { version?: SyncVersion },
): Promise<SyncOperation<T>> {
  const tenantId = requireActiveTenantId(input.tenantId);
  const operation = createOperation({
    ...input,
    tenantId,
    payload: input.payload ? withTenantId(input.payload, tenantId) : undefined,
  });
  await putStored({ operation, status: 'pending' });
  notifyStatusChanged();
  void flushOutbox(tenantId);
  return operation;
}

export async function queueMutation<T extends Record<string, unknown>>(
  entity: SyncEntity,
  recordId: string,
  kind: SyncOperationKind,
  payload: T | undefined,
  businessKey: string,
  baseVersion?: SyncVersion,
): Promise<SyncOperation<T>> {
  const tenantId = requireActiveTenantId();
  return enqueueOutboxOperation({
    tenantId,
    entity,
    recordId,
    kind,
    payload,
    idempotencyKey: createIdempotencyKey(entity, `${tenantId}:${businessKey}`),
    baseVersion,
  } as Omit<SyncOperation<T>, 'operationId' | 'version' | 'createdAt' | 'schemaVersion'> & { version?: SyncVersion });
}

async function upload(entry: StoredOperation, tenantId: string): Promise<void> {
  if (entry.operation.tenantId !== tenantId) return;
  const firestoreOperation = withoutUndefined({
    ...entry.operation,
    tenantId,
    payload: entry.operation.payload ? withTenantId(entry.operation.payload, tenantId) : undefined,
  }) as SyncOperation;
  await setDoc(tenantDoc('syncOperations', entry.operation.operationId, tenantId), firestoreOperation, { merge: false });
  await putStored({ ...entry, status: 'uploaded', lastAttemptAt: new Date().toISOString(), lastError: undefined });
}

async function projectWinner(operation: SyncOperation, tenantId: string): Promise<void> {
  if (operation.tenantId !== tenantId) return;
  const target = tenantDoc(operation.entity, operation.recordId, tenantId);
  if (operation.kind === 'delete') await deleteDoc(target);
  else await setDoc(target, withTenantId(operation.payload ?? {}, tenantId), { merge: true });
}

function startRemoteOperationListener(tenantId: string): void {
  if (activeSyncTenantId === tenantId && stopOperationListener) return;
  if (stopOperationListener) {
    stopOperationListener();
    stopOperationListener = null;
  }
  if (typeof window === 'undefined') return;
  activeSyncTenantId = tenantId;
  const remoteResolver = new ConflictResolver<Record<string, unknown>>();
  stopOperationListener = onSnapshot(tenantCollection('syncOperations', tenantId), (snapshot) => {
    snapshot.docChanges().forEach((change) => {
      if (change.type === 'removed') return;
      const operation = change.doc.data() as SyncOperation;
      if (operation.tenantId && operation.tenantId !== tenantId) return;
      const result = remoteResolver.apply(operation);
      if (!result.conflict) return;
      const conflictId = `${result.conflict.winner.operationId}:${result.conflict.loser.operationId}`;
      void setDoc(
        tenantDoc('syncConflicts', conflictId, tenantId),
        {
          conflictId,
          tenantId,
          entity: result.conflict.entity,
          recordId: result.conflict.recordId,
          reason: result.conflict.reason,
          winner: result.conflict.winner,
          loser: result.conflict.loser,
          detectedAt: new Date().toISOString(),
        },
        { merge: true }
      ).catch(() => {
        // The first detector may create the record; later non-admin retries are harmless.
      });
      void projectWinner(result.conflict.winner, tenantId).catch(() => {
        // A device may read an operation without having permission to project it.
      });
    });
  }, () => {
    // Firestore retries listeners when connectivity returns.
  });
}

export async function flushOutbox(explicitTenantId?: string | null): Promise<void> {
  const tenantId = explicitTenantId ?? getActiveTenantId();
  if (!tenantId) return;
  const existing = flushPromises.get(tenantId);
  if (existing) return existing;
  const promise = (async () => {
    try {
      const entries = (await allStored()).filter(
        (entry) => entry.status === 'pending' && entry.operation.tenantId === tenantId
      );
      for (const entry of entries) {
        if (getActiveTenantId() && getActiveTenantId() !== tenantId) break;
        try {
          await upload(entry, tenantId);
        } catch (error) {
          await putStored({ ...entry, lastAttemptAt: new Date().toISOString(), lastError: error instanceof Error ? error.message : String(error) });
        }
      }
      notifyStatusChanged();
    } finally {
      flushPromises.delete(tenantId);
    }
  })();
  flushPromises.set(tenantId, promise);
  return promise;
}

export function startOutboxSync(tenantId?: string): () => void {
  if (typeof window === 'undefined') return () => {};
  const resolvedTenantId = tenantId ?? getActiveTenantId();
  if (!resolvedTenantId) return () => {};

  if (!onlineListenerInstalled) {
    window.addEventListener('online', () => { void flushOutbox(); });
    onlineListenerInstalled = true;
  }
  if (retryTimer !== null) {
    window.clearInterval(retryTimer);
    retryTimer = null;
  }
  retryTimer = window.setInterval(() => {
    if (navigator.onLine) void flushOutbox(resolvedTenantId);
  }, 15000);

  startRemoteOperationListener(resolvedTenantId);
  void flushOutbox(resolvedTenantId);
  notifyStatusChanged();

  return () => {
    if (retryTimer !== null) {
      window.clearInterval(retryTimer);
      retryTimer = null;
    }
    if (stopOperationListener) {
      stopOperationListener();
      stopOperationListener = null;
    }
    if (activeSyncTenantId === resolvedTenantId) {
      activeSyncTenantId = null;
    }
    notifyStatusChanged();
  };
}
