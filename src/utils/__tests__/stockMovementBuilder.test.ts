import { describe, expect, it } from 'vitest';
import type { Order } from '../../types/farm';
import { buildOrderStockMovements, buildStockMovementReversal } from '../stockMovementBuilder';

const baseOrder: Omit<Order, 'id'> = {
  purchaseId: 12,
  recordDate: '2026-12-03',
  orderType: 'Purchase',
  customerId: 4,
  partyType: 'supplier',
  status: 'Posted',
  dueDate: null,
  deliveredBy: '',
  invoiceId: 'PUR-2026-000012',
  notes: '',
  totalAmount: 25000,
  items: [
    {
      productName: 'Layer Feed',
      productUniqueId: 'layer-feed_12',
      category: 'Feed',
      quantity: 5,
      unitPrice: 5000,
      discount: 0,
      totalPrice: 25000,
    },
    {
      productName: 'Egg Trays',
      productUniqueId: 'egg-trays_12',
      category: 'Other',
      quantity: 10,
      unitPrice: 100,
      discount: 0,
      totalPrice: 1000,
    },
  ],
};

describe('buildOrderStockMovements', () => {
  it('creates only inventory purchase events with deterministic IDs', () => {
    const result = buildOrderStockMovements(baseOrder, '12', 'staff@example.com', '2026-12-03T06:00:00.000Z');
    expect(result.ids).toEqual(['12__0']);
    expect(result.movements[0]).toMatchObject({
      id: '12__0',
      data: {
        productName: 'Layer Feed',
        quantity: 5,
        movementType: 'purchase',
        sourceOrderId: '12',
        sourceItemIndex: 0,
      },
    });
  });

  it('creates an egg sale event in crates and ignores unrelated sales', () => {
    const sale: Omit<Order, 'id'> = {
      ...baseOrder,
      orderType: 'Sale',
      invoiceId: 'INV-2026-000012',
      items: [
        { ...baseOrder.items[0], productName: 'Pen 1 Eggs', category: 'Egg', quantity: 3, totalPrice: 15000 },
        { ...baseOrder.items[1], productName: 'Other Item' },
      ],
    };
    const result = buildOrderStockMovements(sale, '12', 'staff@example.com', '2026-12-03T06:00:00.000Z');
    expect(result.movements).toHaveLength(1);
    expect(result.movements[0].data).toMatchObject({ movementType: 'sale', unit: 'crates', quantity: 3 });
  });

  it('creates a deterministic reversal without mutating the original movement', () => {
    const movement = buildOrderStockMovements(baseOrder, '12', 'staff@example.com', '2026-12-03T06:00:00.000Z').movements[0];
    const reversal = buildStockMovementReversal(
      { id: movement.id, ...movement.data },
      '12',
      'manager@example.com',
      '2026-12-03T07:00:00.000Z'
    );
    expect(reversal.id).toBe('12__0__reversal');
    expect(reversal.data).toMatchObject({ movementType: 'reversal', reversalOf: '12__0', quantity: 5 });
    expect(movement.data.movementType).toBe('purchase');
  });
});
