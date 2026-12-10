import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  aggregateBodyWeightSamples,
  aggregateEggCollections,
  aggregateMortalityLogs,
  bagsToKg,
  buildCustomerStatement,
  calculateAgeWeeks,
  computeBatchMetrics,
  computeCustomerBalance,
  computeEggTargetMetrics,
  formatCrates,
  formatDisplayDate,
  getBatchClosingBalance,
  kgToBags,
  requiredSampleBirds,
} from '../farmCalculations';
import { numberToWordsNaira } from '../numberToWords';
import type {
  Batch,
  BodyWeightSample,
  CustomerVendor,
  DailyRecord,
  EggCollection,
  MortalityLogEntry,
  Order,
  Payment,
  TargetProduction,
} from '../../types/farm';

describe('Core Access Business Logic', () => {
  it('computes 1-indexed bird age in weeks matching Access Int/Mod formula', () => {
    expect(calculateAgeWeeks('2024-06-01', 0, '2024-06-01')).toBe(0);
    expect(calculateAgeWeeks('2024-06-01', 1, '2024-06-01')).toBe(1);
    expect(calculateAgeWeeks('2024-06-01', 0, '2024-06-08')).toBe(1);
    expect(calculateAgeWeeks('2024-06-01', 0, '2024-06-09')).toBe(2);
    expect(calculateAgeWeeks('2025-03-16', 1, '2025-08-31')).toBe(25);
  });

  it('computes live birds and loss percentage from all daily production events', () => {
    const batch: Batch = {
      id: 'batch-1', registrationId: 1, batchId: 'BATCH-1', receivedDate: '2025-03-16', ageAtArrival: 1,
      arrivalWeight: 0, quantityReceived: 1000, breed: 'Test Breed', birdType: 'Layer', active: true,
      farmId: 1, buildingName: 'Pen 1', hatchery: 'Test Hatchery',
    };
    const baseRecord: Omit<DailyRecord, 'id'> = {
      dailyRecordId: 1, batchId: 'BATCH-1', recordDate: '2025-03-16', reconciliation: 0,
      mortality: 0, culled: 0, sold: 0, lab: 0, waterIntakeLiters: 0, temperatureC: 0, humidity: 0,
      bodyWeightG: null, dayLengthMin: 0, notes: '', eggProduction: null, feedUsage: [], medicationUsage: [],
    };
    const records: DailyRecord[] = [
      { id: 'r1', ...baseRecord, mortality: 10, culled: 5, lab: 2, sold: 20, reconciliation: 3 },
      { id: 'r2', ...baseRecord, dailyRecordId: 2, recordDate: '2025-08-31', mortality: 4, culled: 1, sold: 10, reconciliation: -2 },
    ];

    const metrics = computeBatchMetrics(batch, records);

    expect(metrics.referenceDate).toBe('2025-08-31');
    expect(metrics.ageWeeks).toBe(25);
    expect(metrics.balance).toBe(949);
    expect(metrics.losses).toBe(21);
    expect(metrics.sales).toBe(30);
    expect(metrics.reconciliation).toBe(1);
    expect(metrics.lossRate).toBeCloseTo(2.1, 6);
  });

  it('formats egg crates and pieces (30 eggs per crate)', () => {
    expect(formatCrates(300)).toBe('10');
    expect(formatCrates(315)).toBe('10/15p');
    expect(formatCrates(0)).toBe('0');
  });

  it('converts feed bags <-> kg at 25 kg per bag', () => {
    expect(bagsToKg(4)).toBe(100);
    expect(kgToBags(100)).toBe(4);
  });

  it('formats Nigerian Naira amounts in words', () => {
    expect(numberToWordsNaira(1500.5)).toBe('One Thousand, Five Hundred Naira, Fifty Kobo');
    expect(numberToWordsNaira(0)).toBe('Zero Naira');
  });

  it('aggregates multiple egg collections and normalizes loose pieces >= 30', () => {
    const cols: EggCollection[] = [
      { collectionId: '1', label: 'Morning', collectionTime: '10:00', cratesProduced: 85, piecesProduced: 12, crackedProduced: 3, damagedProduced: 2, eggWeight: 60 },
      { collectionId: '2', label: 'Afternoon', collectionTime: '14:00', cratesProduced: 40, piecesProduced: 15, crackedProduced: 2, damagedProduced: 1, eggWeight: 62 },
      { collectionId: '3', label: 'Evening', collectionTime: '17:00', cratesProduced: 15, piecesProduced: 8, crackedProduced: 1, damagedProduced: 0, eggWeight: null },
    ];
    // 12+15+8 = 35 pieces = 1 crate + 5 pieces -> 85+40+15+1 = 141 crates, 5 pieces
    const agg = aggregateEggCollections(cols);
    expect(agg.cratesProduced).toBe(141);
    expect(agg.piecesProduced).toBe(5);
    expect(agg.saleableEggs).toBe(141 * 30 + 5);
    expect(agg.crackedProduced).toBe(6);
    expect(agg.damagedProduced).toBe(3);
    expect(agg.rejectedEggs).toBe(9);
    expect(agg.grossEggs).toBe(141 * 30 + 5 + 9);
    expect(agg.eggWeight).toBe(61);
  });

  it('computes HDP% = (Saleable + Cracked + Damaged) / OpeningBalance and handles historical undefined damagedProduced', () => {
    const targets: TargetProduction[] = [
      { id: '1', week: 25, hdp: 0.9, cdp: 0, feedIntakeMin: 0, feedIntakeMax: 0, bodyWeightMin: 0, bodyWeightMax: 0, eggWeight: 60, fccrEgg: 0, fcrWeight: 0, mortalityTarget: 0 },
    ];
    // Historical record (damagedProduced undefined -> treated as 0)
    const hist = computeEggTargetMetrics(1000, 29, 0, 25, targets, 10, undefined);
    expect(hist.saleableEggs).toBe(870);
    expect(hist.rejectedEggs).toBe(10);
    expect(hist.grossEggs).toBe(880);
    expect(hist.actualHdp).toBeCloseTo(0.88, 4);

    // New record with damaged eggs
    const modern = computeEggTargetMetrics(1000, 29, 0, 25, targets, 10, 20);
    expect(modern.saleableEggs).toBe(870);
    expect(modern.rejectedEggs).toBe(30);
    expect(modern.grossEggs).toBe(900);
    expect(modern.actualHdp).toBeCloseTo(0.9, 4);
  });

  it('aggregates multiple mortality, culled, lab, and sold log entries across periods', () => {
    const logs: MortalityLogEntry[] = [
      { entryId: '1', eventType: 'mortality', count: 3, period: 'Morning', reason: 'Heat Stress', note: '' },
      { entryId: '2', eventType: 'mortality', count: 2, period: 'Night', reason: 'Unknown', note: '' },
      { entryId: '3', eventType: 'culled', count: 4, period: 'Afternoon', reason: 'Weak / Runts', note: '' },
      { entryId: '4', eventType: 'lab', count: 1, period: 'Morning', reason: 'Respiratory / Newcastle', note: '' },
      { entryId: '5', eventType: 'sold', count: 10, period: 'Afternoon', reason: 'Old Age / Spent', note: '' },
    ];
    const agg = aggregateMortalityLogs(logs);
    expect(agg.totalMortality).toBe(5);
    expect(agg.totalCulled).toBe(4);
    expect(agg.totalLab).toBe(1);
    expect(agg.totalSold).toBe(10);
    expect(agg.totalLosses).toBe(20);
  });

  it('formats dates as dd mmm, yyyy and dd mmm, yy', () => {
    expect(formatDisplayDate('2026-12-02', 'dd mmm, yyyy')).toBe('02 Dec, 2026');
    expect(formatDisplayDate('2026-12-02', 'dd mmm, yy')).toBe('02 Dec, 26');
  });

  it('computes body weight averages and 10% / min 100 sample requirement', () => {
    expect(requiredSampleBirds(500)).toBe(50);
    expect(requiredSampleBirds(20000)).toBe(100);
    const samples: BodyWeightSample[] = [
      { sampleId: '1', birdsWeighed: 25, basketWeightG: 1200, totalWeightG: 41200, netWeightG: 40000, avgWeightG: 1600 },
      { sampleId: '2', birdsWeighed: 25, basketWeightG: 1200, totalWeightG: 43700, netWeightG: 42500, avgWeightG: 1700 },
    ];
    const bw = aggregateBodyWeightSamples(samples);
    expect(bw.totalBirdsWeighed).toBe(50);
    expect(bw.totalNetWeightG).toBe(82500);
    expect(bw.avgWeightG).toBe(1650);
  });

  it('retains source order and payment IDs on statement activity rows', () => {
    const customer: CustomerVendor = { id: 'c4', customerId: 4, companyName: 'Click-through account', contactPerson: '', businessPhone: '', homePhone: '', address: '', city: '', notes: '', openingBalance: 0 };
    const orders: Order[] = [{ id: 'order-doc-7', purchaseId: 7, recordDate: '2026-12-02', orderType: 'Sale', customerId: 4, deliveredBy: '', invoiceId: 'INV-7', notes: '', totalAmount: 100, items: [] }];
    const payments: Payment[] = [{ id: 'payment-doc-3', paymentId: 3, customerId: 4, paymentDate: '2026-12-03', amountPaid: 40, paymentChannel: 'Bank', purchaseId: null }];
    const rows = buildCustomerStatement(customer, orders, payments, '2026-12-01', '2026-12-31');

    expect(rows[0]).toMatchObject({ sourceType: 'opening' });
    expect(rows.find((row) => row.description.startsWith('Sale'))).toMatchObject({ sourceType: 'order', sourceId: 'order-doc-7' });
    expect(rows.find((row) => row.description.startsWith('Payment'))).toMatchObject({ sourceType: 'payment', sourceId: 'payment-doc-3' });
  });
});

describe('Historical Data Reconciliation against autoxl_staging.db', () => {
  const dbPath = path.resolve(process.cwd(), 'migration', 'autoxl_staging.db');
  const db = new DatabaseSync(dbPath, { readOnly: true });

  it('matches Access flock closing balances for all 10 batches', () => {
    const batches = db.prepare('SELECT * FROM tblBatchRegistration').all().map((r: Record<string, unknown>): Batch => ({
      id: String(r.batchID),
      registrationId: Number(r.registrationID),
      batchId: String(r.batchID),
      receivedDate: String(r.ReceivedDate).slice(0, 10),
      ageAtArrival: Number(r.ageAtArrival),
      arrivalWeight: Number(r.arrivalWeight),
      quantityReceived: Number(r.QuantityReceived),
      breed: String(r.breed || ''),
      birdType: String(r.BirdType || ''),
      active: Boolean(r.Status),
      farmId: r.farmID ? Number(r.farmID) : null,
      buildingName: String(r.buildingName || ''),
      hatchery: String(r.hatchery || ''),
    }));

    const records = db.prepare('SELECT * FROM tblDailyRecords').all().map((r: Record<string, unknown>): DailyRecord => ({
      id: String(r.DailyRecordID),
      dailyRecordId: Number(r.DailyRecordID),
      batchId: String(r.BatchID),
      recordDate: String(r.RecordDate).slice(0, 10),
      reconciliation: Number(r.Reconciliation || 0),
      mortality: Number(r.Mortality || 0),
      culled: Number(r.Culled || 0),
      sold: Number(r.Sold || 0),
      lab: Number(r.Lab || 0),
      waterIntakeLiters: 0,
      temperatureC: 0,
      humidity: 0,
      bodyWeightG: null,
      dayLengthMin: 0,
      notes: '',
      eggProduction: null,
      feedUsage: [],
      medicationUsage: [],
    }));

    const expected: Record<string, number> = {
      '20210331-002-001-Pen 1': 0,
      '20220102-003-001-Pen 2': 0,
      '20220907-004-001-Pen 1': 0,
      '20230507-005-001-Pen 3': 0,
      '20231015-006-001-Pen 2': 4476,
      '20240601-007-001-Pen 1': 5233,
      '20240915-008-001-Unnamed': 66,
      '20241116-009-001-Pen 4': 7295,
      '20250315-010-001-Pen 3': 6364,
      '20210109-011-001-Generic': 0,
    };

    for (const b of batches) {
      expect(getBatchClosingBalance(b, records)).toBe(expected[b.batchId]);
    }
  });

  it('matches Access customer net balances and statement running balance', () => {
    const custRow = db.prepare('SELECT * FROM tblCustomerVendor WHERE CustomerID = 1').get() as Record<string, unknown>;
    const customer: CustomerVendor = {
      id: '1',
      customerId: 1,
      companyName: String(custRow.CompanyName),
      contactPerson: '',
      businessPhone: '',
      homePhone: '',
      address: '',
      city: '',
      notes: '',
      openingBalance: Number(custRow.OpeningBalance || 0),
    };

    const orderTotals = db
      .prepare('SELECT p.PurchaseID, p.RecordDate, p.OrderType, p.customerID, SUM(d.totalPrice) AS total FROM tblPurchase p JOIN tblPurchaseDetails d ON p.PurchaseID = d.PurchaseID WHERE p.customerID = 1 GROUP BY p.PurchaseID')
      .all() as Array<Record<string, unknown>>;
    const orders: Order[] = orderTotals.map((o) => ({
      id: String(o.PurchaseID),
      purchaseId: Number(o.PurchaseID),
      recordDate: String(o.RecordDate).slice(0, 10),
      orderType: String(o.OrderType) as Order['orderType'],
      customerId: 1,
      deliveredBy: '',
      invoiceId: '',
      notes: '',
      totalAmount: Number(o.total || 0),
      items: [],
    }));

    const pays = db.prepare('SELECT * FROM tblPayments WHERE customerID = 1').all() as Array<Record<string, unknown>>;
    const payments: Payment[] = pays.map((p) => ({
      id: String(p.paymentID),
      paymentId: Number(p.paymentID),
      customerId: 1,
      paymentDate: String(p.paymentDate).slice(0, 10),
      amountPaid: Number(p.amountPaid || 0),
      paymentChannel: String(p.paymentChannel || 'Cash'),
      purchaseId: p.purchaseID ? Number(p.purchaseID) : null,
    }));

    const bal = computeCustomerBalance(customer, orders, payments);
    expect(Math.round(bal.netBalance)).toBe(-144391400);

    const stmt = buildCustomerStatement(customer, orders, payments, '2021-01-01', '2025-12-31');
    expect(Math.round(stmt[stmt.length - 1].balance)).toBe(-144391400);
  });
});
