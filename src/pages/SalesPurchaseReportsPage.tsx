import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Calendar, FileSpreadsheet, Printer, Search, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import * as XLSX from 'xlsx';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { EmptyState } from '../components/ui/EmptyState';
import { StatCard } from '../components/ui/StatCard';
import { StatusBadge, type BadgeTone } from '../components/ui/StatusBadge';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { useTheme } from '../contexts/ThemeContext';
import { formatDisplayDate, formatNaira } from '../utils/farmCalculations';
import { buildSalesPurchaseReport, type ReportSide, type SalesPurchaseReport } from '../utils/salesPurchaseReporting';
import type { Order } from '../types/farm';

type ReportTab = 'Overview' | 'Sales' | 'Purchases' | 'Products' | 'Accounts' | 'Payments & balances';
const TABS: ReportTab[] = ['Overview', 'Sales', 'Purchases', 'Products', 'Accounts', 'Payments & balances'];
const localISODate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const moneyAxis = (value: number) =>
  value >= 1_000_000 ? `₦${(value / 1_000_000).toFixed(1)}m` : value >= 1_000 ? `₦${(value / 1_000).toFixed(0)}k` : `₦${value}`;
const txSide = (order: Order): ReportSide => order.partyType ?? (order.orderType === 'Purchase' ? 'supplier' : 'customer');
const rowTitle = (order: Order) => order.invoiceId || `#${order.purchaseId}`;

function settlementTone(status?: string): BadgeTone {
  switch (status) {
    case 'Paid':
      return 'success';
    case 'Partially Paid':
      return 'warning';
    case 'Unpaid':
      return 'danger';
    case 'Cancelled':
      return 'neutral';
    default:
      return 'info';
  }
}

export function SalesPurchaseReportsPage() {
  const { hasPerm } = useAuth();
  const { chartTheme } = useTheme();
  const { recentOrders, recentPayments, customers, farmConfig, loading, fullHistoryLoaded, loadFullHistory } = useFarmData();
  const today = localISODate(new Date());
  const monthStart = `${today.slice(0, 7)}-01`;
  const [fromDate, setFromDate] = useState(monthStart);
  const [toDate, setToDate] = useState(today);
  const [tab, setTab] = useState<ReportTab>('Overview');
  const [search, setSearch] = useState('');
  const [partyId, setPartyId] = useState('');
  const [transactionType, setTransactionType] = useState('');
  const [settlementFilter, setSettlementFilter] = useState('');
  const [mobilePeriodOpen, setMobilePeriodOpen] = useState(false);
  const dateFormat = farmConfig?.settings.dateFormat ?? 'YYYY-MM-DD';
  const canSales = hasPerm('can_read_sales');
  const canPurchases = hasPerm('can_read_purchases');
  const canFinance = hasPerm('can_read_finance');

  const report = useMemo<SalesPurchaseReport | null>(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate) || fromDate > toDate) return null;
    const allowedOrders = recentOrders.filter((order) => {
      const side = txSide(order);
      return ((side === 'customer' && canSales) || (side === 'supplier' && canPurchases)) && (!partyId || String(order.customerId ?? '') === partyId);
    });
    const scopedPayments = canFinance
      ? partyId
        ? recentPayments.filter((payment) => String(payment.customerId ?? '') === partyId)
        : recentPayments
      : [];
    const builtReport = buildSalesPurchaseReport({
      fromDate,
      toDate,
      orders: allowedOrders,
      payments: scopedPayments,
      customers,
    });
    if (canFinance) return builtReport;
    return {
      ...builtReport,
      periodOrders: builtReport.periodOrders.map((order): Order => ({
        ...order,
        status: order.status === 'Draft' || order.status === 'Cancelled' ? order.status : 'Posted',
      })),
      invoiceRows: [],
      channels: [],
      trend: builtReport.trend.map((row) => ({ ...row, receipts: 0, supplierPayments: 0 })),
      metrics: {
        ...builtReport.metrics,
        receipts: 0,
        refunds: 0,
        supplierPayments: 0,
        paymentCount: 0,
        receivables: 0,
        payables: 0,
        overdueReceivables: 0,
        overduePayables: 0,
        paidInvoiceCount: 0,
        partialInvoiceCount: 0,
        unpaidInvoiceCount: 0,
      },
    };
  }, [recentOrders, recentPayments, customers, fromDate, toDate, canSales, canPurchases, canFinance, partyId]);

  const filteredOrders = useMemo(() => {
    if (!report) return [];
    return report.periodOrders
      .filter((order) => {
        const side = txSide(order);
        if ((side === 'customer' && !canSales) || (side === 'supplier' && !canPurchases)) return false;
        if (transactionType && order.orderType !== transactionType) return false;
        if (canFinance && settlementFilter) {
          const row = report.invoiceRows.find((candidate) => candidate.order.id === order.id);
          const status =
            row?.settlement ?? (order.status === 'Draft' ? 'Draft' : order.status === 'Cancelled' ? 'Cancelled' : 'Paid');
          if (status !== settlementFilter) return false;
        }
        if (search) {
          const party = customers.find((customer) => customer.customerId === order.customerId)?.companyName ?? '';
          const haystack = `${order.invoiceId} ${order.purchaseId} ${order.orderType} ${party} ${order.notes} ${(order.items ?? []).map((item) => `${item.productName} ${item.category}`).join(' ')}`.toLowerCase();
          if (!haystack.includes(search.toLowerCase())) return false;
        }
        return true;
      })
      .sort((a, b) => b.recordDate.localeCompare(a.recordDate) || b.purchaseId - a.purchaseId);
  }, [report, transactionType, settlementFilter, search, customers, canSales, canPurchases, canFinance]);

  const filteredProducts = report?.products ?? [];
  const filteredParties = report?.parties ?? [];
  const visibleTabs = TABS.filter((item) => item !== 'Sales' || canSales)
    .filter((item) => item !== 'Purchases' || canPurchases)
    .filter((item) => item !== 'Payments & balances' || canFinance);

  function setPreset(preset: 'today' | 'month' | 'lastMonth' | '30days' | 'year') {
    const end = new Date();
    const endISO = localISODate(end);
    if (preset === 'today') {
      setFromDate(endISO);
      setToDate(endISO);
    } else if (preset === 'month') {
      setFromDate(`${endISO.slice(0, 7)}-01`);
      setToDate(endISO);
    } else if (preset === 'lastMonth') {
      const first = new Date(end.getFullYear(), end.getMonth() - 1, 1);
      const last = new Date(end.getFullYear(), end.getMonth(), 0);
      setFromDate(localISODate(first));
      setToDate(localISODate(last));
    } else if (preset === '30days') {
      const start = new Date(end);
      start.setDate(start.getDate() - 29);
      setFromDate(localISODate(start));
      setToDate(endISO);
    } else {
      setFromDate(`${endISO.slice(0, 4)}-01-01`);
      setToDate(endISO);
    }
  }

  function exportWorkbook() {
    if (!report) return;
    const toRow = (order: Order) => {
      const side = txSide(order);
      const settlement = report.invoiceRows.find((row) => row.order.id === order.id);
      return {
        Date: order.recordDate,
        Type: order.orderType,
        Side: side === 'customer' ? 'Sales / customer' : 'Purchase / supplier',
        Invoice: rowTitle(order),
        Party: customers.find((c) => c.customerId === order.customerId)?.companyName ?? '',
        Status: order.status ?? 'Posted',
        ...(canFinance
          ? {
              Settlement:
                settlement?.settlement ??
                (order.status === 'Cancelled' ? 'Cancelled' : order.status === 'Draft' ? 'Draft' : 'Paid'),
            }
          : {}),
        Items: (order.items ?? []).reduce((sum, item) => sum + (Number(item.quantity) || 0), 0),
        Total: order.totalAmount,
        ...(canFinance ? { Paid: settlement?.paid ?? 0, Outstanding: settlement?.outstanding ?? 0 } : {}),
        Due: order.dueDate ?? '',
        Notes: order.notes ?? '',
      };
    };
    const workbook = XLSX.utils.book_new();
    const summary = [
      { Metric: 'Period', Value: `${fromDate} to ${toDate}` },
      { Metric: 'Gross sales', Value: report.metrics.grossSales },
      { Metric: 'Sales returns', Value: report.metrics.salesReturns },
      { Metric: 'Other customer charges', Value: report.metrics.otherCustomerCharges },
      { Metric: 'Net sales', Value: report.metrics.netSales },
      { Metric: 'Gross purchases', Value: report.metrics.grossPurchases },
      { Metric: 'Purchase returns', Value: report.metrics.purchaseReturns },
      { Metric: 'Other supplier charges', Value: report.metrics.otherSupplierCharges },
      { Metric: 'Net purchases', Value: report.metrics.netPurchases },
      { Metric: 'Transactions', Value: report.periodOrders.length },
      { Metric: 'Recorded discounts', Value: report.metrics.discounts },
    ];
    if (canFinance) {
      summary.push(
        { Metric: 'Customer receipts', Value: report.metrics.receipts },
        { Metric: 'Customer refunds', Value: report.metrics.refunds },
        { Metric: 'Supplier payments', Value: report.metrics.supplierPayments },
        { Metric: 'Receivables as of end date', Value: report.metrics.receivables },
        { Metric: 'Payables as of end date', Value: report.metrics.payables },
        { Metric: 'Overdue receivables', Value: report.metrics.overdueReceivables },
        { Metric: 'Overdue payables', Value: report.metrics.overduePayables }
      );
    }
    const addSheet = (name: string, rows: object[]) =>
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), name);
    addSheet('Summary', summary);
    addSheet('Transactions', report.periodOrders.map(toRow));
    addSheet(
      'Products',
      report.products.map(
        ({ productName, category, side, quantity, netValue, discount, transactions, averageUnitPrice }) => ({
          Product: productName,
          Category: category,
          Side: side,
          Quantity: quantity,
          'Net line value': netValue,
          Discounts: discount,
          'Line count': transactions,
          'Average unit price': averageUnitPrice,
        })
      )
    );
    addSheet(
      'Accounts',
      report.parties.map(({ partyName, side, transactions, returns, netValue, averageOrderValue }) => ({
        Party: partyName,
        Side: side,
        Transactions: transactions,
        Returns: returns,
        'Net value': netValue,
        'Average transaction': averageOrderValue,
      }))
    );
    if (canFinance) {
      addSheet(
        'Payments',
        report.channels.map(({ channel, receipts, supplierPayments, netCash, paymentCount }) => ({
          Channel: channel,
          Receipts: receipts,
          'Supplier payments': supplierPayments,
          'Net cash movement': netCash,
          'Payment count': paymentCount,
        }))
      );
      addSheet(
        'Open invoices',
        report.invoiceRows.map(({ order, partySide, partyName, paid, outstanding, daysOverdue }) => ({
          Invoice: rowTitle(order),
          Date: order.recordDate,
          Due: order.dueDate || order.recordDate,
          Side: partySide,
          Party: partyName,
          Total: order.totalAmount,
          Paid: paid,
          Outstanding: outstanding,
          'Days overdue': daysOverdue,
        }))
      );
    }
    XLSX.writeFile(workbook, `Sales-Purchase-Report_${fromDate}_${toDate}.xlsx`);
  }

  const currentMetrics = report?.metrics;
  const productBars = (report?.products ?? [])
    .filter((row) => (row.side === 'customer' ? canSales : canPurchases))
    .slice(0, 8)
    .map((row) => ({
      name: row.productName.length > 20 ? `${row.productName.slice(0, 18)}…` : row.productName,
      side: row.side,
      value: Math.abs(row.netValue),
    }));
  const showFilters = tab === 'Sales' || tab === 'Purchases' || tab === 'Products' || tab === 'Accounts';
  const allowedTypes =
    tab === 'Sales' ? ['Sale', 'Return', 'Other'] : tab === 'Purchases' ? ['Purchase', 'Return', 'Other'] : ['Sale', 'Purchase', 'Return', 'Other'];
  const listingSide = tab === 'Sales' ? 'customer' : tab === 'Purchases' ? 'supplier' : null;
  const listingOrders = filteredOrders.filter((order) => !listingSide || txSide(order) === listingSide);

  return (
    <div className="space-y-4 pb-8 sm:space-y-5">
      <header className="hidden flex-col gap-4 rounded-2xl border border-emerald-700/30 bg-gradient-to-r from-emerald-900 via-emerald-800 to-teal-800 p-5 text-white shadow-sm dark:border-emerald-500/20 dark:from-[#0C261F] dark:via-[#103229] dark:to-[#0F2A33] md:flex sm:flex-row sm:items-end sm:justify-between sm:p-7 print:flex">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-200 dark:text-emerald-300">
            Management reporting
          </p>
          <h1 className="mt-1 text-2xl font-bold sm:text-3xl">Sales &amp; Purchase Reports</h1>
          <p className="mt-2 max-w-2xl text-sm text-emerald-100 dark:text-emerald-100/80">
            A period-based view of trading activity, product and account performance, collections, supplier payments, and open invoices.
          </p>
        </div>
        <div className="no-print flex flex-wrap gap-2">
          <button
            type="button"
            onClick={exportWorkbook}
            disabled={!report}
            className="inline-flex items-center gap-2 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-emerald-900 shadow-xs transition-colors hover:bg-emerald-50 disabled:opacity-50"
          >
            <FileSpreadsheet className="h-4 w-4" />
            Export workbook
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-lg border border-white/30 bg-white/10 px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-white/20"
          >
            <Printer className="h-4 w-4" />
            Print
          </button>
        </div>
      </header>

      {/* Mobile Sticky Tabs & Quick Actions */}
      <div className="no-print sticky top-13 z-20 -mx-3 flex items-center gap-1.5 border-b border-[var(--erp-border)] bg-[var(--erp-surface)]/95 px-3 py-2 backdrop-blur-sm md:hidden">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto no-scrollbar">
          {visibleTabs.map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => setTab(name)}
              className={`h-8 shrink-0 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                tab === name
                  ? 'bg-emerald-700 text-white shadow-xs dark:bg-emerald-600'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {name === 'Payments & balances' ? 'Balances' : name}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setMobilePeriodOpen((o) => !o)}
          className={`!h-8 shrink-0 !px-2.5 text-xs ${mobilePeriodOpen ? 'erp-btn-primary' : 'erp-btn-secondary'}`}
          aria-expanded={mobilePeriodOpen}
        >
          <Calendar className="h-3.5 w-3.5" />
          Dates
        </button>
        <button
          type="button"
          onClick={exportWorkbook}
          disabled={!report}
          className="erp-btn-secondary !h-8 shrink-0 !px-2.5 text-xs"
          aria-label="Export workbook"
        >
          <FileSpreadsheet className="h-3.5 w-3.5" />
          XLS
        </button>
      </div>

      <section className={`no-print erp-card p-3.5 sm:p-5 ${mobilePeriodOpen ? 'block' : 'hidden md:block'}`}>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Reporting period</h2>
            <p className="hidden text-xs text-slate-500 dark:text-slate-400 sm:block">
              Sales and purchase activity uses transaction date. Balances and aging are as of the end date.
            </p>
          </div>
          <div className="flex gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:pb-0">
            {(
              [
                ['today', 'Today'],
                ['month', 'This month'],
                ['lastMonth', 'Last month'],
                ['30days', 'Last 30 days'],
                ['year', 'Year to date'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setPreset(key)}
                className="erp-btn-secondary !h-8 shrink-0 whitespace-nowrap !px-2.5 text-xs"
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
          <div>
            <label className="erp-label">From</label>
            <FormattedDateInput
              value={fromDate}
              onChange={setFromDate}
              dateFormat={dateFormat}
              aria-label="Report start date"
              className="erp-input !h-8 text-xs sm:!h-auto sm:text-sm"
            />
          </div>
          <div>
            <label className="erp-label">To</label>
            <FormattedDateInput
              value={toDate}
              onChange={setToDate}
              dateFormat={dateFormat}
              aria-label="Report end date"
              className="erp-input !h-8 text-xs sm:!h-auto sm:text-sm"
            />
          </div>
          <div className="col-span-2 sm:col-span-1">
            <label className="erp-label">Party / account</label>
            <select value={partyId} onChange={(event) => setPartyId(event.target.value)} className="erp-select !h-8 text-xs sm:!h-auto sm:text-sm">
              <option value="">All accounts</option>
              {customers
                .filter(
                  (c) =>
                    !c.partyType ||
                    c.partyType === 'both' ||
                    (c.partyType === 'customer' && canSales) ||
                    (c.partyType === 'supplier' && canPurchases)
                )
                .map((customer) => (
                  <option key={customer.customerId} value={customer.customerId}>
                    {customer.companyName}
                  </option>
                ))}
            </select>
          </div>
          <div className="col-span-2 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 sm:col-span-1 sm:items-end sm:justify-start sm:pb-2">
            <span>
              {loading
                ? 'Refreshing records…'
                : `${report?.periodOrders.length ?? 0} posted transaction${report?.periodOrders.length === 1 ? '' : 's'} in this period`}
            </span>
            {!fullHistoryLoaded && (
              <button
                type="button"
                onClick={() => void loadFullHistory()}
                className="ml-2 font-semibold text-emerald-700 underline hover:text-emerald-800 dark:text-emerald-400 dark:hover:text-emerald-300"
              >
                Load full history
              </button>
            )}
          </div>
        </div>

        {fromDate && toDate && fromDate > toDate && (
          <p className="mt-2 text-xs font-medium text-rose-600 dark:text-rose-400">
            Start date must be on or before the end date.
          </p>
        )}
      </section>

      {report && (
        <>
          <nav
            className="no-print erp-card hidden gap-1 overflow-x-auto p-1.5 md:flex"
            aria-label="Sales and purchase report views"
          >
            {visibleTabs.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => setTab(name)}
                className={`whitespace-nowrap rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors ${
                  tab === name
                    ? 'bg-emerald-700 text-white shadow-xs dark:bg-emerald-600'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                }`}
              >
                {name}
              </button>
            ))}
          </nav>

          {tab === 'Overview' && (
            <>
              <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
                {canSales && (
                  <StatCard
                    label="Net sales"
                    value={formatNaira(currentMetrics!.netSales)}
                    subtext={`${formatNaira(currentMetrics!.grossSales)} gross · ${formatNaira(currentMetrics!.salesReturns)} returns`}
                    tone="emerald"
                    icon={TrendingUp}
                  />
                )}
                {canPurchases && (
                  <StatCard
                    label="Net purchases"
                    value={formatNaira(currentMetrics!.netPurchases)}
                    subtext={`${formatNaira(currentMetrics!.grossPurchases)} gross · ${formatNaira(currentMetrics!.purchaseReturns)} returns`}
                    tone="amber"
                    icon={TrendingDown}
                  />
                )}
                {canFinance && (
                  <StatCard
                    label="Customer receipts"
                    value={formatNaira(currentMetrics!.receipts)}
                    subtext={`${formatNaira(currentMetrics!.refunds)} refunds · ${currentMetrics!.paymentCount} payment entries`}
                    tone="sky"
                    icon={Wallet}
                  />
                )}
                {canFinance && (
                  <StatCard
                    label="Open balances"
                    value={formatNaira(currentMetrics!.receivables + currentMetrics!.payables)}
                    subtext={`${formatNaira(currentMetrics!.receivables)} receivable · ${formatNaira(currentMetrics!.payables)} payable`}
                    tone="rose"
                    icon={Wallet}
                  />
                )}
                {canSales && (
                  <StatCard
                    label="Sales invoices"
                    value={currentMetrics!.salesCount.toLocaleString()}
                    subtext={`${currentMetrics!.saleQuantity.toLocaleString()} net units · ${formatNaira(currentMetrics!.averageSale)} avg sale`}
                    tone="sky"
                    icon={TrendingUp}
                  />
                )}
                {canPurchases && (
                  <StatCard
                    label="Purchase invoices"
                    value={currentMetrics!.purchaseCount.toLocaleString()}
                    subtext={`${currentMetrics!.purchaseQuantity.toLocaleString()} net units · ${formatNaira(currentMetrics!.averagePurchase)} avg purchase`}
                    tone="amber"
                    icon={TrendingDown}
                  />
                )}
                <StatCard
                  label="Recorded discounts"
                  value={formatNaira(currentMetrics!.discounts)}
                  subtext="Sum of discounts stored on transaction line items"
                  tone="rose"
                  icon={TrendingDown}
                />
                {canFinance && (
                  <StatCard
                    label="Past due"
                    value={formatNaira(currentMetrics!.overdueReceivables + currentMetrics!.overduePayables)}
                    subtext={`${formatNaira(currentMetrics!.overdueReceivables)} customer · ${formatNaira(currentMetrics!.overduePayables)} supplier`}
                    tone="amber"
                    icon={Wallet}
                  />
                )}
              </div>

              <div className="grid gap-4 xl:grid-cols-5">
                <section className="erp-card p-4 sm:p-5 xl:col-span-3">
                  <div className="mb-3">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Trading trend</h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Sales and purchase totals are net of returns; customer-side and supplier-side “Other” orders are included.
                    </p>
                  </div>
                  {report.trend.length ? (
                    <div className="h-56 sm:h-72">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={report.trend} margin={{ top: 8, right: 12, bottom: 4, left: 4 }}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartTheme.gridStroke} />
                          <XAxis
                            dataKey="date"
                            tick={{ fill: chartTheme.tickFill, fontSize: 11 }}
                            stroke={chartTheme.axisStroke}
                          />
                          <YAxis
                            tickFormatter={moneyAxis}
                            tick={{ fill: chartTheme.tickFill, fontSize: 11 }}
                            stroke={chartTheme.axisStroke}
                            width={72}
                          />
                          <Tooltip
                            formatter={(value) => formatNaira(Number(value))}
                            contentStyle={{
                              backgroundColor: chartTheme.tooltipBg,
                              borderColor: chartTheme.tooltipBorder,
                              color: chartTheme.tooltipText,
                              borderRadius: '0.75rem',
                            }}
                            labelStyle={{ color: chartTheme.tooltipLabel, fontWeight: 600 }}
                          />
                          <Legend wrapperStyle={{ fontSize: 12, color: chartTheme.tickFill }} />
                          <Line
                            type="monotone"
                            dataKey="sales"
                            name="Net sales"
                            stroke={chartTheme.emerald}
                            strokeWidth={2.5}
                            dot={false}
                          />
                          <Line
                            type="monotone"
                            dataKey="purchases"
                            name="Net purchases"
                            stroke={chartTheme.amber}
                            strokeWidth={2.5}
                            dot={false}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <EmptyState title="No transactions in this period" />
                  )}
                </section>

                <section className="erp-card p-4 sm:p-5 xl:col-span-2">
                  <div className="mb-3">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Top products by net line value
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Line totals net of return quantities and values.
                    </p>
                  </div>
                  {productBars.length ? (
                    <div className="h-56 sm:h-72">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={productBars} layout="vertical" margin={{ left: 2, right: 12, top: 5, bottom: 5 }}>
                          <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={chartTheme.gridStroke} />
                          <XAxis
                            type="number"
                            tickFormatter={moneyAxis}
                            tick={{ fill: chartTheme.tickFill, fontSize: 10 }}
                            stroke={chartTheme.axisStroke}
                          />
                          <YAxis
                            type="category"
                            dataKey="name"
                            width={110}
                            tick={{ fill: chartTheme.tickFill, fontSize: 10 }}
                            stroke={chartTheme.axisStroke}
                          />
                          <Tooltip
                            formatter={(value) => formatNaira(Number(value))}
                            contentStyle={{
                              backgroundColor: chartTheme.tooltipBg,
                              borderColor: chartTheme.tooltipBorder,
                              color: chartTheme.tooltipText,
                              borderRadius: '0.75rem',
                            }}
                            labelStyle={{ color: chartTheme.tooltipLabel, fontWeight: 600 }}
                          />
                          <Bar
                            dataKey="value"
                            name="Net line value"
                            fill={chartTheme.emerald}
                            radius={[0, 5, 5, 0]}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <EmptyState title="No product line data" />
                  )}
                </section>
              </div>

              <div className={`grid gap-4 lg:grid-cols-3 ${canFinance ? '' : 'hidden'}`}>
                <section className="erp-card p-4 sm:p-5">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Invoice settlement · as of {formatDisplayDate(toDate, dateFormat)}
                  </h2>
                  <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                    {[
                      ['Paid', currentMetrics!.paidInvoiceCount, 'text-emerald-700 dark:text-emerald-400'],
                      ['Partial', currentMetrics!.partialInvoiceCount, 'text-amber-700 dark:text-amber-400'],
                      ['Unpaid', currentMetrics!.unpaidInvoiceCount, 'text-rose-600 dark:text-rose-400'],
                    ].map(([label, value, color]) => (
                      <div key={String(label)} className="erp-card-muted p-3">
                        <p className={`font-mono text-2xl font-bold tabular-nums ${color}`}>
                          {Number(value).toLocaleString()}
                        </p>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{label}</p>
                      </div>
                    ))}
                  </div>
                  <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                    Settlement counts reflect posted sales and purchase invoices dated on or before the selected end date.
                  </p>
                </section>

                <section className="erp-card p-4 sm:p-5 lg:col-span-2">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Cash movement by channel</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Based on payment entries within the selected period; excludes unclassified payment sides.
                  </p>
                  {/* Mobile Cash Channel List */}
                  <div className="mt-3 divide-y divide-[var(--erp-border)] rounded-lg border border-[var(--erp-border)] md:hidden print:hidden">
                    {report.channels.length === 0 ? (
                      <div className="p-4">
                        <EmptyState title="No payment records in this period" />
                      </div>
                    ) : (
                      report.channels.map((row) => (
                        <div key={row.channel} className="space-y-1 px-3 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {row.channel}
                            </span>
                            <span
                              className={`font-mono text-xs font-bold tabular-nums ${
                                row.netCash < 0
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {formatNaira(row.netCash)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                            <span>In: {formatNaira(row.receipts)}</span>
                            <span>Out: {formatNaira(row.supplierPayments)}</span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                  {/* Desktop Table */}
                  <div className="erp-table-wrap mt-3 hidden md:block print:block">
                    <table className="erp-table min-w-[440px]">
                      <thead>
                        <tr>
                          <th>Channel</th>
                          <th className="text-right">Receipts (net)</th>
                          <th className="text-right">Supplier payments</th>
                          <th className="text-right">Net flow</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.channels.map((row) => (
                          <tr key={row.channel}>
                            <td className="font-medium text-slate-900 dark:text-slate-100">{row.channel}</td>
                            <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {formatNaira(row.receipts)}
                            </td>
                            <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {formatNaira(row.supplierPayments)}
                            </td>
                            <td
                              className={`text-right font-mono font-semibold tabular-nums ${
                                row.netCash < 0
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {formatNaira(row.netCash)}
                            </td>
                          </tr>
                        ))}
                        {report.channels.length === 0 && (
                          <tr>
                            <td colSpan={4} className="px-4 py-6">
                              <EmptyState title="No payment records in this period" />
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            </>
          )}

          {(tab === 'Sales' || tab === 'Purchases') && (
            <div className="grid grid-cols-2 gap-2.5 sm:gap-4 xl:grid-cols-4">
              {tab === 'Sales' ? (
                <>
                  <StatCard
                    label="Gross sales"
                    value={formatNaira(currentMetrics!.grossSales)}
                    subtext={`${currentMetrics!.salesCount} sales invoices`}
                    tone="slate"
                    icon={TrendingUp}
                  />
                  <StatCard
                    label="Returns & credits"
                    value={formatNaira(currentMetrics!.salesReturns)}
                    subtext={`${report.periodOrders.filter((o) => txSide(o) === 'customer' && o.orderType === 'Return').length} return transactions`}
                    tone="rose"
                    icon={TrendingDown}
                  />
                  <StatCard
                    label="Other customer charges"
                    value={formatNaira(currentMetrics!.otherCustomerCharges)}
                    subtext="Customer-side ‘Other’ orders"
                    tone="sky"
                    icon={TrendingUp}
                  />
                  <StatCard
                    label="Net sales"
                    value={formatNaira(currentMetrics!.netSales)}
                    subtext={`Average sale ${formatNaira(currentMetrics!.averageSale)}`}
                    tone="emerald"
                    icon={TrendingUp}
                    emphasizeValue
                  />
                </>
              ) : (
                <>
                  <StatCard
                    label="Gross purchases"
                    value={formatNaira(currentMetrics!.grossPurchases)}
                    subtext={`${currentMetrics!.purchaseCount} purchase invoices`}
                    tone="amber"
                    icon={TrendingDown}
                  />
                  <StatCard
                    label="Supplier returns"
                    value={formatNaira(currentMetrics!.purchaseReturns)}
                    subtext={`${report.periodOrders.filter((o) => txSide(o) === 'supplier' && o.orderType === 'Return').length} return transactions`}
                    tone="rose"
                    icon={TrendingDown}
                  />
                  <StatCard
                    label="Other supplier charges"
                    value={formatNaira(currentMetrics!.otherSupplierCharges)}
                    subtext="Supplier-side ‘Other’ orders"
                    tone="sky"
                    icon={TrendingUp}
                  />
                  <StatCard
                    label="Net purchases"
                    value={formatNaira(currentMetrics!.netPurchases)}
                    subtext={`Average purchase ${formatNaira(currentMetrics!.averagePurchase)}`}
                    tone="amber"
                    icon={TrendingDown}
                    emphasizeValue
                  />
                </>
              )}
            </div>
          )}

          {showFilters && (
            <section className="no-print erp-card p-3 sm:p-4">
              <div className="grid grid-cols-2 gap-2 sm:gap-2.5 xl:grid-cols-4">
                <div className="relative col-span-2">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search invoice, party, product…"
                    className="erp-input !h-8 !pl-9 text-xs sm:!h-auto sm:text-sm"
                  />
                </div>
                <select
                  value={transactionType}
                  onChange={(event) => setTransactionType(event.target.value)}
                  className="erp-select !h-8 text-xs sm:!h-auto sm:text-sm"
                >
                  <option value="">All types</option>
                  {allowedTypes.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
                <select
                  value={settlementFilter}
                  onChange={(event) => setSettlementFilter(event.target.value)}
                  className="erp-select !h-8 text-xs sm:!h-auto sm:text-sm"
                >
                  <option value="">All statuses</option>
                  {['Paid', 'Partially Paid', 'Unpaid', 'Draft', 'Cancelled'].map((status) => (
                    <option key={status}>{status}</option>
                  ))}
                </select>
              </div>
            </section>
          )}

          {(tab === 'Sales' || tab === 'Purchases' || tab === 'Overview') && (
            <section className="erp-card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 p-3.5 dark:border-slate-800 sm:p-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {tab === 'Sales'
                      ? 'Sales transactions'
                      : tab === 'Purchases'
                        ? 'Purchase transactions'
                        : 'Period transactions'}
                  </h2>
                  <p className="hidden text-xs text-slate-500 dark:text-slate-400 sm:block">
                    {tab === 'Overview'
                      ? 'Latest posted and non-posted activity within the selected period.'
                      : 'Select a record in Sales History or Purchase History to inspect invoice lines.'}
                  </p>
                </div>
                <StatusBadge tone="neutral">{listingOrders.length} records</StatusBadge>
              </div>

              {/* Mobile Transactions List */}
              <div className="divide-y divide-[var(--erp-border)] md:hidden print:hidden">
                {listingOrders.length === 0 ? (
                  <div className="p-4">
                    <EmptyState title="No transactions match this period and filter" />
                  </div>
                ) : (
                  listingOrders.slice(0, tab === 'Overview' ? 8 : 200).map((order) => {
                    const settlement = report.invoiceRows.find((row) => row.order.id === order.id);
                    const party =
                      customers.find((c) => c.customerId === order.customerId)?.companyName ??
                      `Account #${order.customerId ?? '—'}`;
                    const statusLabel = settlement?.settlement ?? order.status ?? 'Posted';
                    const outstanding = settlement?.outstanding ?? 0;
                    const qty = (order.items ?? []).reduce((s, item) => s + (Number(item.quantity) || 0), 0);
                    return (
                      <div key={order.id} className="space-y-1.5 px-3.5 py-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">{party}</p>
                            <p className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                              <span className="font-mono font-medium">{rowTitle(order)}</span> · {order.orderType} ·{' '}
                              {formatDisplayDate(order.recordDate, dateFormat)}
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-slate-100">
                              {formatNaira(order.totalAmount)}
                            </p>
                            <StatusBadge tone={settlementTone(statusLabel)}>{statusLabel}</StatusBadge>
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                          <span>
                            {order.items?.length ?? 0} lines · {qty.toLocaleString()} qty
                          </span>
                          {outstanding > 0 && (
                            <span className="font-mono font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                              Due {formatNaira(outstanding)}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Desktop Table */}
              <div className="hidden overflow-x-auto md:block print:block">
                <table className="erp-table min-w-[760px]">
                  <thead>
                    <tr>
                      <th>Date / invoice</th>
                      <th>Type</th>
                      <th>Party</th>
                      <th className="text-right">Lines / qty</th>
                      <th className="text-right">Invoice total</th>
                      <th>Settlement</th>
                      <th className="text-right">Outstanding</th>
                    </tr>
                  </thead>
                  <tbody>
                    {listingOrders.slice(0, tab === 'Overview' ? 8 : 200).map((order) => {
                      const settlement = report.invoiceRows.find((row) => row.order.id === order.id);
                      const party =
                        customers.find((c) => c.customerId === order.customerId)?.companyName ??
                        `Account #${order.customerId ?? '—'}`;
                      const statusLabel = settlement?.settlement ?? order.status ?? 'Posted';
                      return (
                        <tr key={order.id}>
                          <td className="whitespace-nowrap">
                            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                              {rowTitle(order)}
                            </span>
                            <span className="block text-xs tabular-nums text-slate-500 dark:text-slate-400">
                              {formatDisplayDate(order.recordDate, dateFormat)}
                            </span>
                          </td>
                          <td className="text-slate-700 dark:text-slate-300">{order.orderType}</td>
                          <td className="font-medium text-slate-900 dark:text-slate-100">{party}</td>
                          <td className="text-right tabular-nums text-slate-600 dark:text-slate-300">
                            {order.items?.length ?? 0} /{' '}
                            {(order.items ?? []).reduce((s, item) => s + (Number(item.quantity) || 0), 0).toLocaleString()}
                          </td>
                          <td className="text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                            {formatNaira(order.totalAmount)}
                          </td>
                          <td>
                            <StatusBadge tone={settlementTone(statusLabel)}>{statusLabel}</StatusBadge>
                          </td>
                          <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {formatNaira(settlement?.outstanding ?? 0)}
                          </td>
                        </tr>
                      );
                    })}
                    {listingOrders.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-4 py-6">
                          <EmptyState title="No transactions match this period and filter" />
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {tab === 'Overview' && filteredOrders.length > 8 && (
                <p className="border-t border-slate-200 px-4 py-2.5 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  Showing the latest 8 of {filteredOrders.length}. Open Sales or Purchases to inspect the full list.
                </p>
              )}
            </section>
          )}

          {tab === 'Products' && (
            <div className="grid gap-4 xl:grid-cols-2">
              {(['customer', 'supplier'] as const)
                .filter((side) => (side === 'customer' ? canSales : canPurchases))
                .map((side) => {
                  const rows = filteredProducts.filter((row) => row.side === side);
                  return (
                    <section key={side} className="erp-card overflow-hidden">
                      <div className="border-b border-slate-200 p-3.5 dark:border-slate-800 sm:p-4">
                        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {side === 'customer' ? 'Sales by product' : 'Purchases by product'}
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Products ranked by net line value; returns reduce the value and quantity.
                        </p>
                      </div>
                      {/* Mobile Product List */}
                      <div className="divide-y divide-[var(--erp-border)] md:hidden print:hidden">
                        {rows.length === 0 ? (
                          <div className="p-4">
                            <EmptyState title="No product lines in this period" />
                          </div>
                        ) : (
                          rows.slice(0, 100).map((row) => (
                            <div key={row.key} className="space-y-1 px-3.5 py-2.5">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                                    {row.productName}
                                  </p>
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{row.category}</p>
                                </div>
                                <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-slate-100">
                                  {formatNaira(row.netValue)}
                                </span>
                              </div>
                              <div className="flex items-center justify-between text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                                <span>Qty {row.quantity.toLocaleString()}</span>
                                <span>Avg {formatNaira(row.averageUnitPrice)}</span>
                                {row.discount > 0 && <span>Disc {formatNaira(row.discount)}</span>}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                      {/* Desktop Table */}
                      <div className="hidden overflow-x-auto md:block print:block">
                        <table className="erp-table min-w-[540px]">
                          <thead>
                            <tr>
                              <th>Product / category</th>
                              <th className="text-right">Qty net</th>
                              <th className="text-right">Net value</th>
                              <th className="text-right">Discounts</th>
                              <th className="text-right">Avg unit</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rows.slice(0, 100).map((row) => (
                              <tr key={row.key}>
                                <td>
                                  <p className="font-medium text-slate-900 dark:text-slate-100">{row.productName}</p>
                                  <p className="text-xs text-slate-500 dark:text-slate-400">{row.category}</p>
                                </td>
                                <td className="text-right tabular-nums text-slate-700 dark:text-slate-300">
                                  {row.quantity.toLocaleString()}
                                </td>
                                <td className="text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                                  {formatNaira(row.netValue)}
                                </td>
                                <td className="text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                                  {formatNaira(row.discount)}
                                </td>
                                <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                  {formatNaira(row.averageUnitPrice)}
                                </td>
                              </tr>
                            ))}
                            {rows.length === 0 && (
                              <tr>
                                <td colSpan={5} className="px-4 py-6">
                                  <EmptyState title="No product lines in this period" />
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  );
                })}
            </div>
          )}

          {tab === 'Accounts' && (
            <section className="erp-card overflow-hidden">
              <div className="border-b border-slate-200 p-3.5 dark:border-slate-800 sm:p-4">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Customer &amp; supplier performance
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Ranked by net transaction value, after returns. Balances are shown in the Payments &amp; balances tab.
                </p>
              </div>
              {/* Mobile Accounts List */}
              <div className="divide-y divide-[var(--erp-border)] md:hidden print:hidden">
                {filteredParties.filter((row) => (row.side === 'customer' ? canSales : canPurchases)).length === 0 ? (
                  <div className="p-4">
                    <EmptyState title="No account activity in this period" />
                  </div>
                ) : (
                  filteredParties
                    .filter((row) => (row.side === 'customer' ? canSales : canPurchases))
                    .map((row) => (
                      <div key={`${row.side}-${row.customerId}`} className="space-y-1 px-3.5 py-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {row.partyName}
                            </span>
                            <StatusBadge tone={row.side === 'customer' ? 'info' : 'warning'}>
                              {row.side === 'customer' ? 'Customer' : 'Supplier'}
                            </StatusBadge>
                          </div>
                          <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-slate-100">
                            {formatNaira(row.netValue)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                          <span>
                            {row.transactions} tx · {row.returns} returns
                          </span>
                          <span>Avg {formatNaira(row.averageOrderValue)}</span>
                        </div>
                      </div>
                    ))
                )}
              </div>
              {/* Desktop Table */}
              <div className="hidden overflow-x-auto md:block print:block">
                <table className="erp-table min-w-[660px]">
                  <thead>
                    <tr>
                      <th>Account</th>
                      <th>Side</th>
                      <th className="text-right">Transactions</th>
                      <th className="text-right">Returns</th>
                      <th className="text-right">Net value</th>
                      <th className="text-right">Avg transaction</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredParties
                      .filter((row) => (row.side === 'customer' ? canSales : canPurchases))
                      .map((row) => (
                        <tr key={`${row.side}-${row.customerId}`}>
                          <td className="font-semibold text-slate-900 dark:text-slate-100">{row.partyName}</td>
                          <td>
                            <StatusBadge tone={row.side === 'customer' ? 'info' : 'warning'}>
                              {row.side === 'customer' ? 'Customer' : 'Supplier'}
                            </StatusBadge>
                          </td>
                          <td className="text-right tabular-nums text-slate-700 dark:text-slate-300">
                            {row.transactions}
                          </td>
                          <td className="text-right tabular-nums text-slate-700 dark:text-slate-300">{row.returns}</td>
                          <td className="text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                            {formatNaira(row.netValue)}
                          </td>
                          <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {formatNaira(row.averageOrderValue)}
                          </td>
                        </tr>
                      ))}
                    {filteredParties.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-6">
                          <EmptyState title="No account activity in this period" />
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {tab === 'Payments & balances' && canFinance && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
                <StatCard
                  label="Receivables"
                  value={formatNaira(currentMetrics!.receivables)}
                  subtext={`Past due: ${formatNaira(currentMetrics!.overdueReceivables)}`}
                  tone="sky"
                  icon={Wallet}
                />
                <StatCard
                  label="Payables"
                  value={formatNaira(currentMetrics!.payables)}
                  subtext={`Past due: ${formatNaira(currentMetrics!.overduePayables)}`}
                  tone="amber"
                  icon={Wallet}
                />
                <StatCard
                  label="Customer receipts"
                  value={formatNaira(currentMetrics!.receipts)}
                  subtext={`Refunds recorded: ${formatNaira(currentMetrics!.refunds)}`}
                  tone="emerald"
                  icon={TrendingUp}
                />
                <StatCard
                  label="Payments to suppliers"
                  value={formatNaira(currentMetrics!.supplierPayments)}
                  subtext={`${currentMetrics!.paymentCount} total payment records in range`}
                  tone="rose"
                  icon={TrendingDown}
                />
              </div>

              <section className="erp-card overflow-hidden">
                <div className="border-b border-slate-200 p-3.5 dark:border-slate-800 sm:p-4">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Outstanding invoices and aging
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Invoice balances as of {formatDisplayDate(toDate, dateFormat)}. Past-due days use the invoice due date, or invoice date when no due date is recorded.
                  </p>
                </div>
                {/* Mobile Open Invoices List */}
                <div className="divide-y divide-[var(--erp-border)] md:hidden print:hidden">
                  {report.invoiceRows.length === 0 ? (
                    <div className="p-4">
                      <EmptyState title="No open invoice balances as of the selected end date" />
                    </div>
                  ) : (
                    report.invoiceRows
                      .filter(
                        (row) =>
                          (row.partySide === 'customer' ? canSales : canPurchases) &&
                          (!partyId || String(row.order.customerId ?? '') === partyId)
                      )
                      .slice(0, 300)
                      .map((row) => (
                        <div key={row.order.id} className="space-y-1 px-3.5 py-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                                {row.partyName}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                <span className="font-mono font-medium">{rowTitle(row.order)}</span> ·{' '}
                                {row.partySide === 'customer' ? 'Customer' : 'Supplier'}
                              </p>
                            </div>
                            <div className="shrink-0 text-right font-mono tabular-nums">
                              <p className="text-xs font-bold text-slate-900 dark:text-slate-100">
                                {formatNaira(row.outstanding)}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                of {formatNaira(row.amount)}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center justify-between text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                            <span>Due {formatDisplayDate(row.order.dueDate || row.order.recordDate, dateFormat)}</span>
                            <span
                              className={`font-semibold ${
                                row.daysOverdue
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {row.daysOverdue ? `${row.daysOverdue}d overdue` : 'Current'}
                            </span>
                          </div>
                        </div>
                      ))
                  )}
                </div>
                {/* Desktop Table */}
                <div className="hidden overflow-x-auto md:block print:block">
                  <table className="erp-table min-w-[740px]">
                    <thead>
                      <tr>
                        <th>Invoice / party</th>
                        <th>Side</th>
                        <th>Invoice date / due</th>
                        <th className="text-right">Total</th>
                        <th className="text-right">Outstanding</th>
                        <th className="text-right">Days past due</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.invoiceRows
                        .filter(
                          (row) =>
                            (row.partySide === 'customer' ? canSales : canPurchases) &&
                            (!partyId || String(row.order.customerId ?? '') === partyId)
                        )
                        .slice(0, 300)
                        .map((row) => (
                          <tr key={row.order.id}>
                            <td>
                              <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                {rowTitle(row.order)}
                              </p>
                              <p className="text-xs text-slate-500 dark:text-slate-400">{row.partyName}</p>
                            </td>
                            <td>
                              <StatusBadge tone={row.partySide === 'customer' ? 'info' : 'warning'}>
                                {row.partySide === 'customer' ? 'Customer' : 'Supplier'}
                              </StatusBadge>
                            </td>
                            <td className="tabular-nums text-slate-700 dark:text-slate-300">
                              {formatDisplayDate(row.order.recordDate, dateFormat)}
                              <span className="block text-xs text-slate-500 dark:text-slate-400">
                                Due {formatDisplayDate(row.order.dueDate || row.order.recordDate, dateFormat)}
                              </span>
                            </td>
                            <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {formatNaira(row.amount)}
                            </td>
                            <td className="text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                              {formatNaira(row.outstanding)}
                            </td>
                            <td
                              className={`text-right font-mono font-semibold tabular-nums ${
                                row.daysOverdue
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {row.daysOverdue || '—'}
                            </td>
                          </tr>
                        ))}
                      {report.invoiceRows.length === 0 && (
                        <tr>
                          <td colSpan={6} className="px-4 py-6">
                            <EmptyState title="No open invoice balances as of the selected end date" />
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <p className="border-t border-slate-200 px-4 py-2 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  Showing up to 300 open invoices; workbook export includes all open invoices.
                </p>
              </section>
            </div>
          )}

          <p className="text-xs text-slate-500 dark:text-slate-400">
            Report values use recorded order totals and payment allocations. Net sales/purchases include “Other” transactions assigned to the matching party side and subtract returns. No inventory cost or gross-profit estimate is inferred from this data.
          </p>
        </>
      )}

      {!report && (
        <section className="erp-banner-error">
          Please choose a valid date range with the start date on or before the end date.
        </section>
      )}

      <div className="hidden print:block">
        <p className="text-xs text-slate-500">
          Generated {formatDisplayDate(today, dateFormat)} · Period {fromDate} to {toDate}
        </p>
      </div>
    </div>
  );
}
