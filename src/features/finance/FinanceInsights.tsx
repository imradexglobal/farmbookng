import { useMemo, useState } from 'react';
import { AlertTriangle, FileSpreadsheet, RefreshCw } from 'lucide-react';
import * as XLSX from 'xlsx';
import type { CustomerVendor, FarmExpense, Order, Payment } from '../../types/farm';
import type { GeneralSettings } from '../../types/farmConfig';
import { buildFinancePeriodReport, type AgingBuckets } from '../../utils/financeReporting';
import { formatDisplayDate, formatNaira } from '../../utils/farmCalculations';
import { FormattedDateInput } from '../../components/FormattedDateInput';

function localIsoDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function currentMonthStart(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`;
}

function bucketTotal(buckets: AgingBuckets) {
  return buckets.current + buckets.days1to30 + buckets.days31to60 + buckets.over60;
}

const bucketDefinitions: Array<{ key: keyof AgingBuckets; label: string; tone: string }> = [
  { key: 'current', label: 'Current / not due', tone: 'text-emerald-800' },
  { key: 'days1to30', label: '1–30 days overdue', tone: 'text-amber-800' },
  { key: 'days31to60', label: '31–60 days overdue', tone: 'text-orange-800' },
  { key: 'over60', label: 'Over 60 days overdue', tone: 'text-red-700' },
];

export function FinanceInsights({
  orders,
  payments,
  expenses,
  customers,
  dateFormat,
  historyReady,
  historyLoading,
  onLoadFullHistory,
  canExport,
}: {
  orders: Order[];
  payments: Payment[];
  expenses: FarmExpense[];
  customers: CustomerVendor[];
  dateFormat: GeneralSettings['dateFormat'];
  historyReady: boolean;
  historyLoading: boolean;
  onLoadFullHistory: () => Promise<void>;
  canExport: boolean;
}) {
  const today = new Date();
  const [fromDate, setFromDate] = useState(() => currentMonthStart(today));
  const [toDate, setToDate] = useState(() => localIsoDate(today));
  const dates = useMemo(() => [
    ...orders.map((item) => item.recordDate),
    ...payments.map((item) => item.paymentDate),
    ...expenses.map((item) => item.expenseDate),
  ].filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)).sort(), [orders, payments, expenses]);
  const rangeValid = /^\d{4}-\d{2}-\d{2}$/.test(fromDate) && /^\d{4}-\d{2}-\d{2}$/.test(toDate) && fromDate <= toDate;
  const report = useMemo(() => rangeValid
    ? buildFinancePeriodReport({ fromDate, toDate, orders, payments, expenses, customers })
    : null, [rangeValid, fromDate, toDate, orders, payments, expenses, customers]);

  function applyPreset(preset: 'month' | 'lastMonth' | 'quarter' | 'year' | 'all') {
    const now = new Date();
    const todayIso = localIsoDate(now);
    if (preset === 'month') {
      setFromDate(currentMonthStart(now));
      setToDate(todayIso);
    } else if (preset === 'lastMonth') {
      const lastOfPreviousMonth = new Date(now.getFullYear(), now.getMonth(), 0);
      setFromDate(localIsoDate(new Date(lastOfPreviousMonth.getFullYear(), lastOfPreviousMonth.getMonth(), 1)));
      setToDate(localIsoDate(lastOfPreviousMonth));
    } else if (preset === 'quarter') {
      const quarterStartMonth = Math.floor(now.getMonth() / 3) * 3;
      setFromDate(localIsoDate(new Date(now.getFullYear(), quarterStartMonth, 1)));
      setToDate(todayIso);
    } else if (preset === 'year') {
      setFromDate(`${now.getFullYear()}-01-01`);
      setToDate(todayIso);
    } else {
      setFromDate(dates[0] || currentMonthStart(now));
      setToDate(dates.at(-1) || todayIso);
    }
  }

  function exportPeriod() {
    if (!report || !canExport) return;
    const workbook = XLSX.utils.book_new();
    const summary = [
      { Measure: 'Sales billed', Amount_NGN: report.salesBilled, Treatment: 'Accrual activity; excludes returns' },
      { Measure: 'Sales returns / credits', Amount_NGN: report.salesReturns, Treatment: 'Deducted to calculate net sales' },
      { Measure: 'Net billed sales', Amount_NGN: report.netSales, Treatment: 'Not the same as cash collected or profit' },
      { Measure: 'Other customer charges', Amount_NGN: report.otherCustomerCharges, Treatment: 'Shown separately from sales' },
      { Measure: 'Supplier purchases billed', Amount_NGN: report.purchasesBilled, Treatment: 'Stock/input purchases; not automatically an expense' },
      { Measure: 'Other supplier charges', Amount_NGN: report.otherSupplierCharges, Treatment: 'Shown separately from purchases' },
      { Measure: 'Customer receipts', Amount_NGN: report.customerReceipts, Treatment: 'Cash received during the period' },
      { Measure: 'Supplier payments', Amount_NGN: report.supplierPayments, Treatment: 'Cash paid to suppliers during the period' },
      { Measure: 'Unclassified payments', Amount_NGN: report.unclassifiedPayments, Treatment: 'Requires review before assigning customer/vendor side' },
      { Measure: 'Operating expenses recorded', Amount_NGN: report.operatingExpenses, Treatment: 'Expense records with a payment channel' },
      { Measure: 'Net categorized cash movement proxy', Amount_NGN: report.netCategorizedCashMovement, Treatment: 'Excludes unclassified payments; not a cash balance or profit' },
      { Measure: 'Receivables as of period end', Amount_NGN: report.receivablesAsOf, Treatment: 'Account balance using existing opening-balance conventions' },
      { Measure: 'Payables as of period end', Amount_NGN: report.payablesAsOf, Treatment: 'Account balance using existing opening-balance conventions' },
    ];
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(summary), 'Period Summary');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([
      { Side: 'Receivable', ...report.receivableAging, Total: bucketTotal(report.receivableAging) },
      { Side: 'Payable', ...report.payableAging, Total: bucketTotal(report.payableAging) },
    ]), 'Aging Summary');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(report.agedInvoices.map((row) => ({
      Side: row.partySide === 'customer' ? 'Receivable' : 'Payable',
      Account: row.partyName,
      Invoice: row.invoiceId,
      Invoice_Date: row.invoiceDate,
      Due_Date: row.dueDate,
      Days_Overdue: row.daysOverdue,
      Outstanding_NGN: row.outstanding,
    }))), 'Open Invoices');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(report.expensesByCategory), 'Expenses by Category');
    XLSX.writeFile(workbook, `FarmBook_Finance_${fromDate}_to_${toDate}.xlsx`);
  }

  const card = (label: string, value: number, note: string, tone = 'text-slate-900') => (
    <div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-1 text-xl font-bold ${tone}`}>{formatNaira(value)}</p>
      <p className="mt-1 text-xs leading-relaxed text-slate-500">{note}</p>
    </div>
  );

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-slate-100/70 p-3 sm:p-5" aria-labelledby="finance-period-title">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-emerald-800">Accountant’s view</p>
          <h2 id="finance-period-title" className="mt-1 text-xl font-bold text-slate-900">Period finance &amp; working capital</h2>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">Compare invoices raised with actual receipts, supplier bills with supplier payments, and review balances due at period end.</p>
        </div>
        <div className="flex flex-wrap gap-2" aria-label="Select reporting period">
          {([
            ['month', 'This month'], ['lastMonth', 'Last month'], ['quarter', 'This quarter'], ['year', 'This year'], ['all', 'All time'],
          ] as const).map(([preset, label]) => <button key={preset} type="button" onClick={() => applyPreset(preset)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:border-emerald-500 hover:text-emerald-800">{label}</button>)}
          {canExport && <button type="button" onClick={exportPeriod} disabled={!report} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"><FileSpreadsheet className="h-4 w-4" /> Export report</button>}
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <label className="grid gap-1 text-xs font-medium text-slate-600">From
          <FormattedDateInput aria-label="Finance report start date" value={fromDate} onChange={setFromDate} dateFormat={dateFormat} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </label>
        <span className="pb-2 text-xs text-slate-400">through</span>
        <label className="grid gap-1 text-xs font-medium text-slate-600">To / as of
          <FormattedDateInput aria-label="Finance report end date" value={toDate} onChange={setToDate} dateFormat={dateFormat} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </label>
        {report && <p className="pb-2 text-xs text-slate-500">{report.periodOrderCount} transactions · {report.periodPaymentCount} payments · {report.periodExpenseCount} expenses in period</p>}
      </div>

      {!rangeValid && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">Choose a valid start date on or before the end date.</p>}
      {!historyReady && <div role="status" className="flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between"><span><strong>History is still loading.</strong> Report figures are provisional until all accessible sales, purchases, and payments have loaded.</span><button type="button" onClick={() => void onLoadFullHistory()} disabled={historyLoading} className="inline-flex items-center justify-center gap-2 rounded-lg border border-amber-400 bg-white px-3 py-2 text-xs font-semibold disabled:opacity-50"><RefreshCw className={`h-3.5 w-3.5 ${historyLoading ? 'animate-spin' : ''}`} />{historyLoading ? 'Loading history…' : 'Load full history'}</button></div>}

      {report && <>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {card('Net billed sales', report.netSales, `${formatNaira(report.salesBilled)} billed less ${formatNaira(report.salesReturns)} returns/credits`, 'text-emerald-800')}
          {card('Customer receipts', report.customerReceipts, 'Cash received in selected dates; not sales revenue', 'text-blue-800')}
          {card('Supplier purchases billed', report.purchasesBilled, 'Stock and input purchases; do not deduct again as immediate expenses', 'text-slate-900')}
          {card('Supplier payments', report.supplierPayments, 'Cash paid to suppliers; distinct from bills raised', 'text-orange-800')}
          {card('Operating expenses recorded', report.operatingExpenses, 'Expense entries in the period; current form has no unpaid/paid status', 'text-rose-800')}
          {card('Net categorized cash movement', report.netCategorizedCashMovement, 'Receipts less supplier payments and recorded expenses; excludes unresolved payments', report.netCategorizedCashMovement < 0 ? 'text-rose-800' : 'text-emerald-800')}
          {card('Receivables at period end', report.receivablesAsOf, `Invoice schedule: ${formatNaira(bucketTotal(report.receivableAging))}; opening/unallocated balances may differ`, 'text-blue-800')}
          {card('Payables at period end', report.payablesAsOf, `Invoice schedule: ${formatNaira(bucketTotal(report.payableAging))}; opening/unallocated balances may differ`, 'text-amber-800')}
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {([
            { title: 'Customer receivables aging', side: report.receivableAging, total: report.receivablesAsOf, hint: 'Open sales invoices and customer account balance at period end' },
            { title: 'Supplier payables aging', side: report.payableAging, total: report.payablesAsOf, hint: 'Open purchase invoices and supplier account balance at period end' },
          ]).map((aging) => <section key={aging.title} className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-start justify-between gap-2"><div><h3 className="font-semibold text-slate-900">{aging.title}</h3><p className="mt-1 text-xs text-slate-500">{aging.hint} · as of {formatDisplayDate(toDate, dateFormat)}</p></div><strong className="whitespace-nowrap text-sm text-slate-900">{formatNaira(aging.total)}</strong></div>
            <div className="mt-3 grid grid-cols-2 gap-2 xl:grid-cols-4">{bucketDefinitions.map(({ key, label, tone }) => <div key={key} className="rounded-lg bg-slate-50 p-2.5"><p className="text-[10px] leading-tight text-slate-500">{label}</p><p className={`mt-1 text-sm font-bold ${tone}`}>{formatNaira(aging.side[key])}</p></div>)}</div>
          </section>)}
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(280px,0.8fr)]">
          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-200 p-4"><h3 className="font-semibold text-slate-900">Open invoice follow-up</h3><p className="mt-1 text-xs text-slate-500">Sorted by oldest overdue first · up to 20 displayed. Invoice schedule excludes opening balances and unallocated credits.</p></div>
            <div className="overflow-x-auto"><table className="w-full min-w-[680px] text-left text-sm"><thead className="bg-slate-50 text-[11px] uppercase text-slate-500"><tr><th className="px-3 py-2.5">Account / side</th><th className="px-3 py-2.5">Invoice</th><th className="px-3 py-2.5">Due date</th><th className="px-3 py-2.5 text-right">Days late</th><th className="px-3 py-2.5 text-right">Outstanding</th></tr></thead><tbody className="divide-y divide-slate-100">{report.agedInvoices.length === 0 ? <tr><td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-500">No open invoices as of this date.</td></tr> : report.agedInvoices.slice(0, 20).map((row) => <tr key={`${row.partySide}-${row.invoiceId}`} className="hover:bg-slate-50"><td className="px-3 py-2.5"><span className="block font-medium text-slate-800">{row.partyName}</span><span className={`text-[10px] font-semibold uppercase ${row.partySide === 'customer' ? 'text-blue-700' : 'text-orange-700'}`}>{row.partySide === 'customer' ? 'Receivable' : 'Payable'}</span></td><td className="px-3 py-2.5 font-medium">{row.invoiceId}</td><td className="px-3 py-2.5 whitespace-nowrap">{formatDisplayDate(row.dueDate, dateFormat)}</td><td className={`px-3 py-2.5 text-right font-semibold ${row.daysOverdue > 60 ? 'text-red-700' : row.daysOverdue > 0 ? 'text-amber-700' : 'text-slate-500'}`}>{row.daysOverdue || '—'}</td><td className="px-3 py-2.5 text-right font-semibold">{formatNaira(row.outstanding)}</td></tr>)}</tbody></table></div>
            {report.agedInvoices.length > 20 && <p className="border-t px-4 py-2 text-xs text-slate-500">Showing 20 of {report.agedInvoices.length} open invoices. Export the report for the full schedule.</p>}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-4"><h3 className="font-semibold text-slate-900">Expenses by category</h3><p className="mt-1 text-xs text-slate-500">Selected period · {report.expensesByCategory.length} categories</p>{report.expensesByCategory.length ? <div className="mt-3 divide-y divide-slate-100">{report.expensesByCategory.slice(0, 10).map((item) => <div key={item.category} className="flex items-start justify-between gap-3 py-2 text-sm"><span className="text-slate-600">{item.category}</span><strong className="whitespace-nowrap text-slate-900">{formatNaira(item.amount)}</strong></div>)}</div> : <p className="mt-5 text-sm text-slate-500">No expense entries in this period.</p>}
            {report.unclassifiedPayments > 0 && <div className="mt-4 flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span><strong>{formatNaira(report.unclassifiedPayments)} in payments needs review.</strong> Joint customer/vendor payments without an invoice allocation are excluded from categorized cash movement.</span></div>}
          </section>
        </div>

        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <div className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><div><h3 className="font-semibold">Do not treat this as a profit-and-loss statement</h3><p className="mt-1 leading-relaxed">The app does not yet maintain a double-entry chart of accounts, recognize cost of goods sold when stock is sold/used, or fully value eggs and live birds. Supplier purchases are therefore shown separately instead of being deducted as current-period expenses. The cash-movement figure is only a categorized proxy, not a closing bank/cash balance or profit. Expense records are treated as paid on their recorded date because they do not yet have a settlement status.</p></div></div>
        </div>
      </>}
    </section>
  );
}
