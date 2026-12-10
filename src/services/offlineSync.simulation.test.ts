import { describe, expect, it } from 'vitest';
import { ConflictResolver, compareVersions, createIdempotencyKey, type SyncOperation, type SyncVersion } from './offlineSync';

type FarmValue = { amount: number; status?: string; device?: string };

function makeOperation(
  operationId: string,
  recordId: string,
  lamport: number,
  deviceId: string,
  kind: 'upsert' | 'delete',
  idempotencyKey: string,
  payload?: FarmValue,
  baseVersion?: SyncVersion,
): SyncOperation<FarmValue> {
  return {
    operationId,
    entity: 'expenses',
    recordId,
    kind,
    payload,
    idempotencyKey,
    baseVersion,
    version: { operationId, lamport, deviceId },
    createdAt: `2026-12-10T00:00:${String(lamport).padStart(2, '0')}.000Z`,
    schemaVersion: 1,
  };
}

function snapshot(resolver: ConflictResolver<FarmValue>): string {
  return JSON.stringify({
    records: resolver.list().sort((a, b) => a.recordId.localeCompare(b.recordId)),
    conflicts: resolver.listConflicts()
      .map((conflict) => `${conflict.reason}:${conflict.winner.operationId}:${conflict.loser.operationId}`)
      .sort(),
  });
}

function shuffled<T>(items: T[], seed: number): T[] {
  const result = [...items];
  let state = seed >>> 0;
  for (let i = result.length - 1; i > 0; i -= 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

describe('multi-device offline sync simulation', () => {
  const create = makeOperation('create-expense', 'expense-1', 1, 'device-a', 'upsert', createIdempotencyKey('expenses', 'expense:1'), { amount: 100, device: 'a' });
  const editA = makeOperation('edit-a', 'expense-1', 2, 'device-a', 'upsert', create.idempotencyKey, { amount: 125, device: 'a' }, create.version);
  const editB = makeOperation('edit-b', 'expense-1', 2, 'device-b', 'upsert', create.idempotencyKey, { amount: 150, device: 'b' }, create.version);
  const childOfA = makeOperation('child-of-a', 'expense-1', 3, 'device-a', 'upsert', create.idempotencyKey, { amount: 175, device: 'a' }, editA.version);
  const duplicateCreateA = makeOperation('duplicate-a', 'expense-duplicate-a', 1, 'device-a', 'upsert', createIdempotencyKey('expenses', 'expense:2'), { amount: 200, device: 'a' });
  const duplicateCreateB = makeOperation('duplicate-b', 'expense-duplicate-b', 2, 'device-b', 'upsert', duplicateCreateA.idempotencyKey, { amount: 225, device: 'b' });
  const deleteExpense = makeOperation('delete-expense', 'expense-3', 5, 'device-c', 'delete', createIdempotencyKey('expenses', 'expense:3'), undefined, { lamport: 4, deviceId: 'device-c', operationId: 'create-expense-3' });
  const staleUpdate = makeOperation('stale-update', 'expense-3', 3, 'device-a', 'upsert', deleteExpense.idempotencyKey, { amount: 999, device: 'a' }, { lamport: 1, deviceId: 'device-a', operationId: 'create-expense-3' });
  const createExpense3 = makeOperation('create-expense-3', 'expense-3', 1, 'device-a', 'upsert', deleteExpense.idempotencyKey, { amount: 300, device: 'a' });

  const operations = [create, editA, editB, childOfA, duplicateCreateA, duplicateCreateB, createExpense3, staleUpdate, deleteExpense];

  it('converges to one identical state across 200 randomized delivery orders', () => {
    const baselineResolver = new ConflictResolver<FarmValue>();
    operations.forEach((operation) => baselineResolver.apply(operation));
    const baseline = snapshot(baselineResolver);

    for (let seed = 1; seed <= 200; seed += 1) {
      const resolver = new ConflictResolver<FarmValue>();
      shuffled(operations, seed).forEach((operation) => resolver.apply(operation));
      expect(snapshot(resolver), `delivery seed ${seed}`).toBe(baseline);
    }
  });

  it('is safe under duplicate replay and never duplicates a business key', () => {
    const resolver = new ConflictResolver<FarmValue>();
    resolver.apply(duplicateCreateA);
    resolver.apply(duplicateCreateB);
    const replay = resolver.apply(duplicateCreateB);
    expect(replay.duplicate).toBe(true);
    expect(resolver.list()).toHaveLength(1);
    expect(resolver.list()[0].payload).toEqual({ amount: 225, device: 'b' });
  });

  it('keeps the deterministic winner for concurrent edits', () => {
    const resolver = new ConflictResolver<FarmValue>();
    resolver.apply(create);
    resolver.apply(editB);
    const result = resolver.apply(editA);
    const expected = compareVersions(editA.version, editB.version) >= 0 ? editA : editB;
    expect(resolver.get('expense-1')?.version.operationId).toBe(expected.operationId);
    expect(result.conflict?.reason).toBe('concurrent-edit');
  });

  it('does not call an out-of-order child edit a conflict when its parent arrives later', () => {
    const resolver = new ConflictResolver<FarmValue>();
    resolver.apply(childOfA);
    const result = resolver.apply(editA);
    expect(result.conflict).toBeUndefined();
    expect(resolver.get('expense-1')?.version.operationId).toBe('child-of-a');
  });

  it('prevents a stale update from resurrecting a tombstone', () => {
    const resolver = new ConflictResolver<FarmValue>();
    resolver.apply(createExpense3);
    resolver.apply(deleteExpense);
    const result = resolver.apply(staleUpdate);
    expect(result.applied).toBe(false);
    expect(resolver.get('expense-3')).toMatchObject({ deleted: true, payload: null });
  });
});
