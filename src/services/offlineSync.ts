export type SyncEntity =
  | 'batches'
  | 'dailyRecords'
  | 'orders'
  | 'payments'
  | 'expenses'
  | 'products'
  | 'customersVendors'
  | 'staff'
  | 'targetProduction'
  | 'feedStockAdjustments'
  | 'stockMovements';

export type SyncOperationKind = 'upsert' | 'delete';

export interface SyncVersion {
  lamport: number;
  deviceId: string;
  operationId: string;
}

export interface SyncOperation<T extends Record<string, unknown> = Record<string, unknown>> {
  operationId: string;
  tenantId?: string;
  entity: SyncEntity;
  recordId: string;
  kind: SyncOperationKind;
  payload?: T;
  /** Stable business key used to collapse the same offline intent on two devices. */
  idempotencyKey: string;
  /** Version observed by the editor before this operation was created. */
  baseVersion?: SyncVersion;
  version: SyncVersion;
  createdAt: string;
  actorUid?: string;
  schemaVersion: 1;
}

export interface MaterializedRecord<T> {
  recordId: string;
  payload: T | null;
  deleted: boolean;
  version: SyncVersion;
}

export interface SyncConflict<T extends Record<string, unknown>> {
  entity: SyncEntity;
  recordId: string;
  winner: SyncOperation<T>;
  loser: SyncOperation<T>;
  reason: 'concurrent-edit' | 'duplicate-business-key';
}

export interface ApplyResult<T extends Record<string, unknown>> {
  applied: boolean;
  duplicate: boolean;
  conflict?: SyncConflict<T>;
}

const DEVICE_STORAGE_KEY = 'farmbook.sync.device-id';
const CLOCK_STORAGE_KEY = 'farmbook.sync.lamport';

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export function getDeviceId(): string {
  if (typeof localStorage === 'undefined') return 'server-device';
  const existing = localStorage.getItem(DEVICE_STORAGE_KEY);
  if (existing) return existing;
  const created = randomId();
  localStorage.setItem(DEVICE_STORAGE_KEY, created);
  return created;
}

function readClock(): number {
  if (typeof localStorage === 'undefined') return 0;
  return Number(localStorage.getItem(CLOCK_STORAGE_KEY) ?? 0) || 0;
}

function writeClock(value: number): void {
  if (typeof localStorage !== 'undefined') localStorage.setItem(CLOCK_STORAGE_KEY, String(value));
}

export function observeVersion(version?: SyncVersion): number {
  const next = Math.max(readClock(), version?.lamport ?? 0) + 1;
  writeClock(next);
  return next;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value as Record<string, unknown>).sort().map((key) => `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`).join(',')}}`;
}

function hash(value: string): string {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function createIdempotencyKey(entity: SyncEntity, businessKey: string): string {
  return `${entity}:${hash(businessKey.trim().toLowerCase())}`;
}

export function createOperation<T extends Record<string, unknown>>(
  input: Omit<SyncOperation<T>, 'operationId' | 'version' | 'createdAt' | 'schemaVersion'> & { version?: SyncVersion },
): SyncOperation<T> {
  const deviceId = input.version?.deviceId ?? getDeviceId();
  const lamport = observeVersion(input.version);
  const version: SyncVersion = { lamport, deviceId, operationId: '' };
  const operationId = `${deviceId}:${lamport}:${hash(stableStringify({ entity: input.entity, recordId: input.recordId, kind: input.kind, payload: input.payload, idempotencyKey: input.idempotencyKey }))}`;
  version.operationId = operationId;
  return { ...input, operationId, version, createdAt: new Date().toISOString(), schemaVersion: 1 };
}

export function compareVersions(a: SyncVersion, b: SyncVersion): number {
  if (a.lamport !== b.lamport) return a.lamport - b.lamport;
  const byDevice = a.deviceId.localeCompare(b.deviceId);
  return byDevice !== 0 ? byDevice : a.operationId.localeCompare(b.operationId);
}

export class ConflictResolver<T extends Record<string, unknown>> {
  private readonly records = new Map<string, MaterializedRecord<T>>();
  private readonly operations = new Map<string, SyncOperation<T>>();
  private readonly businessKeys = new Map<string, string>();
  private readonly conflicts: SyncConflict<T>[] = [];

  apply(operation: SyncOperation<T>): ApplyResult<T> {
    if (this.operations.has(operation.operationId)) return { applied: false, duplicate: true };
    this.operations.set(operation.operationId, operation);
    this.rebuildConflicts();

    const priorRecordId = this.businessKeys.get(operation.idempotencyKey);
    if (priorRecordId && priorRecordId !== operation.recordId) {
      const prior = this.records.get(priorRecordId);
      const priorOperation = prior ? this.operations.get(prior.version.operationId) : undefined;
      if (priorOperation) {
        const winner = compareVersions(operation.version, priorOperation.version) >= 0 ? operation : priorOperation;
        const loser = winner === operation ? priorOperation : operation;
        const conflict: SyncConflict<T> = { entity: operation.entity, recordId: winner.recordId, winner, loser, reason: 'duplicate-business-key' };
        if (winner === operation) this.records.delete(priorRecordId);
        else return { applied: false, duplicate: false, conflict };
        this.businessKeys.set(operation.idempotencyKey, operation.recordId);
        this.records.set(operation.recordId, this.materialize(operation));
        return { applied: true, duplicate: false, conflict };
      }
    }

    const current = this.records.get(operation.recordId);
    if (!current) {
      this.businessKeys.set(operation.idempotencyKey, operation.recordId);
      this.records.set(operation.recordId, this.materialize(operation));
      return { applied: true, duplicate: false };
    }

    const currentOperation = this.operations.get(current.version.operationId);
    if (!currentOperation) throw new Error(`Missing operation ${current.version.operationId}`);
    const isCausallyRelated = this.isDescendant(currentOperation, operation.operationId)
      || this.isDescendant(operation, current.version.operationId);
    const isConcurrent = Boolean(operation.baseVersion) && !isCausallyRelated;
    const winner = compareVersions(operation.version, current.version) >= 0 ? operation : currentOperation;
    const loser = winner === operation ? currentOperation : operation;
    const conflict = isConcurrent ? { entity: operation.entity, recordId: operation.recordId, winner, loser, reason: 'concurrent-edit' as const } : undefined;
    if (winner !== operation) return { applied: false, duplicate: false, conflict };
    this.records.set(operation.recordId, this.materialize(operation));
    this.businessKeys.set(operation.idempotencyKey, operation.recordId);
    return { applied: true, duplicate: false, conflict };
  }

  get(recordId: string): MaterializedRecord<T> | undefined { return this.records.get(recordId); }
  list(): MaterializedRecord<T>[] { return [...this.records.values()]; }
  listConflicts(): SyncConflict<T>[] { return [...this.conflicts]; }

  private materialize(operation: SyncOperation<T>): MaterializedRecord<T> {
    return { recordId: operation.recordId, payload: operation.kind === 'delete' ? null : operation.payload ?? null, deleted: operation.kind === 'delete', version: operation.version };
  }

  private isDescendant(operation: SyncOperation<T>, ancestorOperationId: string): boolean {
    const visited = new Set<string>();
    let base = operation.baseVersion;
    while (base && !visited.has(base.operationId)) {
      if (base.operationId === ancestorOperationId) return true;
      visited.add(base.operationId);
      const parent = this.operations.get(base.operationId);
      base = parent?.baseVersion;
    }
    return false;
  }

  private rebuildConflicts(): void {
    this.conflicts.length = 0;
    const operations = [...this.operations.values()];
    const seenPairs = new Set<string>();
    for (let i = 0; i < operations.length; i += 1) {
      for (let j = i + 1; j < operations.length; j += 1) {
        const left = operations[i];
        const right = operations[j];
        const sameRecord = left.entity === right.entity && left.recordId === right.recordId;
        const sameBusinessKey = left.entity === right.entity && left.idempotencyKey === right.idempotencyKey;
        if (!sameRecord && !sameBusinessKey) continue;
        if (this.isDescendant(left, right.operationId) || this.isDescendant(right, left.operationId)) continue;
        const pairKey = [left.operationId, right.operationId].sort().join(':');
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);
        const winner = compareVersions(left.version, right.version) >= 0 ? left : right;
        const loser = winner === left ? right : left;
        this.conflicts.push({
          entity: winner.entity,
          recordId: winner.recordId,
          winner,
          loser,
          reason: sameRecord ? 'concurrent-edit' : 'duplicate-business-key',
        });
      }
    }
    this.conflicts.sort((a, b) => `${a.reason}:${a.winner.operationId}:${a.loser.operationId}`.localeCompare(`${b.reason}:${b.winner.operationId}:${b.loser.operationId}`));
  }
}
