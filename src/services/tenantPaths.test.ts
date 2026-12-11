import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertValidTenantId,
  buildActiveTenantStorageKey,
  generateDefaultFarmCode,
  generateTenantId,
  getActiveTenantId,
  requireActiveTenantId,
  setActiveTenantContext,
  subscribeToActiveTenantChange,
  TENANT_ID_PATTERN,
  tenantCacheKey,
  tenantCollection,
  tenantDoc,
  withTenantId,
} from './tenantPaths';

vi.mock('../lib/firebase', () => ({
  db: { __isMockDb: true },
}));

vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  doc: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
}));

describe('tenantPaths', () => {
  afterEach(() => {
    setActiveTenantContext(null);
  });

  it('fails closed when no active tenant is selected', () => {
    expect(getActiveTenantId()).toBeNull();
    expect(() => requireActiveTenantId()).toThrow(/no active farm selected/i);
    expect(() => tenantCacheKey('batches')).toThrow(/no active farm selected/i);
    expect(() => withTenantId({ name: 'test' })).toThrow(/no active farm selected/i);
  });

  it('validates tenantId format and rejects traversal/invalid IDs', () => {
    expect(() => assertValidTenantId('')).toThrow();
    expect(() => assertValidTenantId('a')).toThrow();
    expect(() => assertValidTenantId('farm/nested')).toThrow();
    expect(() => assertValidTenantId('farm with spaces')).toThrow();
    expect(assertValidTenantId('farm_alpha-01')).toBe('farm_alpha-01');
  });

  it('notifies subscribers cleanly on tenant changes and scopes cache/payload helpers', () => {
    const events: Array<string | null> = [];
    const unsubscribe = subscribeToActiveTenantChange((tenantId) => events.push(tenantId));

    setActiveTenantContext('farm-a');
    setActiveTenantContext('farm-a'); // no duplicate notification
    setActiveTenantContext('farm-b');
    setActiveTenantContext(null);
    unsubscribe();

    expect(events).toEqual(['farm-a', 'farm-b', null]);

    setActiveTenantContext('farm-a');
    expect(requireActiveTenantId()).toBe('farm-a');
    expect(tenantCacheKey('orders')).toBe('farms/farm-a/orders');
    expect(withTenantId({ batchId: 'B1', farmId: 1 })).toEqual({
      batchId: 'B1',
      farmId: 1,
      tenantId: 'farm-a',
    });
    // Preserves legacy numeric Batch.farmId untouched
    expect(withTenantId({ batchId: 'B1', farmId: 42 }).farmId).toBe(42);
    expect(buildActiveTenantStorageKey('uid123')).toBe('farmbook.activeTenant.v1:uid123');
  });

  it('generates valid unique tenant IDs and farm codes', () => {
    const id1 = generateTenantId('Greenfield Poultry Farms');
    const id2 = generateTenantId('Greenfield Poultry Farms');
    expect(id1).not.toBe(id2);
    expect(TENANT_ID_PATTERN.test(id1)).toBe(true);
    expect(id1.startsWith('farm_greenfield-poultry-farms_')).toBe(true);
    expect(generateDefaultFarmCode('Babagiwa Poultry')).toMatch(/^BP-\d{2}$/);
  });

  it('builds tenant-scoped Firestore paths and blocks invalid or missing tenants', () => {
    expect(() => tenantCollection('batches')).toThrow(/no active farm selected/i);
    expect(() => tenantDoc('batches', 'B1')).toThrow(/no active farm selected/i);

    setActiveTenantContext('farm-alpha');
    expect(tenantCollection('batches').path).toBe('farms/farm-alpha/batches');
    expect(tenantDoc('orders', '1001').path).toBe('farms/farm-alpha/orders/1001');
    expect(tenantDoc('summaries', 'farmTotals', 'farm-beta').path).toBe('farms/farm-beta/summaries/farmTotals');
    expect(() => tenantDoc('batches', '')).toThrow(/invalid document id/i);
    expect(() => tenantDoc('batches', 'bad/id')).toThrow(/invalid document id/i);
  });
});
