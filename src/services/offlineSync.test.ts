import { describe, expect, it } from 'vitest';
import {
  ConflictResolver,
  compareVersions,
  createIdempotencyKey,
  type SyncOperation,
} from './offlineSync';

type RecordValue = { amount: number; note?: string };

function op(overrides: Partial<SyncOperation<RecordValue>> & Pick<SyncOperation<RecordValue>, 'operationId' | 'version'>): SyncOperation<RecordValue> {
  return {
    entity: 'expenses',
    recordId: 'expense-1',
    kind: 'upsert',
    payload: { amount: 100 },
    idempotencyKey: createIdempotencyKey('expenses', 'expense-number:1'),
    createdAt: '2026-12-10T00:00:00.000Z',
    actorUid: 'user-1',
    schemaVersion: 1,
    ...overrides,
  };
}

describe('offline conflict resolver', () => {
  it('is idempotent when the same operation is replayed', () => {
    const resolver = new ConflictResolver<RecordValue>();
    const operation = op({ operationId: 'a', version: { lamport: 1, deviceId: 'device-a', operationId: 'a' } });
    expect(resolver.apply(operation)).toMatchObject({ applied: true, duplicate: false });
    expect(resolver.apply(operation)).toMatchObject({ applied: false, duplicate: true });
    expect(resolver.list()).toHaveLength(1);
  });

  it('uses device ID as a deterministic tie-breaker for equal Lamport clocks', () => {
    const resolver = new ConflictResolver<RecordValue>();
    const baseVersion = { lamport: 3, deviceId: 'seed', operationId: 'seed' };
    const first = op({ operationId: 'a', payload: { amount: 100 }, version: { lamport: 4, deviceId: 'device-a', operationId: 'a' }, baseVersion });
    const second = op({ operationId: 'b', payload: { amount: 200 }, version: { lamport: 4, deviceId: 'device-b', operationId: 'b' }, baseVersion });
    resolver.apply(first);
    const result = resolver.apply(second);
    expect(result.conflict?.reason).toBe('concurrent-edit');
    expect(resolver.get('expense-1')?.payload).toEqual({ amount: 200 });
    expect(compareVersions(second.version, first.version)).toBeGreaterThan(0);
  });

  it('keeps a tombstone so an offline delete cannot be resurrected by an older update', () => {
    const resolver = new ConflictResolver<RecordValue>();
    const created = op({ operationId: 'create', version: { lamport: 2, deviceId: 'device-a', operationId: 'create' } });
    const deleted = op({ operationId: 'delete', kind: 'delete', payload: undefined, version: { lamport: 5, deviceId: 'device-a', operationId: 'delete' }, baseVersion: created.version });
    const staleEdit = op({ operationId: 'stale', payload: { amount: 999 }, version: { lamport: 3, deviceId: 'device-b', operationId: 'stale' }, baseVersion: created.version });
    resolver.apply(created);
    resolver.apply(deleted);
    expect(resolver.apply(staleEdit).applied).toBe(false);
    expect(resolver.get('expense-1')).toMatchObject({ deleted: true, payload: null });
  });

  it('collapses two records created offline with the same business key', () => {
    const resolver = new ConflictResolver<RecordValue>();
    const key = createIdempotencyKey('expenses', 'expense-number:42');
    const first = op({ recordId: 'device-a-record', operationId: 'a', idempotencyKey: key, payload: { amount: 100 }, version: { lamport: 1, deviceId: 'device-a', operationId: 'a' } });
    const second = op({ recordId: 'device-b-record', operationId: 'b', idempotencyKey: key, payload: { amount: 125 }, version: { lamport: 2, deviceId: 'device-b', operationId: 'b' } });
    resolver.apply(first);
    const result = resolver.apply(second);
    expect(result.conflict?.reason).toBe('duplicate-business-key');
    expect(resolver.list()).toHaveLength(1);
    expect(resolver.list()[0].payload).toEqual({ amount: 125 });
  });
});
