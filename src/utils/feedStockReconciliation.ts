import type { DailyRecord, FarmSummaries, Order } from '../types/farm';

export interface ReconciledFeedLot {
  id: string;
  productName: string;
  purchased: number;
  used: number;
  adjustments: number;
  balance: number;
  unitCost: number;
  stockValue: number;
}

/** Rebuild feed stock from posted purchase lines plus usage/adjustment ledgers. */
export function reconcileFeedLots(
  orders: Order[],
  records: DailyRecord[],
  summaryLots: FarmSummaries['feedLots'] | undefined
): ReconciledFeedLot[] {
  const lots = new Map<string, ReconciledFeedLot & { recordUsage: number }>();
  const lotName = (id: string) => id.includes('_') ? id.slice(0, id.lastIndexOf('_')) : id;
  for (const [id, lot] of Object.entries(summaryLots ?? {})) {
    lots.set(id, {
      id,
      productName: lot.productName || lotName(id),
      purchased: lot.purchased || 0,
      used: lot.used || 0,
      adjustments: lot.adjustments || 0,
      balance: 0,
      unitCost: lot.unitCost || 0,
      stockValue: 0,
      recordUsage: 0,
    });
  }
  for (const order of [...orders].sort((a, b) => a.recordDate.localeCompare(b.recordDate) || a.purchaseId - b.purchaseId)) {
    if (order.orderType !== 'Purchase' || ['Cancelled', 'Draft'].includes(order.status ?? 'Posted')) continue;
    for (const item of order.items ?? []) {
      if (item.category.trim().toLowerCase() !== 'feed') continue;
      const id = item.productUniqueId || `${item.productName}_${order.purchaseId}`;
      const lot = lots.get(id) ?? {
        id, productName: item.productName, purchased: 0, used: 0, adjustments: 0,
        balance: 0, unitCost: 0, stockValue: 0, recordUsage: 0,
      };
      lot.productName = item.productName || lot.productName;
      lot.purchased += Number(item.quantity) || 0;
      const lineCost = Number(item.totalPrice) || (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0);
      if (item.quantity > 0 && lineCost > 0 && !summaryLots?.[id]) lot.unitCost = lineCost / item.quantity;
      lots.set(id, lot);
    }
  }
  for (const record of records) {
    for (const usage of record.feedUsage ?? []) {
      if (!usage.productUniqueId) continue;
      const lot = lots.get(usage.productUniqueId) ?? {
        id: usage.productUniqueId, productName: lotName(usage.productUniqueId), purchased: 0,
        used: 0, adjustments: 0, balance: 0, unitCost: 0, stockValue: 0,
        recordUsage: 0,
      };
      lot.recordUsage += Number(usage.bagUsed) || 0;
      lots.set(lot.id, lot);
    }
  }
  return [...lots.values()].map(({ recordUsage, ...lot }) => {
    const cached = summaryLots?.[lot.id];
    const purchased = lot.purchased;
    const used = cached ? cached.used : recordUsage;
    const balance = purchased - used + lot.adjustments;
    return { ...lot, purchased, used, balance, stockValue: balance * lot.unitCost };
  }).sort((a, b) => a.productName.localeCompare(b.productName) || a.id.localeCompare(b.id));
}
