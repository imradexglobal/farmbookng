import { describe, expect, it } from 'vitest';
import type { Batch, Product } from '../types/farm';
import {
  buildHistoricalInvoiceIds,
  computeHistoricalPenCrates,
  findEggProductForPen,
  groupHistoricalBatchPlans,
  parseHistoricalDate,
  parseHistoricalTsv,
} from './historicalTsvImport';

describe('historicalTsvImport', () => {
  it('parses YYYY-MM-DD and weekday-prefixed dates without timezone day shift', () => {
    expect(parseHistoricalDate('2026-09-27')).toBe('2026-09-27');
    expect(parseHistoricalDate('Sunday, 2026-09-27')).toBe('2026-09-27');
    expect(parseHistoricalDate('27/09/2026')).toBe('2026-09-27');
  });

  it('computes whole crates accurately without floating-point drift', () => {
    const summary = computeHistoricalPenCrates(
      [
        { crates: 10, pieces: 10 },
        { crates: 10, pieces: 10 },
        { crates: 10, pieces: 10 },
      ],
      30
    );
    expect(summary).toEqual({
      totalEggs: 930,
      wholeCrates: 31,
      remainderPieces: 0,
      isWholeCrates: true,
    });
  });

  it('parses TSV, normalizes Pen names, matches registered batches, and builds dynamic invoice bounds', () => {
    const tsv = [
      'date\tAge on arrival\treceived date\tBatch id (Autogenerate)\tFeed(kg)\tEgg(crate)\tEgg(Pieces)\tMortality\tEgg weight\tbody weight\tbreed\tBird type\tHatchery',
      '2027-01-01\t126\t2026-12-20\tTMP-Pen1\t500\t12\t15\t1\t60.5\t1500\tISA Brown\tLayer\tCHI',
      '2027-01-02\t126\t2026-12-20\tTMP-Pen 1\t500\t13\t15\t0\t61.0\t1505\tISA Brown\tLayer\tCHI',
    ].join('\n');

    const rows = parseHistoricalTsv(tsv);
    expect(rows).toHaveLength(2);
    expect(rows[0].pen).toBe('Pen 1');

    const batches: Batch[] = [
      {
        id: '20261220-001-Pen 1',
        registrationId: 1,
        batchId: '20261220-001-Pen 1',
        receivedDate: '2026-12-20',
        ageAtArrival: 126,
        arrivalWeight: 1350,
        quantityReceived: 3200,
        breed: 'ISA Brown',
        birdType: 'Layer',
        active: true,
        farmId: null,
        unitId: 'unit_pen_1',
        buildingName: 'Pen 1',
        hatchery: 'CHI',
      },
    ];
    const plans = groupHistoricalBatchPlans(rows, batches);
    expect(plans).toHaveLength(1);
    expect(plans[0].batch?.quantityReceived).toBe(3200);
    expect(buildHistoricalInvoiceIds(rows)).toEqual({
      firstDate: '2027-01-01',
      lastDate: '2027-01-02',
      purchaseInvoiceId: 'IMPORT-HIST-2027-01-01-LAYER-MASH',
      saleInvoiceId: 'IMPORT-HIST-2027-01-02-WALKIN-EGGS',
    });
  });

  it('finds preferred Big egg product and falls back to single egg product for the pen', () => {
    const products: Product[] = [
      {
        id: '1',
        productId: 1,
        productName: 'Pen 2 (Large)',
        category: 'Egg',
        standardCost: 0,
        listPrice: 5200,
        reorderLevel: 0,
        targetLevel: 0,
        description: '',
      },
    ];
    expect(findEggProductForPen('Pen 2', products)?.productName).toBe('Pen 2 (Large)');
  });
});
