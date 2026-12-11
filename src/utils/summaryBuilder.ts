import type {
  Batch,
  CustomerVendor,
  DailyRecord,
  FarmExpense,
  FarmSummaries,
  FeedStockAdjustment,
  Order,
  Payment,
} from '../types/farm';
import { extractPenFromBatchId, extractPenFromProductName } from './farmCalculations';
import { isFeedItem, isNonEggInventoryItem } from './inventoryCategories';

export interface SummaryBuilderInput {
  batches: Batch[];
  dailyRecords: DailyRecord[];
  orders: Order[];
  payments: Payment[];
  customers: CustomerVendor[];
  expenses: FarmExpense[];
  feedStockAdjustments: FeedStockAdjustment[];
  eggsPerCrate?: number;
  updatedAt?: string;
}

export function buildFarmSummariesFromData(input: SummaryBuilderInput): FarmSummaries {
  const eggsPerCrate = input.eggsPerCrate && input.eggsPerCrate > 0 ? input.eggsPerCrate : 30;
  const summary: FarmSummaries = {
    updatedAt: input.updatedAt ?? new Date().toISOString(),
    counts: {
      batches: input.batches.length,
      dailyRecords: input.dailyRecords.length,
      orders: input.orders.length,
      payments: input.payments.length,
      customers: input.customers.length,
      expenses: input.expenses.length,
    },
    batchBalances: {},
    eggStoreByPen: {},
    feedLots: {},
    medLots: {},
    customerBalances: {},
    batchFinancials: {},
    financeTotals: {
      totalSales: 0,
      totalPurchases: 0,
      totalExpenses: 0,
      totalPaymentsReceived: 0,
      totalPaymentsMade: 0,
      bankInflow: 0,
      cashInflow: 0,
      bankOutflow: 0,
      cashOutflow: 0,
    },
  };

  for (const batch of input.batches) {
    summary.batchBalances[batch.batchId] = {
      closingBalance: Number(batch.quantityReceived) || 0,
      totalMortality: 0,
      totalCulled: 0,
      totalSold: 0,
      totalLab: 0,
      totalReconciliation: 0,
      latestRecordDate: batch.receivedDate || '',
    };
  }

  for (const customer of input.customers) {
    const cid = String(customer.customerId);
    summary.customerBalances[cid] = {
      totalPurchased: 0,
      totalPaid: 0,
      netBalance: Number(customer.openingBalance) || 0,
    };
  }

  const sortedOrders = [...input.orders].sort(
    (a, b) => a.recordDate.localeCompare(b.recordDate) || a.purchaseId - b.purchaseId
  );

  for (const ord of sortedOrders) {
    if (ord.status === 'Cancelled' || ord.status === 'Draft') continue;
    const fin = summary.financeTotals!;
    if (ord.orderType === 'Sale') {
      fin.totalSales += Number(ord.totalAmount) || 0;
    } else if (ord.orderType === 'Return') {
      fin.totalSales -= Number(ord.totalAmount) || 0;
    } else if (ord.orderType === 'Purchase') {
      fin.totalPurchases += Number(ord.totalAmount) || 0;
    }

    if (ord.customerId !== null && ord.customerId !== undefined) {
      const cid = String(ord.customerId);
      if (!summary.customerBalances[cid]) {
        summary.customerBalances[cid] = { totalPurchased: 0, totalPaid: 0, netBalance: 0 };
      }
      const balanceSign = ord.orderType === 'Return' ? -1 : 1;
      summary.customerBalances[cid].totalPurchased += balanceSign * (Number(ord.totalAmount) || 0);
      summary.customerBalances[cid].netBalance -= balanceSign * (Number(ord.totalAmount) || 0);
    }

    if (ord.orderType === 'Sale' || ord.orderType === 'Return') {
      const sign = ord.orderType === 'Return' ? -1 : 1;
      for (const it of ord.items || []) {
        if (it.productName.startsWith('Pen ')) {
          const pen = extractPenFromProductName(it.productName);
          if (!summary.eggStoreByPen[pen]) {
            summary.eggStoreByPen[pen] = { producedEggs: 0, soldEggs: 0, balanceEggs: 0 };
          }
          summary.eggStoreByPen[pen].soldEggs += sign * Math.round((Number(it.quantity) || 0) * eggsPerCrate);
          summary.eggStoreByPen[pen].balanceEggs =
            summary.eggStoreByPen[pen].producedEggs - summary.eggStoreByPen[pen].soldEggs;
        }
      }
    } else if (ord.orderType === 'Purchase') {
      for (const it of ord.items || []) {
        const uid = it.productUniqueId;
        if (!uid) continue;
        const qty = Number(it.quantity) || 0;
        const total = Number(it.totalPrice) || 0;
        const effectiveUnitCost = qty > 0 ? total / qty : Number(it.unitPrice) || 0;
        if (isFeedItem(it)) {
          if (!summary.feedLots[uid]) {
            summary.feedLots[uid] = {
              productName: it.productName,
              purchased: 0,
              used: 0,
              balance: 0,
              unitCost: effectiveUnitCost,
              purchasedCost: 0,
              usedCost: 0,
              stockValue: 0,
            };
          }
          const lot = summary.feedLots[uid];
          lot.productName = lot.productName || it.productName;
          if (effectiveUnitCost > 0) lot.unitCost = effectiveUnitCost;
          lot.purchased += qty;
          lot.purchasedCost = (lot.purchasedCost ?? 0) + total;
        } else if (isNonEggInventoryItem(it)) {
          if (!summary.medLots[uid]) {
            summary.medLots[uid] = {
              productName: it.productName,
              category: it.category || '',
              purchased: 0,
              used: 0,
              balance: 0,
              unitCost: effectiveUnitCost,
              purchasedCost: 0,
              usedCost: 0,
              stockValue: 0,
            };
          }
          const lot = summary.medLots[uid];
          lot.productName = lot.productName || it.productName;
          if (effectiveUnitCost > 0) lot.unitCost = effectiveUnitCost;
          lot.purchased += qty;
          lot.purchasedCost = (lot.purchasedCost ?? 0) + total;
        }
      }
    }
  }

  const sortedAdjustments = [...input.feedStockAdjustments].sort(
    (a, b) => a.adjustmentDate.localeCompare(b.adjustmentDate) || a.createdAt.localeCompare(b.createdAt)
  );
  for (const adj of sortedAdjustments) {
    const uid = adj.productUniqueId;
    if (!uid) continue;
    if (!summary.feedLots[uid]) {
      summary.feedLots[uid] = {
        productName: adj.productName,
        purchased: 0,
        used: 0,
        adjustments: 0,
        balance: 0,
        unitCost: Number(adj.unitCost) || 0,
        purchasedCost: 0,
        usedCost: 0,
        stockValue: 0,
      };
    }
    const lot = summary.feedLots[uid];
    lot.adjustments = (lot.adjustments ?? 0) + (adj.direction === 'in' ? adj.quantity : -adj.quantity);
    lot.productName = lot.productName || adj.productName;
    if (adj.unitCost > 0) lot.unitCost = adj.unitCost;
  }

  const sortedDaily = [...input.dailyRecords].sort(
    (a, b) => a.recordDate.localeCompare(b.recordDate) || (a.dailyRecordId || 0) - (b.dailyRecordId || 0)
  );
  for (const rec of sortedDaily) {
    if (!summary.batchBalances[rec.batchId]) {
      summary.batchBalances[rec.batchId] = {
        closingBalance: 0,
        totalMortality: 0,
        totalCulled: 0,
        totalSold: 0,
        totalLab: 0,
        totalReconciliation: 0,
        latestRecordDate: rec.recordDate,
      };
    }
    const bb = summary.batchBalances[rec.batchId];
    const mort = Number(rec.mortality) || 0;
    const culled = Number(rec.culled) || 0;
    const sold = Number(rec.sold) || 0;
    const lab = Number(rec.lab) || 0;
    const recon = Number(rec.reconciliation) || 0;
    bb.totalMortality += mort;
    bb.totalCulled += culled;
    bb.totalSold += sold;
    bb.totalLab += lab;
    bb.totalReconciliation += recon;
    bb.closingBalance += -mort - culled - sold - lab + recon;
    if (rec.recordDate > bb.latestRecordDate) bb.latestRecordDate = rec.recordDate;

    if (rec.eggProduction) {
      const pen = extractPenFromBatchId(rec.batchId);
      if (!summary.eggStoreByPen[pen]) {
        summary.eggStoreByPen[pen] = { producedEggs: 0, soldEggs: 0, balanceEggs: 0 };
      }
      const eggs = (Number(rec.eggProduction.cratesProduced) || 0) * eggsPerCrate + (Number(rec.eggProduction.piecesProduced) || 0);
      summary.eggStoreByPen[pen].producedEggs += eggs;
      summary.eggStoreByPen[pen].balanceEggs =
        summary.eggStoreByPen[pen].producedEggs - summary.eggStoreByPen[pen].soldEggs;
    }

    if (!summary.batchFinancials) summary.batchFinancials = {};
    if (!summary.batchFinancials[rec.batchId]) {
      summary.batchFinancials[rec.batchId] = { feedCost: 0, medCost: 0, operatingExpenses: 0 };
    }
    const bf = summary.batchFinancials[rec.batchId];

    for (const f of rec.feedUsage || []) {
      if (!f.productUniqueId) continue;
      if (!summary.feedLots[f.productUniqueId]) {
        summary.feedLots[f.productUniqueId] = {
          purchased: 0,
          used: 0,
          balance: 0,
          unitCost: 0,
          purchasedCost: 0,
          usedCost: 0,
          stockValue: 0,
        };
      }
      const lot = summary.feedLots[f.productUniqueId];
      const bags = Number(f.bagUsed) || 0;
      lot.used += bags;
      const cost = bags * (lot.unitCost ?? 0);
      lot.usedCost = (lot.usedCost ?? 0) + cost;
      bf.feedCost += cost;
    }

    for (const m of rec.medicationUsage || []) {
      if (!m.productUniqueId) continue;
      if (!summary.medLots[m.productUniqueId]) {
        summary.medLots[m.productUniqueId] = {
          category: m.category || '',
          purchased: 0,
          used: 0,
          balance: 0,
          unitCost: 0,
          purchasedCost: 0,
          usedCost: 0,
          stockValue: 0,
        };
      }
      const lot = summary.medLots[m.productUniqueId];
      const qtyUsed = Number(m.qtyUsed) || 0;
      lot.used += qtyUsed;
      const cost = qtyUsed * (lot.unitCost ?? 0);
      lot.usedCost = (lot.usedCost ?? 0) + cost;
      bf.medCost += cost;
    }
  }

  for (const lot of Object.values(summary.feedLots)) {
    lot.balance = lot.purchased - lot.used + (lot.adjustments ?? 0);
    lot.stockValue = lot.balance * (lot.unitCost ?? 0);
  }
  for (const lot of Object.values(summary.medLots)) {
    lot.balance = lot.purchased - lot.used;
    lot.stockValue = lot.balance * (lot.unitCost ?? 0);
  }

  const sortedPayments = [...input.payments].sort(
    (a, b) => a.paymentDate.localeCompare(b.paymentDate) || a.paymentId - b.paymentId
  );
  for (const payment of sortedPayments) {
    const fin = summary.financeTotals!;
    const effectiveAmount = (payment.paymentType === 'refund' ? -1 : 1) * (Number(payment.amountPaid) || 0);
    if (payment.customerId !== null && payment.customerId !== undefined) {
      const cid = String(payment.customerId);
      if (!summary.customerBalances[cid]) {
        summary.customerBalances[cid] = { totalPurchased: 0, totalPaid: 0, netBalance: 0 };
      }
      summary.customerBalances[cid].totalPaid += effectiveAmount;
      summary.customerBalances[cid].netBalance += effectiveAmount;
    }
    const isCash = String(payment.paymentChannel).toLowerCase() === 'cash';
    if (payment.partyType === 'supplier') {
      fin.totalPaymentsMade = (fin.totalPaymentsMade ?? 0) + effectiveAmount;
      if (isCash) fin.cashOutflow = (fin.cashOutflow ?? 0) + effectiveAmount;
      else fin.bankOutflow = (fin.bankOutflow ?? 0) + effectiveAmount;
    } else {
      fin.totalPaymentsReceived += effectiveAmount;
      if (isCash) fin.cashInflow += effectiveAmount;
      else fin.bankInflow += effectiveAmount;
    }
  }

  for (const exp of input.expenses) {
    const amount = Number(exp.amount) || 0;
    summary.financeTotals!.totalExpenses += amount;
    if (exp.batchId) {
      if (!summary.batchFinancials) summary.batchFinancials = {};
      if (!summary.batchFinancials[exp.batchId]) {
        summary.batchFinancials[exp.batchId] = { feedCost: 0, medCost: 0, operatingExpenses: 0 };
      }
      summary.batchFinancials[exp.batchId].operatingExpenses += amount;
    }
  }

  return summary;
}
