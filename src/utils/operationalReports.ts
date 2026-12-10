import type { Batch, DailyRecord, FeedStockAdjustment, Order } from '../types/farm';
import { aggregateEggCollections, computeBatchDailyBalances, extractPenFromBatchId, extractPenFromProductName } from './farmCalculations';

export interface FeedReportRow {
  date: string;
  feedId: string;
  feedName: string;
  pen: string;
  openingBags: number;
  receivedBags: number;
  issuedBags: number;
  consumedBags: number;
  consumedKg: number;
  closingBags: number;
  birdDays: number;
  intakeGramsPerBirdDay: number;
}

export interface FeedReportSummary {
  receivedBags: number;
  issuedBags: number;
  consumedBags: number;
  consumedKg: number;
  closingBags: number;
  birdDays: number;
  intakeGramsPerBirdDay: number;
  traceabilityNote: string;
}

export interface EggReportRow {
  date: string;
  pen: string;
  openingPieces: number;
  receivedPieces: number;
  dispatchedPieces: number;
  damagedPieces: number;
  closingPieces: number;
}

export interface EggReportSummary {
  openingPieces: number;
  receivedPieces: number;
  dispatchedPieces: number;
  damagedPieces: number;
  closingPieces: number;
}

const activeOrder = (order: Order) => !['Cancelled', 'Draft'].includes(order.status ?? 'Posted');
const inRange = (date: string, from: string, to: string) => date >= from && date <= to;
const round = (value: number, places = 6) => Number(value.toFixed(places));
/** Removes the numeric lot suffix used by feed item names, e.g. _2534. */
export function normalizeFeedType(value: string) {
  return value.trim().replace(/_\d+$/, '').replace(/\s+/g, ' ').trim();
}

const feedKey = (name: string, id: string) => normalizeFeedType(name || id).toLocaleLowerCase();

function dateList(from: string, to: string): string[] {
  const result: string[] = [];
  const cursor = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (cursor <= end) {
    result.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return result;
}

function batchPen(batch: Batch | undefined, batchId: string): string {
  return batch ? extractPenFromBatchId(batch.batchId) : extractPenFromBatchId(batchId);
}

function dailyBatchBalances(batches: Batch[], records: DailyRecord[]) {
  const result = new Map<string, Map<string, { opening: number; closing: number }>>();
  for (const batch of batches) {
    const balances = computeBatchDailyBalances(batch, records);
    const map = new Map<string, { opening: number; closing: number }>();
    balances.forEach((row) => map.set(row.recordDate, { opening: Math.max(0, row.openingBalance), closing: Math.max(0, row.closingBalance) }));
    result.set(batch.batchId, map);
  }
  return result;
}

export function buildFeedUtilisationReport(
  orders: Order[],
  records: DailyRecord[],
  batches: Batch[],
  adjustments: FeedStockAdjustment[],
  from: string,
  to: string,
): { rows: FeedReportRow[]; summary: FeedReportSummary } {
  const feedNames = new Map<string, string>();
  const receivedByDate = new Map<string, Map<string, number>>();
  const adjustmentByDate = new Map<string, Map<string, number>>();
  const consumedByDate = new Map<string, Map<string, { bags: number; kg: number; pen: string; birdDays: number }>>();

  for (const order of orders.filter((item) => activeOrder(item) && orderIsPurchase(item))) {
    for (const item of order.items ?? []) {
      if (item.category.trim().toLowerCase() !== 'feed') continue;
      const id = feedKey(item.productName, item.productUniqueId);
      feedNames.set(id, normalizeFeedType(item.productName));
      const day = receivedByDate.get(order.recordDate) ?? new Map<string, number>();
      day.set(id, (day.get(id) ?? 0) + Math.max(0, Number(item.quantity) || 0));
      receivedByDate.set(order.recordDate, day);
    }
  }
  for (const adjustment of adjustments) {
    if (!adjustment.productUniqueId || !adjustment.adjustmentDate) continue;
    const id = feedKey(adjustment.productName, adjustment.productUniqueId);
    feedNames.set(id, normalizeFeedType(adjustment.productName || adjustment.productUniqueId));
    const day = adjustmentByDate.get(adjustment.adjustmentDate) ?? new Map<string, number>();
    const signed = (adjustment.direction === 'in' ? 1 : -1) * Math.max(0, Number(adjustment.quantity) || 0);
    day.set(id, (day.get(id) ?? 0) + signed);
    adjustmentByDate.set(adjustment.adjustmentDate, day);
  }

  const balances = dailyBatchBalances(batches, records);
  for (const record of records) {
    if (record.recordDate > to) continue;
    const batch = batches.find((item) => item.batchId === record.batchId);
    const pen = batchPen(batch, record.batchId);
    const population = Math.max(0, balances.get(record.batchId)?.get(record.recordDate)?.opening ?? batch?.quantityReceived ?? 0);
    for (const usage of record.feedUsage ?? []) {
      const id = feedKey(usage.productUniqueId, usage.productUniqueId);
      feedNames.set(id, feedNames.get(id) ?? normalizeFeedType(usage.productUniqueId));
      const day = consumedByDate.get(record.recordDate) ?? new Map<string, { bags: number; kg: number; pen: string; birdDays: number }>();
      const key = `${id}|${pen}`;
      const current = day.get(key) ?? { bags: 0, kg: 0, pen, birdDays: 0 };
      const bags = Math.max(0, Number(usage.bagUsed) || 0);
      const kg = Math.max(0, Number(usage.kilogramsUsed) || bags * 25);
      current.bags += bags;
      current.kg += kg;
      current.birdDays += population;
      day.set(key, current);
      consumedByDate.set(record.recordDate, day);
    }
  }

  const ids = new Set<string>(feedNames.keys());
  receivedByDate.forEach((day) => day.forEach((_, id) => ids.add(id)));
  adjustmentByDate.forEach((day) => { for (const id of day.keys()) ids.add(id); });
  consumedByDate.forEach((day) => { for (const key of day.keys()) ids.add(key.split('|')[0]); });

  const rows: FeedReportRow[] = [];
  const running = new Map<string, number>();
  for (const id of ids) {
    let opening = 0;
    receivedByDate.forEach((day, date) => { if (date < from) opening += day.get(id) ?? 0; });
    adjustmentByDate.forEach((day, date) => { if (date < from) opening += day.get(id) ?? 0; });
    consumedByDate.forEach((day, date) => {
      if (date < from) {
        for (const [key, value] of day.entries()) if (key.startsWith(`${id}|`)) opening -= value.bags;
      }
    });
    running.set(id, round(opening));
  }
  const allDates = dateList(from, to);
  for (const date of allDates) {
    const dayConsumption = consumedByDate.get(date) ?? new Map();
    for (const id of ids) {
      const received = receivedByDate.get(date)?.get(id) ?? 0;
      const adjustment = adjustmentByDate.get(date)?.get(id) ?? 0;
      const consumptionEntries = [...dayConsumption.entries()].filter(([key]) => key.startsWith(`${id}|`));
      const consumption = consumptionEntries.reduce((sum, [, value]) => sum + value.bags, 0);
      const kg = consumptionEntries.reduce((sum, [, value]) => sum + value.kg, 0);
      const birdDays = consumptionEntries.reduce((sum, [, value]) => sum + value.birdDays, 0);
      const opening = running.get(id) ?? 0;
      const closing = opening + received + adjustment - consumption;
      running.set(id, closing);
      if (received || adjustment || consumption || opening || closing) {
        rows.push({ date, feedId: id, feedName: feedNames.get(id) ?? id, pen: 'Farm total', openingBags: round(opening), receivedBags: round(received + adjustment), issuedBags: round(consumption), consumedBags: round(consumption), consumedKg: round(kg), closingBags: round(closing), birdDays: round(birdDays), intakeGramsPerBirdDay: birdDays ? round((kg * 1000) / birdDays, 3) : 0 });
      }
      for (const [key, value] of consumptionEntries) {
        const pen = key.slice(id.length + 1);
        rows.push({ date, feedId: id, feedName: feedNames.get(id) ?? id, pen, openingBags: 0, receivedBags: 0, issuedBags: round(value.bags), consumedBags: round(value.bags), consumedKg: round(value.kg), closingBags: 0, birdDays: round(value.birdDays), intakeGramsPerBirdDay: value.birdDays ? round((value.kg * 1000) / value.birdDays, 3) : 0 });
      }
    }
  }

  const farmRows = rows.filter((row) => row.pen === 'Farm total');
  const summary = farmRows.reduce<FeedReportSummary>((sum, row) => ({
    receivedBags: sum.receivedBags + row.receivedBags,
    issuedBags: sum.issuedBags + row.issuedBags,
    consumedBags: sum.consumedBags + row.consumedBags,
    consumedKg: sum.consumedKg + row.consumedKg,
    closingBags: row.closingBags,
    birdDays: sum.birdDays + row.birdDays,
    intakeGramsPerBirdDay: 0,
    traceabilityNote: 'Opening stock carries forward all earlier recorded purchases, adjustments, and daily usage for the normalized feed type. Feed usage is recorded by daily production record and pen/batch; the current data model does not store a separate issue-to-pen transaction or purchase-batch allocation. If an older physical balance was never recorded as a purchase or adjustment, it cannot be reconstructed from existing records and should be entered as a stock-in adjustment.',
  }), { receivedBags: 0, issuedBags: 0, consumedBags: 0, consumedKg: 0, closingBags: 0, birdDays: 0, intakeGramsPerBirdDay: 0, traceabilityNote: '' });
  summary.intakeGramsPerBirdDay = summary.birdDays ? round((summary.consumedKg * 1000) / summary.birdDays, 3) : 0;
  return { rows, summary };
}

function orderIsPurchase(order: Order) { return order.orderType === 'Purchase'; }

export function buildEggStockReport(orders: Order[], records: DailyRecord[], batches: Batch[], from: string, to: string): { rows: EggReportRow[]; summary: EggReportSummary } {
  const allRows = new Map<string, EggReportRow>();
  const ensure = (date: string, pen: string) => {
    const key = `${date}|${pen}`;
    const current = allRows.get(key) ?? { date, pen, openingPieces: 0, receivedPieces: 0, dispatchedPieces: 0, damagedPieces: 0, closingPieces: 0 };
    allRows.set(key, current);
    return current;
  };
  for (const record of records) {
    const pen = batchPen(batches.find((batch) => batch.batchId === record.batchId), record.batchId);
    const total = record.eggCollections?.length ? aggregateEggCollections(record.eggCollections) : {
      saleableEggs: (record.eggProduction?.cratesProduced ?? 0) * 30 + (record.eggProduction?.piecesProduced ?? 0),
      rejectedEggs: (record.eggProduction?.crackedProduced ?? 0) + (record.eggProduction?.damagedProduced ?? 0),
    };
    if (!total.saleableEggs && !total.rejectedEggs) continue;
    const row = ensure(record.recordDate, pen);
    row.receivedPieces += total.saleableEggs;
    row.damagedPieces += total.rejectedEggs;
  }
  for (const order of orders.filter(activeOrder)) {
    for (const item of order.items ?? []) {
      if (!item.productName.trim().toLowerCase().startsWith('pen ')) continue;
      const row = ensure(order.recordDate, extractPenFromProductName(item.productName));
      const direction = order.orderType === 'Return' ? -1 : 1;
      row.dispatchedPieces += direction * (Number(item.quantity) || 0) * 30;
    }
  }
  const byPen = new Map<string, EggReportRow[]>();
  allRows.forEach((row) => { const list = byPen.get(row.pen) ?? []; list.push(row); byPen.set(row.pen, list); });
  const rows: EggReportRow[] = [];
  byPen.forEach((list, pen) => {
    list.sort((a, b) => a.date.localeCompare(b.date));
    let running = 0;
    const before = records.filter((record) => record.recordDate < from && batchPen(batches.find((batch) => batch.batchId === record.batchId), record.batchId) === pen).reduce((sum, record) => sum + ((record.eggProduction?.cratesProduced ?? 0) * 30 + (record.eggProduction?.piecesProduced ?? 0)), 0);
    const beforeOut = orders.filter(activeOrder).flatMap((order) => order.items.map((item) => ({ order, item }))).filter(({ order, item }) => order.recordDate < from && item.productName.trim().toLowerCase().startsWith('pen ') && extractPenFromProductName(item.productName) === pen).reduce((sum, { order, item }) => sum + (order.orderType === 'Return' ? -1 : 1) * (Number(item.quantity) || 0) * 30, 0);
    running = before - beforeOut;
    for (const row of list) {
      if (!inRange(row.date, from, to)) continue;
      row.openingPieces = running;
      // Cracked and damaged eggs are recorded for audit only. They never enter
      // saleable stock and therefore must not reduce the stock ledger balance.
      row.closingPieces = running + row.receivedPieces - row.dispatchedPieces;
      running = row.closingPieces;
      rows.push(row);
    }
  });
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.pen.localeCompare(b.pen));
  const summary = rows.reduce<EggReportSummary>((sum, row) => ({ openingPieces: sum.openingPieces || row.openingPieces, receivedPieces: sum.receivedPieces + row.receivedPieces, dispatchedPieces: sum.dispatchedPieces + row.dispatchedPieces, damagedPieces: sum.damagedPieces + row.damagedPieces, closingPieces: sum.closingPieces + row.closingPieces }), { openingPieces: rows.reduce((sum, row) => sum + row.openingPieces, 0), receivedPieces: 0, dispatchedPieces: 0, damagedPieces: 0, closingPieces: 0 });
  summary.closingPieces = rows.reduce((sum, row) => sum + row.closingPieces, 0);
  return { rows, summary };
}

export function piecesToCrates(pieces: number) {
  const absolute = Math.abs(Math.round(pieces));
  const crates = Math.floor(absolute / 30);
  const loosePieces = absolute % 30;
  return loosePieces === 0 ? `${crates}` : `${crates}c ${loosePieces}p`;
}

export function formatFeedKg(kilograms: number) {
  const sign = kilograms < 0 ? '-' : '';
  const totalKg = Math.abs(Math.round(kilograms * 100) / 100);
  const bags = Math.floor((totalKg + 0.0001) / 25);
  const remainderKg = Math.round((totalKg - bags * 25) * 100) / 100;
  const bagLabel = `${bags} bag${bags === 1 ? '' : 's'}`;
  if (remainderKg <= 0) return `${sign}${bagLabel}`;
  if (bags === 0) return `${sign}${remainderKg} kg`;
  return `${sign}${bagLabel} ${remainderKg} kg`;
}

export function formatFeedBags(bags: number) { return formatFeedKg(bags * 25); }
