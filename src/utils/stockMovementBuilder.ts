import type { Order, StockMovement } from '../types/farm';
import { isNonEggInventoryItem } from './inventoryCategories';

export interface BuiltStockMovements {
  ids: string[];
  movements: Array<{ id: string; data: Omit<StockMovement, 'id'> }>;
}

/**
 * Builds audit events for a newly posted order. This is intentionally additive:
 * existing summary balances remain the source of live inventory until migration.
 */
export function buildOrderStockMovements(
  order: Omit<Order, 'id'>,
  orderDocId: string,
  recordedBy: string,
  createdAt: string,
  movementIdPrefix = orderDocId
): BuiltStockMovements {
  const movements: BuiltStockMovements['movements'] = [];

  order.items.forEach((item, index) => {
    const isEggSale = (order.orderType === 'Sale' || order.orderType === 'Return') && item.productName.startsWith('Pen ');
    const isInventoryPurchase = order.orderType === 'Purchase' && isNonEggInventoryItem(item);
    const isInventoryReturn = order.orderType === 'Return' && isNonEggInventoryItem(item);
    if (!isEggSale && !isInventoryPurchase && !isInventoryReturn) return;

    const id = `${movementIdPrefix}__${index}`;
    const quantity = Number(item.quantity);
    const unitCost = order.orderType === 'Purchase'
      ? (quantity > 0 ? Number(item.totalPrice) / quantity : Number(item.unitPrice))
      : Number(item.unitPrice);

    movements.push({
      id,
      data: {
        productId: null,
        productName: item.productName,
        quantity,
        unit: isEggSale ? 'crates' : 'units',
        movementType: order.orderType === 'Sale' ? 'sale' : order.orderType === 'Return' ? 'return' : 'purchase',
        referenceId: order.invoiceId || String(order.purchaseId),
        unitCost: Number.isFinite(unitCost) && unitCost >= 0 ? unitCost : 0,
        movementDate: order.recordDate,
        notes: `Created from posted ${order.orderType.toLowerCase()} ${order.purchaseId}`,
        recordedBy,
        createdAt,
        sourceOrderId: orderDocId,
        sourceItemIndex: index,
      },
    });
  });

  return { ids: movements.map((movement) => movement.id), movements };
}

export function buildStockMovementReversal(
  movement: StockMovement,
  orderDocId: string,
  recordedBy: string,
  createdAt: string
): { id: string; data: Omit<StockMovement, 'id'> } {
  return {
    id: `${movement.id}__reversal`,
    data: {
      ...movement,
      movementType: 'reversal',
      referenceId: `${movement.referenceId}-VOID`,
      notes: `Reversal of ${movement.id} for cancelled order`,
      recordedBy,
      createdAt,
      sourceOrderId: orderDocId,
      reversalOf: movement.id,
    },
  };
}
