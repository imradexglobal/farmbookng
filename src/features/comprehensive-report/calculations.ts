import type { DailyRecord, Order } from '../../types/farm';
import { calculateAgeWeeks, computeBatchDailyBalances, computeEggTargetMetrics, extractPenFromBatchId, extractPenFromProductName } from '../../utils/farmCalculations';
import { getInvoicePaymentStatus } from '../../utils/invoiceStatus';
import type { ReportData, ReportSectionKey, ReportTemplate } from './types';

export const SECTION_OPTIONS: Array<{ key: ReportSectionKey; title: string; permission?: string[] }> = [
  { key: 'summary', title: 'Executive summary' }, { key: 'production', title: 'Egg production & targets' },
  { key: 'flock', title: 'Flock population & losses' }, { key: 'feed', title: 'Feed usage & balance', permission: ['can_read_inventory', 'can_read_purchases'] },
  { key: 'health', title: 'Medication, vaccines & lab events' }, { key: 'sales', title: 'Sales & revenue', permission: ['can_read_sales'] },
  { key: 'finance', title: 'Payments & receivables / payables', permission: ['can_read_payments', 'can_read_sales', 'can_read_purchases'] },
  { key: 'expenses', title: 'Expenses', permission: ['can_read_finance'] }, { key: 'inventory', title: 'Other stock ledger', permission: ['can_read_inventory'] },
  { key: 'balances', title: 'Customer / supplier balances', permission: ['can_read_customers', 'can_read_payments', 'can_read_sales', 'can_read_purchases'] },
];
const posted = (o: Order) => !['Draft', 'Cancelled'].includes(o.status ?? 'Posted');
const within = (date: string, from: string, to: string) => date >= from && date <= to;
const round = (n: number, places = 2) => Number.isFinite(n) ? Number(n.toFixed(places)) : 0;
const shiftDate = (iso: string, days: number) => { const date = new Date(`${iso}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + days); return date.toISOString().slice(0, 10); };
const percentChange = (current: number, previous: number) => previous === 0 ? (current === 0 ? '0%' : 'N/A (previous period was 0)') : `${round((current - previous) / Math.abs(previous) * 100)}%`;

export function calculateReport(data: ReportData, template: ReportTemplate, accessibleUnit: (unit: string) => boolean, farmName: string, targetsEnabled: boolean, visibility: { sales: boolean; finance: boolean; expenses: boolean }) {
  const selectedBatches = data.batches.filter(b => (!template.batchIds.length || template.batchIds.includes(b.batchId)) && accessibleUnit(b.unitId || b.buildingName));
  const batchIds = new Set(selectedBatches.map(b => b.batchId));
  const selectedUnits = template.unitNames.length ? new Set(template.unitNames) : null;
  const scopeRecord = (r: DailyRecord) => batchIds.has(r.batchId) && (!selectedUnits || selectedUnits.has(r.unitName || extractPenFromBatchId(r.batchId))) && accessibleUnit(r.unitId || r.unitName || extractPenFromBatchId(r.batchId));
  const approvedRecords = data.records.filter(r => (r.approvalStatus ?? 'approved') === 'approved' && scopeRecord(r));
  const periodRecords = approvedRecords.filter(r => within(r.recordDate, template.fromDate, template.toDate));
  const rangeDays = Math.max(1, Math.round((new Date(`${template.toDate}T00:00:00Z`).getTime() - new Date(`${template.fromDate}T00:00:00Z`).getTime()) / 86400000) + 1);
  const previousTo = shiftDate(template.fromDate, -1);
  const previousFrom = shiftDate(previousTo, -(rangeDays - 1));
  const previousRecords = template.comparePrevious ? approvedRecords.filter(r => within(r.recordDate, previousFrom, previousTo)) : [];
  const cumulative = approvedRecords.filter(r => r.recordDate <= template.toDate);
  const filterOrderScope = (order: Order) => selectedUnits ? ({ ...order, items: order.items.filter(item => { const pen = extractPenFromProductName(item.productName); return Boolean(pen && selectedUnits.has(pen)); }) }) : order;
  const scopedOrders = data.orders.filter(posted).filter(o => within(o.recordDate, template.fromDate, template.toDate)).map(filterOrderScope);
  const periodSales = scopedOrders.filter(o => o.orderType === 'Sale' || o.orderType === 'Return');
  const orderRevenue = (o: Order) => selectedUnits ? o.items.reduce((sum, item) => sum + item.totalPrice, 0) : o.totalAmount;
  const revenue = visibility.sales ? periodSales.reduce((sum, o) => sum + (o.orderType === 'Return' ? -1 : 1) * orderRevenue(o), 0) : 0;
  const previousRevenue = visibility.sales && template.comparePrevious ? data.orders.filter(posted).filter(o => within(o.recordDate, previousFrom, previousTo) && (o.orderType === 'Sale' || o.orderType === 'Return')).map(filterOrderScope).reduce((sum, o) => sum + (o.orderType === 'Return' ? -1 : 1) * orderRevenue(o), 0) : 0;
  const revenueByPen: Record<string, number> = {};
  periodSales.forEach(order => order.items.forEach(item => {
    const pen = extractPenFromProductName(item.productName);
    if (pen) revenueByPen[pen] = (revenueByPen[pen] ?? 0) + (order.orderType === 'Return' ? -1 : 1) * item.totalPrice;
  }));
  const eggs = periodRecords.reduce((sum, r) => sum + (r.eggProduction?.cratesProduced ?? 0) * 30 + (r.eggProduction?.piecesProduced ?? 0), 0);
  const rejected = periodRecords.reduce((sum, r) => sum + (r.eggProduction?.crackedProduced ?? 0) + (r.eggProduction?.damagedProduced ?? 0), 0);
  const grossEggs = eggs + rejected;
  const previousGrossEggs = previousRecords.reduce((sum, r) => sum + (r.eggProduction?.cratesProduced ?? 0) * 30 + (r.eggProduction?.piecesProduced ?? 0) + (r.eggProduction?.crackedProduced ?? 0) + (r.eggProduction?.damagedProduced ?? 0), 0);
  const mortality = periodRecords.reduce((sum, r) => sum + r.mortality, 0);
  const culls = periodRecords.reduce((sum, r) => sum + r.culled, 0);
  const lab = periodRecords.reduce((sum, r) => sum + r.lab, 0);
  const reconciliations = periodRecords.reduce((sum, r) => sum + r.reconciliation, 0);
  const feedBags = periodRecords.reduce((sum, r) => sum + r.feedUsage.reduce((sub, f) => sub + f.bagUsed, 0), 0);
  const feedKg = feedBags * 25;
  const eggTargets = periodRecords.reduce((sum, r) => {
    const batch = selectedBatches.find(b => b.batchId === r.batchId);
    if (!batch || !targetsEnabled || !r.eggProduction) return sum;
    const opening = computeBatchDailyBalances(batch, cumulative.filter(x => x.batchId === batch.batchId)).find(x => x.id === r.id)?.openingBalance ?? batch.quantityReceived;
    const age = calculateAgeWeeks(batch.receivedDate, batch.ageAtArrival, r.recordDate);
    const target = computeEggTargetMetrics(opening, r.eggProduction.cratesProduced, r.eggProduction.piecesProduced, age, data.targets, r.eggProduction.crackedProduced, r.eggProduction.damagedProduced ?? 0);
    return sum + target.targetCrates * 30;
  }, 0);
  const endFlock = selectedBatches.reduce((sum, b) => sum + (computeBatchDailyBalances(b, cumulative).at(-1)?.closingBalance ?? b.quantityReceived), 0);
  const medication: Record<string, number> = {};
  periodRecords.forEach(r => r.medicationUsage.forEach(m => medication[m.category] = (medication[m.category] ?? 0) + m.qtyUsed));
  const expenses = visibility.expenses ? data.expenses.filter(e => within(e.expenseDate, template.fromDate, template.toDate) && (!e.batchId || batchIds.has(e.batchId))).reduce((sum, e) => sum + e.amount, 0) : 0;
  const filteredExpenses = visibility.expenses ? data.expenses.filter(e => within(e.expenseDate, template.fromDate, template.toDate) && (!e.batchId || batchIds.has(e.batchId))) : [];
  const customerOrders = scopedOrders.filter(o => o.orderType === 'Sale' || o.orderType === 'Return');
  const purchaseOrders = scopedOrders.filter(o => o.orderType === 'Purchase');
  const periodPayments = data.payments.filter(p => within(p.paymentDate, template.fromDate, template.toDate));
  const received = visibility.finance ? periodPayments.filter(p => p.partyType !== 'supplier').reduce((s,p) => s + p.amountPaid, 0) : 0;
  const paid = visibility.finance ? periodPayments.filter(p => p.partyType === 'supplier').reduce((s,p) => s + p.amountPaid, 0) : 0;
  const ordersToDate = data.orders.filter(o => o.recordDate <= template.toDate && posted(o));
  const paymentsToDate = data.payments.filter(p => p.paymentDate <= template.toDate);
  const receivables = visibility.finance ? ordersToDate.filter(o => o.orderType === 'Sale' && o.customerId != null).reduce((s,o) => s + getInvoicePaymentStatus(o, paymentsToDate, ordersToDate).outstanding, 0) : 0;
  const payables = visibility.finance ? ordersToDate.filter(o => o.orderType === 'Purchase' && o.customerId != null).reduce((s,o) => s + getInvoicePaymentStatus(o, paymentsToDate, ordersToDate).outstanding, 0) : 0;
  const feedPurchases: Record<string, number> = {};
  const feedNames: Record<string, string> = {};
  ordersToDate.filter(o => o.orderType === 'Purchase').forEach(o => o.items.filter(i => i.category.toLowerCase().includes('feed')).forEach(i => { feedPurchases[i.productUniqueId] = (feedPurchases[i.productUniqueId] ?? 0) + i.quantity; feedNames[i.productUniqueId] = i.productName; }));
  const feedUsed: Record<string, number> = {};
  cumulative.forEach(r => r.feedUsage.forEach(f => feedUsed[f.productUniqueId] = (feedUsed[f.productUniqueId] ?? 0) + f.bagUsed));
  data.feedAdjustments.filter(a => a.adjustmentDate <= template.toDate).forEach(a => feedPurchases[a.productUniqueId] = (feedPurchases[a.productUniqueId] ?? 0) + (a.direction === 'in' ? a.quantity : -a.quantity));
  const feedBalances = Object.entries(feedPurchases).map(([id, bought]) => ({ id, name: feedNames[id] ?? data.products.find(p => String(p.id) === id || String(p.productId) === id)?.productName ?? id, balance: round(bought - (feedUsed[id] ?? 0)) })).filter(x => x.balance !== 0);
  const inventoryByProduct: Record<string, number> = {};
  data.movements.filter(m => m.movementDate <= template.toDate).forEach(m => {
    const sign = ['purchase', 'return'].includes(m.movementType) ? 1 : ['reversal'].includes(m.movementType) ? 0 : -1;
    const key = m.productName || String(m.productId ?? 'Unknown');
    inventoryByProduct[key] = (inventoryByProduct[key] ?? 0) + sign * m.quantity;
  });

  const sections = template.sections.map(key => {
    const rows: Array<{ label: string; value: string | number; detail?: string }> = [];
    if (key === 'summary') rows.push({ label: 'Eggs collected', value: `${Math.floor(eggs/30)} crates ${eggs%30} pieces` }, { label: 'Live flock at end date', value: endFlock }, { label: 'Feed used', value: `${round(feedBags)} bags (${round(feedKg)} kg)` }, ...(template.comparePrevious ? [{ label: 'Gross eggs vs previous period', value: percentChange(grossEggs, previousGrossEggs) }] : []), ...(visibility.sales ? [{ label: 'Sales revenue', value: revenue, detail: 'Posted sales less posted returns' }, ...(template.comparePrevious ? [{ label: 'Revenue vs previous period', value: percentChange(revenue, previousRevenue) }] : [])] : []));
    if (key === 'production') rows.push({ label: 'Saleable eggs', value: `${Math.floor(eggs/30)} crates ${eggs%30} pieces` }, { label: 'Cracked / damaged', value: rejected }, { label: 'Gross collected', value: `${Math.floor(grossEggs/30)} crates ${grossEggs%30} pieces` }, { label: 'Configured target', value: eggTargets ? `${Math.floor(eggTargets/30)} crates ${eggTargets%30} pieces` : 'No target configured for selected records' }, { label: 'Achievement', value: eggTargets ? `${round(grossEggs / eggTargets * 100)}%` : '—', detail: 'Gross collected compared with configured target.' }, ...(template.comparePrevious ? [{ label: 'Gross collected vs previous period', value: percentChange(grossEggs, previousGrossEggs), detail: `${Math.floor(previousGrossEggs/30)} crates ${previousGrossEggs%30} pieces in ${previousFrom} to ${previousTo}` }] : []), { label: 'Daily records included', value: periodRecords.filter(r => r.eggProduction).length });
    if (key === 'flock') rows.push({ label: 'Batches in scope', value: selectedBatches.length }, { label: 'Initial birds', value: selectedBatches.reduce((s,b) => s + b.quantityReceived, 0) }, { label: 'Live birds at end date', value: endFlock }, { label: 'Mortality', value: mortality }, { label: 'Culls', value: culls }, { label: 'Lab removals', value: lab }, { label: 'Reconciliation', value: reconciliations, detail: 'Headcount adjustment; sales excluded from biological losses' });
    if (key === 'feed') rows.push({ label: 'Feed used', value: `${round(feedBags)} bags / ${round(feedKg)} kg` }, ...feedBalances.map(f => ({ label: `${f.name} · end-of-day stock`, value: `${f.balance} bags` })), { label: 'Stock basis', value: 'Dated posted feed purchases + adjustments − recorded usage' });
    if (key === 'health') rows.push(...Object.entries(medication).map(([category, qty]) => ({ label: `${category} used`, value: round(qty) })), { label: 'Lab bird removals', value: lab }, { label: 'Scope note', value: 'Test results and vaccination schedules are not stored in the current data model.' });
    if (key === 'sales') rows.push({ label: 'Posted sales less returns', value: revenue }, ...(template.comparePrevious ? [{ label: 'Revenue vs previous period', value: percentChange(revenue, previousRevenue), detail: `${previousFrom} to ${previousTo}` }] : []), ...Object.entries(revenueByPen).map(([pen, amount]) => ({ label: `${pen} sales`, value: round(amount), detail: 'Inferred from product name; not linked to a specific batch.' })), { label: 'Sales invoices', value: customerOrders.filter(o => o.orderType === 'Sale').length }, { label: 'Sales attribution', value: template.batchIds.length ? 'Sales are not linked to batches; totals may include other batches.' : 'Pen may be inferred from egg product names; batch attribution is unavailable.' });
    if (key === 'finance') rows.push({ label: 'Payments received', value: received }, { label: 'Payments made to suppliers', value: paid }, { label: 'Purchase orders', value: purchaseOrders.length }, { label: 'Receivables as of end date', value: receivables }, { label: 'Payables as of end date', value: payables }, { label: 'Settlement note', value: 'Outstanding uses posted invoices and recorded payment allocations as of the selected end date.' });
    if (key === 'expenses') rows.push({ label: 'Recorded expenses', value: expenses }, ...Object.entries(filteredExpenses.reduce<Record<string,number>>((a,e) => (a[e.category] = (a[e.category] ?? 0) + e.amount, a), {})).map(([name, amount]) => ({ label: name, value: amount })));
    if (key === 'inventory') rows.push(...Object.entries(inventoryByProduct).map(([name, quantity]) => ({ label: `${name} · ledger quantity`, value: round(quantity) })), { label: 'Valuation note', value: 'Ledger quantity shown; historical value is omitted where movement history is incomplete.' });
    if (key === 'balances') rows.push({ label: 'Customer receivables', value: receivables }, { label: 'Supplier payables', value: payables });
    return { key, title: ({summary:'Executive summary',production:'Egg production & targets',flock:'Flock population & losses',feed:'Feed usage & end-of-day balance',health:'Medication, vaccines & lab events',sales:'Sales & revenue',finance:'Payments & receivables / payables',expenses:'Expenses',inventory:'Inventory stock ledger',balances:'Customer / supplier balances'} as Record<ReportSectionKey,string>)[key], rows };
  });
  return { farmName, title: template.title, fromDate: template.fromDate, toDate: template.toDate, comments: template.comments, sections, generatedAt: new Date(), recordCount: periodRecords.length, batchNames: selectedBatches.map(b => b.batchId), eggVsTarget: { actual: grossEggs, target: eggTargets }, sourceNote: `Approved daily records and posted dated transactions only. Draft and cancelled orders are excluded.${template.comparePrevious ? ` Comparison period: ${previousFrom} to ${previousTo}.` : ''}` };
}

export function defaultTemplate(today: string, sections: ReportSectionKey[]): ReportTemplate {
  return { id: crypto.randomUUID(), name: 'Comprehensive farm report', title: 'Comprehensive Farm Performance Report', fromDate: today, toDate: today, batchIds: [], unitNames: [], sections, comments: '', comparePrevious: false };
}
