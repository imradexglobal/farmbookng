import { collection, deleteDoc, doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  createIdempotencyKey,
  createOperation,
  ConflictResolver,
  type SyncEntity,
  type SyncOperation,
  type SyncOperationKind,
  type SyncVersion,
} from './offlineSync';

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
let operationListenerStarted = false;
let stopOperationListener: (() => void) | null = null;
let flushPromise: Promise<void> | null = null;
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
      // A request's success event fires before its transaction is committed.
      // Waiting for transaction completion prevents the UI from reporting a
      // successful upload while the local pending status is still unchanged.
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

export async function getPendingOutboxCount(): Promise<number> {
  try {
    return (await allStored()).filter((entry) => entry.status === 'pending').length;
  } catch {
    return 0;
  }
}

export async function getPendingOutboxError(): Promise<string | null> {
  try {
    const failed = (await allStored())
      .filter((entry) => entry.status === 'pending' && entry.lastError)
      .sort((a, b) => (b.lastAttemptAt ?? '').localeCompare(a.lastAttemptAt ?? ''));
    return failed[0]?.lastError ?? null;
  } catch {
    return null;
  }
}

export async function enqueueOutboxOperation<T extends Record<string, unknown>>(
  input: Omit<SyncOperation<T>, 'operationId' | 'version' | 'createdAt' | 'schemaVersion'> & { version?: SyncVersion },
): Promise<SyncOperation<T>> {
  const operation = createOperation(input);
  await putStored({ operation, status: 'pending' });
  notifyStatusChanged();
  void flushOutbox();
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
  return enqueueOutboxOperation({
    entity,
    recordId,
    kind,
    payload,
    idempotencyKey: createIdempotencyKey(entity, businessKey),
    baseVersion,
  } as Omit<SyncOperation<T>, 'operationId' | 'version' | 'createdAt' | 'schemaVersion'> & { version?: SyncVersion });
}

async function upload(entry: StoredOperation): Promise<void> {
  const firestoreOperation = withoutUndefined(entry.operation) as SyncOperation;
  await setDoc(doc(db, 'syncOperations', entry.operation.operationId), firestoreOperation, { merge: false });
  await putStored({ ...entry, status: 'uploaded', lastAttemptAt: new Date().toISOString(), lastError: undefined });
}

const remoteResolver = new ConflictResolver<Record<string, unknown>>();

async function projectWinner(operation: SyncOperation): Promise<void> {
  const target = doc(db, operation.entity, operation.recordId);
  if (operation.kind === 'delete') await deleteDoc(target);
  else await setDoc(target, operation.payload ?? {}, { merge: true });
}

function startRemoteOperationListener(): void {
  if (operationListenerStarted || typeof window === 'undefined') return;
  operationListenerStarted = true;
  stopOperationListener = onSnapshot(collection(db, 'syncOperations'), (snapshot) => {
    snapshot.docChanges().forEach((change) => {
      if (change.type === 'removed') return;
      const operation = change.doc.data() as SyncOperation;
      const result = remoteResolver.apply(operation);
      if (!result.conflict) return;
      const conflictId = `${result.conflict.winner.operationId}:${result.conflict.loser.operationId}`;
      void setDoc(doc(db, 'syncConflicts', conflictId), {
        conflictId,
        entity: result.conflict.entity,
        recordId: result.conflict.recordId,
        reason: result.conflict.reason,
        winner: result.conflict.winner,
        loser: result.conflict.loser,
        detectedAt: new Date().toISOString(),
      }, { merge: true }).catch(() => {
        // The first detector may create the record; later non-admin retries are harmless.
      });
      void projectWinner(result.conflict.winner).catch(() => {
        // A device may read an operation without having permission to project it.
      });
    });
  }, () => {
    // Firestore retries listeners when connectivity returns.
  });
}

export async function flushOutbox(): Promise<void> {
  if (flushPromise) return flushPromise;
  flushPromise = (async () => {
    try {
      const entries = (await allStored()).filter((entry) => entry.status === 'pending');
      for (const entry of entries) {
        try {
          await upload(entry);
        } catch (error) {
          await putStored({ ...entry, lastAttemptAt: new Date().toISOString(), lastError: error instanceof Error ? error.message : String(error) });
        }
      }
      notifyStatusChanged();
    } finally {
      flushPromise = null;
    }
  })();
  return flushPromise;
}

export function startOutboxSync(): () => void {
  if (typeof window === 'undefined') return () => {};
  if (!onlineListenerInstalled) {
    window.addEventListener('online', () => { void flushOutbox(); });
    onlineListenerInstalled = true;
  }
  if (retryTimer === null) {
    // Connectivity can recover without a new browser "online" event.
    retryTimer = window.setInterval(() => {
      if (navigator.onLine) void flushOutbox();
    }, 15000);
  }
  startRemoteOperationListener();
  void flushOutbox();
  return () => {
    if (retryTimer !== null) {
      window.clearInterval(retryTimer);
      retryTimer = null;
    }
    if (stopOperationListener) {
      stopOperationListener();
      stopOperationListener = null;
      operationListenerStarted = false;
    }
  };
}
