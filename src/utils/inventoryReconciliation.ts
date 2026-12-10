import type { Order, StockMovement } from '../types/farm';

export interface InventoryReconciliation {
  linkedOrders: number;
  linkedMovementEvents: number;
  missingMovementEvents: number;
  reversalEvents: number;
  orphanMovementEvents: number;
}

export function reconcileLinkedInventory(orders: Order[], movements: StockMovement[]): InventoryReconciliation {
  const movementIds = new Set(movements.map((movement) => movement.id));
  const linkedIds = new Set<string>();
  let linkedOrders = 0;
  let missingMovementEvents = 0;
  orders.forEach((order) => {
    if (!order.stockMovementIds || order.stockMovementIds.length === 0) return;
    linkedOrders += 1;
    order.stockMovementIds.forEach((id) => {
      linkedIds.add(id);
      if (!movementIds.has(id)) missingMovementEvents += 1;
    });
  });
  return {
    linkedOrders,
    linkedMovementEvents: linkedIds.size - missingMovementEvents,
    missingMovementEvents,
    reversalEvents: movements.filter((movement) => movement.movementType === 'reversal').length,
    orphanMovementEvents: movements.filter((movement) => movement.sourceOrderId && !orders.some((order) => order.id === movement.sourceOrderId)).length,
  };
}
