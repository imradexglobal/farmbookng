import { useMemo, useState } from 'react';
import { AlertTriangle, FileSpreadsheet, RefreshCw } from 'lucide-react';
import * as XLSX from 'xlsx';
import type { CustomerVendor, FarmExpense, Order, Payment } from '../../types/farm';
import type { GeneralSettings } from '../../types/farmConfig';
import { buildFinancePeriodReport, type AgingBuckets } from '../../utils/financeReporting';
import { formatDisplayDate, formatNaira } from '../../utils/farmCalculations';
import { FormattedDateInput } from '../../components/FormattedDateInput';
import { StatusBadge } from '../../components/ui/StatusBadge';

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
  { key: 'current', label: 'Current / not due', tone: 'text-emerald-700 dark:text-emerald-400' },
  { key: 'days1to30', label: '1–30 days overdue', tone: 'text-amber-700 dark:text-amber-400' },
  { key: 'days31to60', label: '31–60 days overdue', tone: 'text-orange-700 dark:text-orange-400' },
  { key: 'over60', label: 'Over 60 days overdue', tone: 'text-red-600 dark:text-red-400' },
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
  const dates = useMemo(
    () =>
      [
        ...orders.map((item) => item.recordDate),
        ...payments.map((item) => item.paymentDate),
        ...expenses.map((item) => item.expenseDate),
      ]
        .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
        .sort(),
    [orders, payments, expenses]
  );
  const rangeValid =
    /^\d{4}-\d{2}-\d{2}$/.test(fromDate) && /^\d{4}-\d{2}-\d{2}$/.test(toDate) && fromDate <= toDate;
  const report = useMemo(
    () => (rangeValid ? buildFinancePeriodReport({ fromDate, toDate, orders, payments, expenses, customers }) : null),
    [rangeValid, fromDate, toDate, orders, payments, expenses, customers]
  );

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
      {
        Measure: 'Supplier purchases billed',
        Amount_NGN: report.purchasesBilled,
        Treatment: 'Stock/input purchases; not automatically an expense',
      },
      { Measure: 'Other supplier charges', Amount_NGN: report.otherSupplierCharges, Treatment: 'Shown separately from purchases' },
      { Measure: 'Customer receipts', Amount_NGN: report.customerReceipts, Treatment: 'Cash received during the period' },
      { Measure: 'Supplier payments', Amount_NGN: report.supplierPayments, Treatment: 'Cash paid to suppliers during the period' },
      {
        Measure: 'Unclassified payments',
        Amount_NGN: report.unclassifiedPayments,
        Treatment: 'Requires review before assigning customer/vendor side',
      },
      {
        Measure: 'Operating expenses recorded',
        Amount_NGN: report.operatingExpenses,
        Treatment: 'Expense records with a payment channel',
      },
      {
        Measure: 'Net categorized cash movement proxy',
        Amount_NGN: report.netCategorizedCashMovement,
        Treatment: 'Excludes unclassified payments; not a cash balance or profit',
      },
      {
        Measure: 'Receivables as of period end',
        Amount_NGN: report.receivablesAsOf,
        Treatment: 'Account balance using existing opening-balance conventions',
      },
      {
        Measure: 'Payables as of period end',
        Amount_NGN: report.payablesAsOf,
        Treatment: 'Account balance using existing opening-balance conventions',
      },
    ];
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(summary), 'Period Summary');
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet([
        { Side: 'Receivable', ...report.receivableAging, Total: bucketTotal(report.receivableAging) },
        { Side: 'Payable', ...report.payableAging, Total: bucketTotal(report.payableAging) },
      ]),
      'Aging Summary'
    );
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(
        report.agedInvoices.map((row) => ({
          Side: row.partySide === 'customer' ? 'Receivable' : 'Payable',
          Account: row.partyName,
          Invoice: row.invoiceId,
          Invoice_Date: row.invoiceDate,
          Due_Date: row.dueDate,
          Days_Overdue: row.daysOverdue,
          Outstanding_NGN: row.outstanding,
        }))
      ),
      'Open Invoices'
    );
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(report.expensesByCategory), 'Expenses by Category');
    XLSX.writeFile(workbook, `FarmBook_Finance_${fromDate}_to_${toDate}.xlsx`);
  }

  const card = (label: string, value: number, note: string, tone = 'text-slate-900 dark:text-slate-100') => (
    <div key={label} className="erp-card p-3 sm:p-4">
      <p className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400 truncate">
        {label}
      </p>
      <p className={`mt-1 font-mono text-base sm:text-xl font-bold tabular-nums truncate ${tone}`}>{formatNaira(value)}</p>
      <p className="mt-1 text-[11px] sm:text-xs leading-snug text-slate-500 dark:text-slate-400 line-clamp-2">{note}</p>
    </div>
  );

  return (
    <section
      className="erp-card-muted space-y-3 sm:space-y-4 p-3 sm:p-5"
      aria-labelledby="finance-period-title"
    >
      <div className="flex flex-col gap-2.5 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <p className="text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-700 dark:text-emerald-400">
            Accountant’s view
          </p>
          <h2 id="finance-period-title" className="mt-0.5 text-base sm:text-xl font-bold text-slate-900 dark:text-slate-100">
            Period finance &amp; working capital
          </h2>
          <p className="mt-0.5 hidden sm:block max-w-3xl text-sm text-slate-600 dark:text-slate-400">
            Compare invoices raised with actual receipts, supplier bills with supplier payments, and review balances due at period end.
          </p>
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap" aria-label="Select reporting period">
          {(
            [
              ['month', 'This month'],
              ['lastMonth', 'Last month'],
              ['quarter', 'This quarter'],
              ['year', 'This year'],
              ['all', 'All time'],
            ] as const
          ).map(([preset, label]) => (
            <button
              key={preset}
              type="button"
              onClick={() => applyPreset(preset)}
              className="erp-btn-secondary whitespace-nowrap !h-8 !px-2.5 !py-1 text-xs"
            >
              {label}
            </button>
          ))}
          {canExport && (
            <button
              type="button"
              onClick={exportPeriod}
              disabled={!report}
              className="erp-btn-primary whitespace-nowrap !h-8 !px-2.5 !py-1 text-xs"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Export report
            </button>
          )}
        </div>
      </div>

      <div className="erp-card grid grid-cols-2 gap-2 p-2.5 sm:flex sm:flex-wrap sm:items-end sm:gap-3 sm:p-3.5">
        <div>
          <label className="erp-label">From</label>
          <FormattedDateInput
            aria-label="Finance report start date"
            value={fromDate}
            onChange={setFromDate}
            dateFormat={dateFormat}
            className="erp-input !h-8 sm:!h-auto !w-full sm:!w-auto text-xs sm:text-sm"
          />
        </div>
        <div>
          <label className="erp-label">To / as of</label>
          <FormattedDateInput
            aria-label="Finance report end date"
            value={toDate}
            onChange={setToDate}
            dateFormat={dateFormat}
            className="erp-input !h-8 sm:!h-auto !w-full sm:!w-auto text-xs sm:text-sm"
          />
        </div>
        {report && (
          <p className="col-span-2 sm:col-span-1 sm:pb-2 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
            {report.periodOrderCount} orders · {report.periodPaymentCount} payments · {report.periodExpenseCount} expenses
          </p>
        )}
      </div>

      {!rangeValid && (
        <p role="alert" className="erp-banner-error">
          Choose a valid start date on or before the end date.
        </p>
      )}

      {!historyReady && (
        <div
          role="status"
          className="erp-banner-warning flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <span>
            <strong>History is still loading.</strong> Report figures are provisional until all accessible sales, purchases, and payments have loaded.
          </span>
          <button
            type="button"
            onClick={() => void onLoadFullHistory()}
            disabled={historyLoading}
            className="erp-btn-secondary shrink-0 !px-3 !py-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${historyLoading ? 'animate-spin' : ''}`} />
            {historyLoading ? 'Loading history…' : 'Load full history'}
          </button>
        </div>
      )}

      {report && (
        <>
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
            {card(
              'Net billed sales',
              report.netSales,
              `${formatNaira(report.salesBilled)} billed less ${formatNaira(report.salesReturns)} returns/credits`,
              'text-emerald-700 dark:text-emerald-400'
            )}
            {card(
              'Customer receipts',
              report.customerReceipts,
              'Cash received in selected dates; not sales revenue',
              'text-sky-700 dark:text-sky-400'
            )}
            {card(
              'Supplier purchases billed',
              report.purchasesBilled,
              'Stock and input purchases; do not deduct again as immediate expenses',
              'text-slate-900 dark:text-slate-100'
            )}
            {card(
              'Supplier payments',
              report.supplierPayments,
              'Cash paid to suppliers; distinct from bills raised',
              'text-orange-700 dark:text-orange-400'
            )}
            {card(
              'Operating expenses recorded',
              report.operatingExpenses,
              'Expense entries in the period; treated as paid on recorded date',
              'text-rose-700 dark:text-rose-400'
            )}
            {card(
              'Net categorized cash movement',
              report.netCategorizedCashMovement,
              'Receipts less supplier payments and recorded expenses; excludes unresolved payments',
              report.netCategorizedCashMovement < 0
                ? 'text-rose-700 dark:text-rose-400'
                : 'text-emerald-700 dark:text-emerald-400'
            )}
            {card(
              'Receivables at period end',
              report.receivablesAsOf,
              `Invoice schedule: ${formatNaira(bucketTotal(report.receivableAging))}; opening/unallocated balances may differ`,
              'text-sky-700 dark:text-sky-400'
            )}
            {card(
              'Payables at period end',
              report.payablesAsOf,
              `Invoice schedule: ${formatNaira(bucketTotal(report.payableAging))}; opening/unallocated balances may differ`,
              'text-amber-700 dark:text-amber-400'
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {(
              [
                {
                  title: 'Customer receivables aging',
                  side: report.receivableAging,
                  total: report.receivablesAsOf,
                  hint: 'Open sales invoices and customer account balance at period end',
                },
                {
                  title: 'Supplier payables aging',
                  side: report.payableAging,
                  total: report.payablesAsOf,
                  hint: 'Open purchase invoices and supplier account balance at period end',
                },
              ] as const
            ).map((aging) => (
              <section key={aging.title} className="erp-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{aging.title}</h3>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {aging.hint} · as of {formatDisplayDate(toDate, dateFormat)}
                    </p>
                  </div>
                  <strong className="whitespace-nowrap font-mono text-sm text-slate-900 tabular-nums dark:text-slate-100">
                    {formatNaira(aging.total)}
                  </strong>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 xl:grid-cols-4">
                  {bucketDefinitions.map(({ key, label, tone }) => (
                    <div key={key} className="erp-card-muted p-2.5">
                      <p className="text-[10px] leading-tight text-slate-500 dark:text-slate-400">{label}</p>
                      <p className={`mt-1 font-mono text-sm font-bold tabular-nums ${tone}`}>
                        {formatNaira(aging.side[key])}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(280px,0.8fr)]">
            <section className="erp-card overflow-hidden">
              <div className="border-b border-slate-200 p-4 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Open invoice follow-up</h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Sorted by oldest overdue first · up to 20 displayed. Invoice schedule excludes opening balances and unallocated credits.
                </p>
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="erp-table min-w-[640px]">
                  <thead>
                    <tr>
                      <th>Account / side</th>
                      <th>Invoice</th>
                      <th>Due date</th>
                      <th className="text-right">Days late</th>
                      <th className="text-right">Outstanding</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.agedInvoices.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                          No open invoices as of this date.
                        </td>
                      </tr>
                    ) : (
                      report.agedInvoices.slice(0, 20).map((row) => (
                        <tr key={`${row.partySide}-${row.invoiceId}`}>
                          <td>
                            <span className="block font-medium text-slate-900 dark:text-slate-100">
                              {row.partyName}
                            </span>
                            <StatusBadge tone={row.partySide === 'customer' ? 'info' : 'warning'} className="mt-0.5">
                              {row.partySide === 'customer' ? 'Receivable' : 'Payable'}
                            </StatusBadge>
                          </td>
                          <td className="font-mono font-medium text-slate-800 dark:text-slate-200">{row.invoiceId}</td>
                          <td className="whitespace-nowrap tabular-nums text-slate-600 dark:text-slate-300">
                            {formatDisplayDate(row.dueDate, dateFormat)}
                          </td>
                          <td
                            className={`text-right font-mono font-semibold tabular-nums ${
                              row.daysOverdue > 60
                                ? 'text-red-600 dark:text-red-400'
                                : row.daysOverdue > 0
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            {row.daysOverdue || '—'}
                          </td>
                          <td className="text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                            {formatNaira(row.outstanding)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 md:hidden">
                {report.agedInvoices.length === 0 ? (
                  <p className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    No open invoices as of this date.
                  </p>
                ) : (
                  report.agedInvoices.slice(0, 20).map((row) => (
                    <div key={`${row.partySide}-${row.invoiceId}`} className="p-3 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-semibold text-slate-900 dark:text-slate-100">{row.partyName}</p>
                          <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {row.invoiceId} · {row.partySide === 'customer' ? 'Receivable' : 'Payable'}
                          </p>
                        </div>
                        <span className="shrink-0 font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          {formatNaira(row.outstanding)}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11px] tabular-nums">
                        <span className="text-slate-500 dark:text-slate-400">
                          Due {formatDisplayDate(row.dueDate, dateFormat)}
                        </span>
                        <span
                          className={`font-mono font-semibold ${
                            row.daysOverdue > 60
                              ? 'text-red-600 dark:text-red-400'
                              : row.daysOverdue > 0
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {row.daysOverdue > 0 ? `${row.daysOverdue}d late` : 'Current'}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
              {report.agedInvoices.length > 20 && (
                <p className="border-t border-slate-200 px-4 py-2 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  Showing 20 of {report.agedInvoices.length} open invoices. Export the report for the full schedule.
                </p>
              )}
            </section>

            <section className="erp-card p-4">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Expenses by category</h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Selected period · {report.expensesByCategory.length} categories
              </p>
              {report.expensesByCategory.length ? (
                <div className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
                  {report.expensesByCategory.slice(0, 10).map((item) => (
                    <div key={item.category} className="flex items-start justify-between gap-3 py-2 text-sm">
                      <span className="text-slate-600 dark:text-slate-300">{item.category}</span>
                      <strong className="whitespace-nowrap font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {formatNaira(item.amount)}
                      </strong>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-5 text-sm text-slate-500 dark:text-slate-400">No expense entries in this period.</p>
              )}
              {report.unclassifiedPayments > 0 && (
                <div className="erp-banner-warning mt-4 flex gap-2 text-xs">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    <strong>{formatNaira(report.unclassifiedPayments)} in payments needs review.</strong> Joint customer/vendor payments without an invoice allocation are excluded from categorized cash movement.
                  </span>
                </div>
              )}
            </section>
          </div>

          <div className="erp-banner-warning">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <h3 className="font-semibold">Do not treat this as a profit-and-loss statement</h3>
                <p className="mt-1 leading-relaxed">
                  The app does not yet maintain a double-entry chart of accounts, recognize cost of goods sold when stock is sold/used, or fully value eggs and live birds. Supplier purchases are therefore shown separately instead of being deducted as current-period expenses. The cash-movement figure is only a categorized proxy, not a closing bank/cash balance or profit. Expense records are treated as paid on their recorded date because they do not yet have a settlement status.
                </p>
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
