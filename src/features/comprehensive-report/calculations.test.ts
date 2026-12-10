import { describe, expect, it } from 'vitest';
import type { Batch, DailyRecord, Order } from '../../types/farm';
import { calculateReport } from './calculations';
import type { ReportData, ReportTemplate } from './types';

const batch = { batchId: 'B1', receivedDate: '2026-01-01', ageAtArrival: 140, quantityReceived: 5000, unitId: 'pen-1', buildingName: 'Pen 1' } as Batch;
const record = (id: string, date: string, approvalStatus: 'approved' | 'pending', overrides: Partial<DailyRecord> = {}) => ({
  id, batchId: 'B1', recordDate: date, approvalStatus, unitId: 'pen-1', unitName: 'Pen 1', reconciliation: 0, actualFlockCount: 0,
  mortality: 0, culled: 0, sold: 0, lab: 0, feedUsage: [], medicationUsage: [], eggProduction: null,
  ...overrides,
} as DailyRecord);
const order = (id: string, date: string, orderType: Order['orderType'], status: NonNullable<Order['status']>, totalAmount: number) => ({
  id, purchaseId: Number(id), recordDate: date, orderType, status, customerId: 1, invoiceId: id, totalAmount,
  items: [{ productName: 'Pen 1 (Big egg)', productUniqueId: id, category: 'Egg', quantity: totalAmount / 100, unitPrice: 100, discount: 0, totalPrice: totalAmount }],
} as Order);
function template(sectionKeys: ReportTemplate['sections'], fromDate = '2026-02-01', toDate = '2026-02-02'): ReportTemplate {
  return { id: 't', name: 'test', title: 'Test', fromDate, toDate, batchIds: [], unitNames: [], sections: sectionKeys, comments: '', comparePrevious: false };
}
const allowed = () => true;
const visibility = { sales: true, finance: true, expenses: true };
function run(data: Partial<ReportData>, config: ReportTemplate) {
  const complete = { batches: [batch], records: [], orders: [], payments: [], products: [], targets: [], expenses: [], feedAdjustments: [], movements: [], ...data } as ReportData;
  return calculateReport(complete, config, allowed, 'Test farm', false, visibility);
}

describe('comprehensive report calculations', () => {
  it('uses inclusive date bounds and excludes pending production records', () => {
    const included = record('in', '2026-02-01', 'approved', { eggProduction: { cratesProduced: 3, piecesProduced: 5, crackedProduced: 2, damagedProduced: 1, eggWeight: null } });
    const pending = record('pending', '2026-02-01', 'pending', { eggProduction: { cratesProduced: 9, piecesProduced: 0, crackedProduced: 0, damagedProduced: 0, eggWeight: null } });
    const future = record('future', '2026-02-03', 'approved', { eggProduction: { cratesProduced: 2, piecesProduced: 0, crackedProduced: 0, damagedProduced: 0, eggWeight: null } });
    const result = run({ records: [included, pending, future] }, template(['production']));
    const rows = result.sections[0].rows;
    expect(rows.find(r => r.label === 'Saleable eggs')?.value).toBe('3 crates 5 pieces');
    expect(rows.find(r => r.label === 'Cracked / damaged')?.value).toBe(3);
    expect(rows.find(r => r.label === 'Daily records included')?.value).toBe(1);
  });

  it('includes posted sales and returns while excluding drafts and cancelled orders', () => {
    const result = run({ orders: [order('1', '2026-02-01', 'Sale', 'Posted', 1000), order('2', '2026-02-02', 'Return', 'Posted', 200), order('3', '2026-02-02', 'Sale', 'Draft', 500), order('4', '2026-02-02', 'Sale', 'Cancelled', 700)] }, template(['sales']));
    expect(result.sections[0].rows.find(r => r.label === 'Posted sales less returns')?.value).toBe(800);
  });

  it('treats a manual headcount as the closing flock checkpoint', () => {
    const counted = record('count', '2026-02-01', 'approved', { mortality: 500, actualFlockCount: 4900 });
    const result = run({ records: [counted] }, template(['flock']));
    expect(result.sections[0].rows.find(r => r.label === 'Live birds at end date')?.value).toBe(4900);
    expect(result.sections[0].rows.find(r => r.label === 'Mortality')?.value).toBe(500);
  });

  it('does not reveal sales in the executive summary without sales permission', () => {
    const noSales = calculateReport({ batches: [batch], records: [], orders: [], payments: [], products: [], targets: [], expenses: [], feedAdjustments: [], movements: [] }, template(['summary']), allowed, 'Test farm', false, { sales: false, finance: false, expenses: false });
    expect(noSales.sections[0].rows.some(r => r.label === 'Sales revenue')).toBe(false);
  });
});
