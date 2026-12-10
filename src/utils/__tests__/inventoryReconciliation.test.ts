import { describe, expect, it } from 'vitest';
import type { Order, StockMovement } from '../../types/farm';
import { reconcileLinkedInventory } from '../inventoryReconciliation';

const order = { id: 'o1', stockMovementIds: ['m1', 'm2'] } as Order;
const movement = { id: 'm1', movementType: 'purchase', sourceOrderId: 'o1' } as StockMovement;

describe('reconcileLinkedInventory', () => {
  it('reports linked, missing, reversal, and orphan events', () => {
    const result = reconcileLinkedInventory([order], [movement, { id: 'm3', movementType: 'reversal', sourceOrderId: 'old' } as StockMovement]);
    expect(result).toMatchObject({ linkedOrders: 1, linkedMovementEvents: 1, missingMovementEvents: 1, reversalEvents: 1, orphanMovementEvents: 1 });
  });
});
