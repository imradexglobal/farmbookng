import type {
  Batch,
  BodyWeightSample,
  CustomerVendor,
  DailyRecord,
  EggCollection,
  EggProduction,
  MortalityLogEntry,
  Order,
  Payment,
  TargetProduction,
} from '../types/farm';
import type { GeneralSettings } from '../types/farmConfig';

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDisplayDate(isoDate: string | null | undefined, format: GeneralSettings['dateFormat'] = 'YYYY-MM-DD'): string {
  if (!isoDate) return '-';
  const clean = String(isoDate).slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  const [yyyy, mm, dd] = parts;
  const mIdx = Number(mm) - 1;
  const mName = SHORT_MONTHS[mIdx] || mm;
  switch (format) {
    case 'DD/MM/YYYY':
      return `${dd}/${mm}/${yyyy}`;
    case 'MM/DD/YYYY':
      return `${mm}/${dd}/${yyyy}`;
    case 'dd mmm, yyyy':
      return `${dd} ${mName}, ${yyyy}`;
    case 'dd mmm, yy':
      return `${dd} ${mName}, ${yyyy.slice(-2)}`;
    default:
      return clean;
  }
}

/**
 * Computes 1-indexed bird age in weeks matching MS Access:
 * Int((ageAtArrival + DateDiff("d", ReceivedDate, RecordDate)) / 7) + IIf(Mod 7 > 0, 1, 0)
 */
export function calculateAgeWeeks(receivedDate: string, ageAtArrivalDays: number, recordDate: string): number {
  const start = new Date(`${receivedDate}T00:00:00Z`).getTime();
  const end = new Date(`${recordDate}T00:00:00Z`).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  const diffDays = Math.floor((end - start) / (1000 * 60 * 60 * 24));
  const totalDays = ageAtArrivalDays + diffDays;
  if (totalDays <= 0) return 0;
  return Math.floor(totalDays / 7) + (totalDays % 7 > 0 ? 1 : 0);
}

/**
 * Returns the part of the cumulative mortality allowance that applies while this
 * flock has been on the farm. TargetProduction mortality values are cumulative
 * from hatch; a flock arriving at week 18 starts with a zero allowance and then
 * accrues the week 19 minus week 18 difference, and so on.
 */
export function getMortalityTargetSinceArrival(
  targets: TargetProduction[],
  arrivalAgeWeeks: number,
  currentAgeWeeks: number,
): number {
  if (currentAgeWeeks <= arrivalAgeWeeks) return 0;
  const cumulativeAtCurrentAge = targets.find((target) => target.week === currentAgeWeeks)?.mortalityTarget ?? 0;
  const cumulativeAtArrival = targets.find((target) => target.week === arrivalAgeWeeks)?.mortalityTarget ?? 0;
  return Math.max(0, cumulativeAtCurrentAge - cumulativeAtArrival);
}

/**
 * Computes Opening & Closing flock balance for each daily record of a batch.
 * Standardized on qryDailyRecords formula:
 * Balance = QuantityReceived - Mortality - Culled - Sold - Lab + Reconciliation
 */
export function computeBatchDailyBalances(batch: Batch, records: DailyRecord[]) {
  const sorted = [...records]
    .filter((r) => r.batchId === batch.batchId)
    .sort((a, b) => a.recordDate.localeCompare(b.recordDate));

  let running = batch.quantityReceived;
  return sorted.map((rec) => {
    const openingBalance = running;
    const bookBalanceAfterEvents = openingBalance - rec.mortality - rec.culled - rec.sold - rec.lab;
    const hasActualCount = Number(rec.actualFlockCount) > 0;
    // A recorded headcount is a checkpoint. Rebuild its adjustment from the
    // current opening balance so changing initial birds cannot move that count.
    const reconciliation = hasActualCount
      ? Number(rec.actualFlockCount) - bookBalanceAfterEvents
      : rec.reconciliation;
    const closingBalance = hasActualCount
      ? Number(rec.actualFlockCount)
      : bookBalanceAfterEvents + reconciliation;
    running = closingBalance;
    const ageWeeks = calculateAgeWeeks(batch.receivedDate, batch.ageAtArrival, rec.recordDate);
    return {
      ...rec,
      reconciliation,
      ageWeeks,
      openingBalance,
      closingBalance,
    };
  });
}

export interface BatchMetrics {
  balance: number;
  referenceDate: string;
  ageWeeks: number;
  losses: number;
  reconciliation: number;
  sales: number;
  lossRate: number;
}

/**
 * Computes the flock metrics shown on Flocks & Batches from daily production records.
 * A nonzero actualFlockCount resets the running balance to the counted number.
 * Loss % excludes sales and treats positive reconciliation as fewer actual losses.
 */
export function computeBatchMetrics(batch: Batch, records: DailyRecord[]): BatchMetrics {
  const balances = computeBatchDailyBalances(batch, records);
  const last = balances[balances.length - 1];
  const mortality = balances.reduce((sum, record) => sum + record.mortality, 0);
  const culled = balances.reduce((sum, record) => sum + record.culled, 0);
  const lab = balances.reduce((sum, record) => sum + record.lab, 0);
  const sales = balances.reduce((sum, record) => sum + record.sold, 0);
  const reconciliation = balances.reduce((sum, record) => sum + record.reconciliation, 0);
  const losses = mortality + culled + lab - reconciliation;
  const referenceDate = last?.recordDate || batch.receivedDate;
  return {
    balance: last?.closingBalance ?? batch.quantityReceived,
    referenceDate,
    ageWeeks: calculateAgeWeeks(batch.receivedDate, batch.ageAtArrival, referenceDate),
    losses,
    reconciliation,
    sales,
    lossRate: batch.quantityReceived > 0 ? (losses / batch.quantityReceived) * 100 : 0,
  };
}

/**
 * Computes current closing balance for a batch up to an optional cutoff date (inclusive).
 */
export function getBatchClosingBalance(batch: Batch, records: DailyRecord[], upToDate?: string): number {
  const relevantRecords = upToDate ? records.filter((record) => record.recordDate <= upToDate) : records;
  const balances = computeBatchDailyBalances(batch, relevantRecords);
  return balances[balances.length - 1]?.closingBalance ?? batch.quantityReceived;
}

/**
 * 1 crate = 30 eggs. Formats as "crates" or "crates/piecesp" matching Access FormatCrates.
 */
export function formatCrates(totalEggs: number): string {
  const sign = totalEggs < 0 ? '-' : '';
  const abs = Math.abs(Math.round(totalEggs));
  const crates = Math.floor(abs / 30);
  const pieces = abs % 30;
  if (pieces === 0) return `${sign}${crates}`;
  return `${sign}${crates}/${pieces}p`;
}

/**
 * 1 feed bag = 25 kg (matching sfrmFeedUsage).
 */
export const KG_PER_BAG = 25;
export function kgToBags(kg: number): number {
  return Math.round((kg / KG_PER_BAG) * 100) / 100;
}
export function bagsToKg(bags: number): number {
  return Math.round(bags * KG_PER_BAG * 100) / 100;
}

/**
 * Aggregates multiple egg collections for a single batch/date into a consolidated EggProduction summary.
 * Normalizes loose pieces >= 30 into full crates.
 */
export function aggregateEggCollections(collections: EggCollection[]): EggProduction & {
  saleableEggs: number;
  rejectedEggs: number;
  grossEggs: number;
} {
  let saleableEggs = 0;
  let crackedProduced = 0;
  let damagedProduced = 0;
  let weightSum = 0;
  let weightCount = 0;

  for (const c of collections) {
    const crates = Math.max(0, Math.floor(c.cratesProduced || 0));
    const pieces = Math.max(0, Math.floor(c.piecesProduced || 0));
    saleableEggs += crates * 30 + pieces;
    crackedProduced += Math.max(0, Math.floor(c.crackedProduced || 0));
    damagedProduced += Math.max(0, Math.floor(c.damagedProduced || 0));
    if (c.eggWeight !== null && c.eggWeight !== undefined && Number.isFinite(c.eggWeight)) {
      weightSum += c.eggWeight;
      weightCount += 1;
    }
  }

  const cratesProduced = Math.floor(saleableEggs / 30);
  const piecesProduced = saleableEggs % 30;
  const rejectedEggs = crackedProduced + damagedProduced;
  const grossEggs = saleableEggs + rejectedEggs;

  return {
    cratesProduced,
    piecesProduced,
    crackedProduced,
    damagedProduced,
    eggWeight: weightCount > 0 ? Math.round((weightSum / weightCount) * 100) / 100 : null,
    saleableEggs,
    rejectedEggs,
    grossEggs,
  };
}

/**
 * Aggregates multiple mortality, culled, lab, and sold log entries for a single batch/date.
 */
export function aggregateMortalityLogs(logs: MortalityLogEntry[]): {
  totalMortality: number;
  totalCulled: number;
  totalLab: number;
  totalSold: number;
  totalLosses: number;
} {
  let totalMortality = 0;
  let totalCulled = 0;
  let totalLab = 0;
  let totalSold = 0;
  for (const entry of logs) {
    const count = Math.max(0, Math.floor(entry.count || 0));
    if (entry.eventType === 'culled') {
      totalCulled += count;
    } else if (entry.eventType === 'lab') {
      totalLab += count;
    } else if (entry.eventType === 'sold') {
      totalSold += count;
    } else {
      totalMortality += count;
    }
  }
  return {
    totalMortality,
    totalCulled,
    totalLab,
    totalSold,
    totalLosses: totalMortality + totalCulled + totalLab + totalSold,
  };
}

/**
 * Required minimum sample size for body weight: 10% of active flock, capped at minimum 100 birds
 * (so 500 birds -> 50 required; 20,000 birds -> 100 required).
 */
export function requiredSampleBirds(flockCount: number): number {
  if (flockCount <= 0) return 0;
  return Math.min(100, Math.ceil(flockCount * 0.1));
}

export function aggregateBodyWeightSamples(samples: BodyWeightSample[]): {
  totalBirdsWeighed: number;
  totalNetWeightG: number;
  avgWeightG: number | null;
} {
  let totalBirdsWeighed = 0;
  let totalNetWeightG = 0;
  for (const s of samples) {
    const birds = Math.max(0, Math.floor(s.birdsWeighed || 0));
    const net = Math.max(0, s.totalWeightG - s.basketWeightG);
    totalBirdsWeighed += birds;
    totalNetWeightG += net;
  }
  return {
    totalBirdsWeighed,
    totalNetWeightG,
    avgWeightG: totalBirdsWeighed > 0 ? Math.round((totalNetWeightG / totalBirdsWeighed) * 10) / 10 : null,
  };
}

/**
 * Computes actual HDP% and target crates for a daily record.
 * Business rule:
 *   Saleable = (30 * cratesProduced) + piecesProduced
 *   Rejected = crackedProduced + (damagedProduced ?? 0)
 *   Gross Collected = Saleable + Rejected
 *   HDP% = Gross Collected / OpeningBalance
 */
export function computeEggTargetMetrics(
  openingBalance: number,
  cratesProduced: number,
  piecesProduced: number,
  ageWeeks: number,
  targets: TargetProduction[],
  crackedProduced = 0,
  damagedProduced: number | null | undefined = 0
) {
  const targetRow = targets.find((t) => t.week === ageWeeks);
  const targetHdp = targetRow?.hdp ?? 0;
  const targetCrates = openingBalance > 0 ? Math.round((targetHdp * openingBalance) / 30) : 0;
  const saleableEggs = 30 * cratesProduced + piecesProduced;
  const rejectedEggs = (crackedProduced || 0) + (damagedProduced ?? 0);
  const grossEggs = saleableEggs + rejectedEggs;
  const actualHdp = openingBalance > 0 ? grossEggs / openingBalance : 0;
  const actualCrates = Math.round(saleableEggs / 30);
  return {
    targetHdp,
    targetCrates,
    saleableEggs,
    rejectedEggs,
    grossEggs,
    actualEggs: saleableEggs,
    actualHdp,
    actualCrates,
  };
}

/**
 * Extracts Pen Name from BatchID (e.g. "20240601-007-001-Pen 1" -> "Pen 1").
 */
export function extractPenFromBatchId(batchId: string): string {
  const idx = batchId.lastIndexOf('-');
  return idx >= 0 ? batchId.slice(idx + 1).trim() : batchId;
}

/**
 * Extracts Pen Name from Egg ProductName (e.g. "Pen 1 (Large)" -> "Pen 1").
 */
export function extractPenFromProductName(productName: string): string {
  const idx = productName.indexOf('(');
  return idx > 0 ? productName.slice(0, idx).trim() : productName.trim();
}

/**
 * Computes Customer/Vendor net balance: OpeningBalance + TotalPaid - TotalPurchased.
 * Positive = credit; Negative = amount owed.
 */
export function computeCustomerBalance(
  customer: CustomerVendor,
  orders: Order[],
  payments: Payment[]
): { totalPurchased: number; totalPaid: number; netBalance: number } {
  const totalPurchased = orders
    .filter((o) => o.customerId === customer.customerId && o.status !== 'Cancelled' && o.status !== 'Draft')
    .reduce((sum, o) => sum + (o.orderType === 'Return' ? -1 : 1) * o.totalAmount, 0);
  const totalPaid = payments
    .filter((p) => p.customerId === customer.customerId)
    .reduce((sum, p) => sum + (p.paymentType === 'refund' ? -1 : 1) * p.amountPaid, 0);
  return {
    totalPurchased,
    totalPaid,
    netBalance: customer.openingBalance + totalPaid - totalPurchased,
  };
}

export interface StatementRow {
  sortOrder: number;
  transDate: string;
  purchaseId: number;
  description: string;
  purchase: number;
  payment: number;
  balance: number;
  sourceType: 'opening' | 'order' | 'payment';
  sourceId?: string;
}

/**
 * Reproduces Customer Statement.GenerateCustomerStatement without temp tables.
 */
export function buildCustomerStatement(
  customer: CustomerVendor,
  orders: Order[],
  payments: Payment[],
  fromDate: string,
  toDate: string
): StatementRow[] {
  const custOrders = orders.filter((o) => o.customerId === customer.customerId && o.status !== 'Cancelled' && o.status !== 'Draft');
  const custPayments = payments.filter((p) => p.customerId === customer.customerId);

  const priorPurchases = custOrders
    .filter((o) => o.recordDate < fromDate)
    .reduce((s, o) => s + (o.orderType === 'Return' ? -1 : 1) * o.totalAmount, 0);
  const priorPayments = custPayments
    .filter((p) => p.paymentDate < fromDate)
    .reduce((s, p) => s + (p.paymentType === 'refund' ? -1 : 1) * p.amountPaid, 0);

  let running = customer.openingBalance + priorPayments - priorPurchases;
  const rows: StatementRow[] = [
    {
      sortOrder: 0,
      transDate: fromDate,
      purchaseId: 0,
      description: 'Opening Balance',
      purchase: 0,
      payment: 0,
      balance: running,
      sourceType: 'opening',
    },
  ];

  const txns: Array<{ date: string; id: number; desc: string; purchase: number; payment: number; sourceType: 'order' | 'payment'; sourceId: string }> = [];
  for (const o of custOrders) {
    if (o.recordDate >= fromDate && o.recordDate <= toDate) {
      txns.push({
        date: o.recordDate,
        id: o.purchaseId,
        desc: `${o.orderType} - ${String(o.purchaseId).padStart(8, '0')}`,
        purchase: o.orderType === 'Return' ? -o.totalAmount : o.totalAmount,
        payment: 0,
        sourceType: 'order',
        sourceId: o.id,
      });
    }
  }
  for (const p of custPayments) {
    if (p.paymentDate >= fromDate && p.paymentDate <= toDate) {
      txns.push({
        date: p.paymentDate,
        id: 0,
        desc: `${p.paymentType === 'refund' ? 'Refund' : 'Payment'} - ${p.paymentChannel}`,
        purchase: 0,
        payment: (p.paymentType === 'refund' ? -1 : 1) * p.amountPaid,
        sourceType: 'payment',
        sourceId: p.id,
      });
    }
  }

  txns.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);

  txns.forEach((t, idx) => {
    running = running + t.payment - t.purchase;
    rows.push({
      sortOrder: idx + 1,
      transDate: t.date,
      purchaseId: t.id,
      description: t.desc,
      purchase: t.purchase,
      payment: t.payment,
      balance: running,
      sourceType: t.sourceType,
      sourceId: t.sourceId,
    });
  });

  return rows;
}

export function formatNaira(amount: number): string {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    minimumFractionDigits: 2,
  }).format(amount);
}
