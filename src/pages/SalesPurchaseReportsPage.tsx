import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { FileSpreadsheet, Printer, Search, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import * as XLSX from 'xlsx';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { formatDisplayDate, formatNaira } from '../utils/farmCalculations';
import { buildSalesPurchaseReport, type ReportSide, type SalesPurchaseReport } from '../utils/salesPurchaseReporting';
import type { Order } from '../types/farm';

type ReportTab = 'Overview' | 'Sales' | 'Purchases' | 'Products' | 'Accounts' | 'Payments & balances';
const TABS: ReportTab[] = ['Overview', 'Sales', 'Purchases', 'Products', 'Accounts', 'Payments & balances'];
const localISODate = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const moneyAxis = (value: number) => value >= 1_000_000 ? `₦${(value / 1_000_000).toFixed(1)}m` : value >= 1_000 ? `₦${(value / 1_000).toFixed(0)}k` : `₦${value}`;
const txSide = (order: Order): ReportSide => order.partyType ?? (order.orderType === 'Purchase' ? 'supplier' : 'customer');
const rowTitle = (order: Order) => order.invoiceId || `#${order.purchaseId}`;

function MetricCard({ title, value, note, accent = 'emerald', icon: Icon }: { title: string; value: string; note: string; accent?: 'emerald' | 'blue' | 'amber' | 'rose'; icon: typeof TrendingUp }) {
  const tones = { emerald: 'bg-emerald-50 text-emerald-700', blue: 'bg-blue-50 text-blue-700', amber: 'bg-amber-50 text-amber-700', rose: 'bg-rose-50 text-rose-700' };
  return <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"><div className="flex items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</p><p className="mt-2 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">{value}</p></div><span className={`rounded-xl p-2.5 ${tones[accent]}`}><Icon className="h-5 w-5" /></span></div><p className="mt-2 text-xs text-slate-500">{note}</p></div>;
}

function EmptyState({ children }: { children: string }) { return <div className="p-10 text-center text-sm text-slate-500">{children}</div>; }

export function SalesPurchaseReportsPage() {
  const { hasPerm } = useAuth();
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
      ? partyId ? recentPayments.filter((payment) => String(payment.customerId ?? '') === partyId) : recentPayments
      : [];
    const builtReport = buildSalesPurchaseReport({ fromDate, toDate, orders: allowedOrders, payments: scopedPayments, customers });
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
        receipts: 0, refunds: 0, supplierPayments: 0, paymentCount: 0,
        receivables: 0, payables: 0, overdueReceivables: 0, overduePayables: 0,
        paidInvoiceCount: 0, partialInvoiceCount: 0, unpaidInvoiceCount: 0,
      },
    };
  }, [recentOrders, recentPayments, customers, fromDate, toDate, canSales, canPurchases, canFinance, partyId]);

  const filteredOrders = useMemo(() => {
    if (!report) return [];
    return report.periodOrders.filter((order) => {
      const side = txSide(order);
      if ((side === 'customer' && !canSales) || (side === 'supplier' && !canPurchases)) return false;
      if (transactionType && order.orderType !== transactionType) return false;
      if (canFinance && settlementFilter) {
        const row = report.invoiceRows.find((candidate) => candidate.order.id === order.id);
        const status = row?.settlement ?? (order.status === 'Draft' ? 'Draft' : order.status === 'Cancelled' ? 'Cancelled' : 'Paid');
        if (status !== settlementFilter) return false;
      }
      if (search) {
        const party = customers.find((customer) => customer.customerId === order.customerId)?.companyName ?? '';
        const haystack = `${order.invoiceId} ${order.purchaseId} ${order.orderType} ${party} ${order.notes} ${(order.items ?? []).map((item) => `${item.productName} ${item.category}`).join(' ')}`.toLowerCase();
        if (!haystack.includes(search.toLowerCase())) return false;
      }
      return true;
    }).sort((a, b) => b.recordDate.localeCompare(a.recordDate) || b.purchaseId - a.purchaseId);
  }, [report, partyId, transactionType, settlementFilter, search, customers, canSales, canPurchases, canFinance]);

  const filteredProducts = report?.products ?? [];
  const filteredParties = report?.parties ?? [];
  const visibleTabs = TABS.filter((item) => item !== 'Sales' || canSales).filter((item) => item !== 'Purchases' || canPurchases).filter((item) => item !== 'Payments & balances' || canFinance);

  function setPreset(preset: 'today' | 'month' | 'lastMonth' | '30days' | 'year') {
    const end = new Date();
    const endISO = localISODate(end);
    if (preset === 'today') { setFromDate(endISO); setToDate(endISO); }
    else if (preset === 'month') { setFromDate(`${endISO.slice(0, 7)}-01`); setToDate(endISO); }
    else if (preset === 'lastMonth') { const first = new Date(end.getFullYear(), end.getMonth() - 1, 1); const last = new Date(end.getFullYear(), end.getMonth(), 0); setFromDate(localISODate(first)); setToDate(localISODate(last)); }
    else if (preset === '30days') { const start = new Date(end); start.setDate(start.getDate() - 29); setFromDate(localISODate(start)); setToDate(endISO); }
    else { setFromDate(`${endISO.slice(0, 4)}-01-01`); setToDate(endISO); }
  }

  function exportWorkbook() {
    if (!report) return;
    const toRow = (order: Order) => {
      const side = txSide(order);
      const settlement = report.invoiceRows.find((row) => row.order.id === order.id);
      return {
        Date: order.recordDate, Type: order.orderType, Side: side === 'customer' ? 'Sales / customer' : 'Purchase / supplier',
        Invoice: rowTitle(order), Party: customers.find((c) => c.customerId === order.customerId)?.companyName ?? '',
        Status: order.status ?? 'Posted', ...(canFinance ? { Settlement: settlement?.settlement ?? (order.status === 'Cancelled' ? 'Cancelled' : order.status === 'Draft' ? 'Draft' : 'Paid') } : {}),
        Items: (order.items ?? []).reduce((sum, item) => sum + (Number(item.quantity) || 0), 0), Total: order.totalAmount,
        ...(canFinance ? { Paid: settlement?.paid ?? 0, Outstanding: settlement?.outstanding ?? 0 } : {}), Due: order.dueDate ?? '', Notes: order.notes ?? '',
      };
    };
    const workbook = XLSX.utils.book_new();
    const summary = [
      { Metric: 'Period', Value: `${fromDate} to ${toDate}` },
      { Metric: 'Gross sales', Value: report.metrics.grossSales }, { Metric: 'Sales returns', Value: report.metrics.salesReturns }, { Metric: 'Other customer charges', Value: report.metrics.otherCustomerCharges }, { Metric: 'Net sales', Value: report.metrics.netSales },
      { Metric: 'Gross purchases', Value: report.metrics.grossPurchases }, { Metric: 'Purchase returns', Value: report.metrics.purchaseReturns }, { Metric: 'Other supplier charges', Value: report.metrics.otherSupplierCharges }, { Metric: 'Net purchases', Value: report.metrics.netPurchases },
      { Metric: 'Transactions', Value: report.periodOrders.length }, { Metric: 'Recorded discounts', Value: report.metrics.discounts },
    ];
    if (canFinance) summary.push(
      { Metric: 'Customer receipts', Value: report.metrics.receipts }, { Metric: 'Customer refunds', Value: report.metrics.refunds }, { Metric: 'Supplier payments', Value: report.metrics.supplierPayments },
      { Metric: 'Receivables as of end date', Value: report.metrics.receivables }, { Metric: 'Payables as of end date', Value: report.metrics.payables }, { Metric: 'Overdue receivables', Value: report.metrics.overdueReceivables }, { Metric: 'Overdue payables', Value: report.metrics.overduePayables },
    );
    const addSheet = (name: string, rows: object[]) => XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), name);
    addSheet('Summary', summary);
    addSheet('Transactions', report.periodOrders.map(toRow));
    addSheet('Products', report.products.map(({ productName, category, side, quantity, netValue, discount, transactions, averageUnitPrice }) => ({ Product: productName, Category: category, Side: side, Quantity: quantity, 'Net line value': netValue, Discounts: discount, 'Line count': transactions, 'Average unit price': averageUnitPrice })));
    addSheet('Accounts', report.parties.map(({ partyName, side, transactions, returns, netValue, averageOrderValue }) => ({ Party: partyName, Side: side, Transactions: transactions, Returns: returns, 'Net value': netValue, 'Average transaction': averageOrderValue })));
    if (canFinance) {
      addSheet('Payments', report.channels.map(({ channel, receipts, supplierPayments, netCash, paymentCount }) => ({ Channel: channel, Receipts: receipts, 'Supplier payments': supplierPayments, 'Net cash movement': netCash, 'Payment count': paymentCount })));
      addSheet('Open invoices', report.invoiceRows.map(({ order, partySide, partyName, paid, outstanding, daysOverdue }) => ({ Invoice: rowTitle(order), Date: order.recordDate, Due: order.dueDate || order.recordDate, Side: partySide, Party: partyName, Total: order.totalAmount, Paid: paid, Outstanding: outstanding, 'Days overdue': daysOverdue })));
    }
    XLSX.writeFile(workbook, `Sales-Purchase-Report_${fromDate}_${toDate}.xlsx`);
  }

  const currentMetrics = report?.metrics;
  const productBars = (report?.products ?? []).filter((row) => (row.side === 'customer' ? canSales : canPurchases)).slice(0, 8).map((row) => ({ name: row.productName.length > 20 ? `${row.productName.slice(0, 18)}…` : row.productName, side: row.side, value: Math.abs(row.netValue) }));
  const showFilters = tab === 'Sales' || tab === 'Purchases' || tab === 'Products' || tab === 'Accounts';
  const allowedTypes = tab === 'Sales' ? ['Sale', 'Return', 'Other'] : tab === 'Purchases' ? ['Purchase', 'Return', 'Other'] : ['Sale', 'Purchase', 'Return', 'Other'];
  const listingSide = tab === 'Sales' ? 'customer' : tab === 'Purchases' ? 'supplier' : null;

  return <div className="space-y-5 pb-8">
    <header className="flex flex-col gap-4 rounded-2xl bg-gradient-to-r from-emerald-900 via-emerald-800 to-teal-800 p-5 text-white shadow-sm sm:flex-row sm:items-end sm:justify-between sm:p-7">
      <div><p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-200">Management reporting</p><h1 className="mt-1 text-2xl font-bold sm:text-3xl">Sales &amp; Purchase Reports</h1><p className="mt-2 max-w-2xl text-sm text-emerald-100">A period-based view of trading activity, product and account performance, collections, supplier payments, and open invoices.</p></div>
      <div className="flex flex-wrap gap-2"><button type="button" onClick={exportWorkbook} disabled={!report} className="inline-flex items-center gap-2 rounded-lg bg-white px-3.5 py-2.5 text-sm font-semibold text-emerald-900 shadow-sm hover:bg-emerald-50 disabled:opacity-50"><FileSpreadsheet className="h-4 w-4" />Export workbook</button><button type="button" onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-lg border border-white/30 px-3.5 py-2.5 text-sm font-semibold text-white hover:bg-white/10"><Printer className="h-4 w-4" />Print</button></div>
    </header>

    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold text-slate-900">Reporting period</h2><p className="text-xs text-slate-500">Sales and purchase activity uses transaction date. Balances and aging are as of the end date.</p></div><div className="flex flex-wrap gap-1.5">{([['today', 'Today'], ['month', 'This month'], ['lastMonth', 'Last month'], ['30days', 'Last 30 days'], ['year', 'Year to date']] as const).map(([key, label]) => <button key={key} type="button" onClick={() => setPreset(key)} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800">{label}</button>)}</div></div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><label className="text-xs font-medium text-slate-500">From<FormattedDateInput value={fromDate} onChange={setFromDate} dateFormat={dateFormat} aria-label="Report start date" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800" /></label><label className="text-xs font-medium text-slate-500">To<FormattedDateInput value={toDate} onChange={setToDate} dateFormat={dateFormat} aria-label="Report end date" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800" /></label><label className="text-xs font-medium text-slate-500">Party / account<select value={partyId} onChange={(event) => setPartyId(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800"><option value="">All accounts</option>{customers.filter((c) => !c.partyType || c.partyType === 'both' || (c.partyType === 'customer' && canSales) || (c.partyType === 'supplier' && canPurchases)).map((customer) => <option key={customer.customerId} value={customer.customerId}>{customer.companyName}</option>)}</select></label><div className="flex items-end text-xs text-slate-500">{loading ? 'Refreshing records…' : `${report?.periodOrders.length ?? 0} posted transaction${report?.periodOrders.length === 1 ? '' : 's'} in this period`}{!fullHistoryLoaded && <button type="button" onClick={() => void loadFullHistory()} className="ml-2 font-semibold text-emerald-700 underline">Load full history</button>}</div></div>
      {fromDate && toDate && fromDate > toDate && <p className="mt-2 text-xs font-medium text-rose-600">Start date must be on or before the end date.</p>}
    </section>

    {report && <>
      <nav className="no-print flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm" aria-label="Sales and purchase report views">{visibleTabs.map((name) => <button key={name} type="button" onClick={() => setTab(name)} className={`whitespace-nowrap rounded-lg px-3.5 py-2 text-sm font-semibold transition ${tab === name ? 'bg-emerald-800 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'}`}>{name}</button>)}</nav>

      {tab === 'Overview' && <>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {canSales && <MetricCard title="Net sales" value={formatNaira(currentMetrics!.netSales)} note={`${formatNaira(currentMetrics!.grossSales)} gross · ${formatNaira(currentMetrics!.salesReturns)} returns`} accent="emerald" icon={TrendingUp} />}
          {canPurchases && <MetricCard title="Net purchases" value={formatNaira(currentMetrics!.netPurchases)} note={`${formatNaira(currentMetrics!.grossPurchases)} gross · ${formatNaira(currentMetrics!.purchaseReturns)} returns`} accent="amber" icon={TrendingDown} />}
          {canFinance && <MetricCard title="Customer receipts" value={formatNaira(currentMetrics!.receipts)} note={`${formatNaira(currentMetrics!.refunds)} refunds · ${currentMetrics!.paymentCount} payment entries`} accent="blue" icon={Wallet} />}
          {canFinance && <MetricCard title="Open balances" value={formatNaira(currentMetrics!.receivables + currentMetrics!.payables)} note={`${formatNaira(currentMetrics!.receivables)} receivable · ${formatNaira(currentMetrics!.payables)} payable`} accent="rose" icon={Wallet} />}
          {canSales && <MetricCard title="Sales invoices" value={currentMetrics!.salesCount.toLocaleString()} note={`${currentMetrics!.saleQuantity.toLocaleString()} net units · ${formatNaira(currentMetrics!.averageSale)} avg sale`} accent="blue" icon={TrendingUp} />}
          {canPurchases && <MetricCard title="Purchase invoices" value={currentMetrics!.purchaseCount.toLocaleString()} note={`${currentMetrics!.purchaseQuantity.toLocaleString()} net units · ${formatNaira(currentMetrics!.averagePurchase)} avg purchase`} accent="amber" icon={TrendingDown} />}
          <MetricCard title="Recorded discounts" value={formatNaira(currentMetrics!.discounts)} note="Sum of discounts stored on transaction line items" accent="rose" icon={TrendingDown} />
          {canFinance && <MetricCard title="Past due" value={formatNaira(currentMetrics!.overdueReceivables + currentMetrics!.overduePayables)} note={`${formatNaira(currentMetrics!.overdueReceivables)} customer · ${formatNaira(currentMetrics!.overduePayables)} supplier`} accent="amber" icon={Wallet} />}
        </div>
        <div className="grid gap-4 xl:grid-cols-5">
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm xl:col-span-3"><div className="mb-3"><h2 className="font-semibold text-slate-900">Trading trend</h2><p className="text-xs text-slate-500">Sales and purchase totals are net of returns; customer-side and supplier-side “Other” orders are included.</p></div>{report.trend.length ? <div className="h-72"><ResponsiveContainer width="100%" height="100%"><LineChart data={report.trend} margin={{ top: 8, right: 12, bottom: 4, left: 4 }}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="date" tick={{ fontSize: 11 }} /><YAxis tickFormatter={moneyAxis} tick={{ fontSize: 11 }} width={72} /><Tooltip formatter={(value) => formatNaira(Number(value))} /><Legend /><Line type="monotone" dataKey="sales" name="Net sales" stroke="#047857" strokeWidth={2.5} dot={false} /><Line type="monotone" dataKey="purchases" name="Net purchases" stroke="#d97706" strokeWidth={2.5} dot={false} /></LineChart></ResponsiveContainer></div> : <EmptyState>No transactions in this period.</EmptyState>}</section>
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm xl:col-span-2"><div className="mb-3"><h2 className="font-semibold text-slate-900">Top products by net line value</h2><p className="text-xs text-slate-500">Line totals net of return quantities and values.</p></div>{productBars.length ? <div className="h-72"><ResponsiveContainer width="100%" height="100%"><BarChart data={productBars} layout="vertical" margin={{ left: 2, right: 12, top: 5, bottom: 5 }}><CartesianGrid strokeDasharray="3 3" horizontal={false} /><XAxis type="number" tickFormatter={moneyAxis} tick={{ fontSize: 10 }} /><YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 10 }} /><Tooltip formatter={(value) => formatNaira(Number(value))} /><Bar dataKey="value" name="Net line value" fill="#0f766e" radius={[0, 5, 5, 0]} /></BarChart></ResponsiveContainer></div> : <EmptyState>No product line data.</EmptyState>}</section>
        </div>
        <div className={`grid gap-4 lg:grid-cols-3 ${canFinance ? '' : 'hidden'}`}>
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><h2 className="font-semibold text-slate-900">Invoice settlement · as of {formatDisplayDate(toDate, dateFormat)}</h2><div className="mt-4 grid grid-cols-3 gap-2 text-center">{[['Paid', currentMetrics!.paidInvoiceCount, 'text-emerald-700'], ['Partial', currentMetrics!.partialInvoiceCount, 'text-amber-700'], ['Unpaid', currentMetrics!.unpaidInvoiceCount, 'text-rose-700']].map(([label, value, color]) => <div key={String(label)} className="rounded-xl bg-slate-50 p-3"><p className={`text-2xl font-bold ${color}`}>{Number(value).toLocaleString()}</p><p className="mt-1 text-xs text-slate-500">{label}</p></div>)}</div><p className="mt-3 text-xs text-slate-500">Settlement counts reflect posted sales and purchase invoices dated on or before the selected end date.</p></section>
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-2"><h2 className="font-semibold text-slate-900">Cash movement by channel</h2><p className="text-xs text-slate-500">Based on payment entries within the selected period; excludes unclassified payment sides.</p><div className="mt-3 overflow-x-auto"><table className="w-full min-w-[440px] text-sm"><thead className="border-b text-left text-xs uppercase text-slate-500"><tr><th className="py-2">Channel</th><th className="py-2 text-right">Receipts (net)</th><th className="py-2 text-right">Supplier payments</th><th className="py-2 text-right">Net flow</th></tr></thead><tbody className="divide-y divide-slate-100">{report.channels.map((row) => <tr key={row.channel}><td className="py-2.5 font-medium">{row.channel}</td><td className="py-2.5 text-right">{formatNaira(row.receipts)}</td><td className="py-2.5 text-right">{formatNaira(row.supplierPayments)}</td><td className={`py-2.5 text-right font-semibold ${row.netCash < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{formatNaira(row.netCash)}</td></tr>)}{report.channels.length === 0 && <tr><td colSpan={4}><EmptyState>No payment records in this period.</EmptyState></td></tr>}</tbody></table></div></section>
        </div>
      </>}

      {(tab === 'Sales' || tab === 'Purchases') && <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{tab === 'Sales' ? <><MetricCard title="Gross sales" value={formatNaira(currentMetrics!.grossSales)} note={`${currentMetrics!.salesCount} sales invoices`} icon={TrendingUp} /><MetricCard title="Returns & credits" value={formatNaira(currentMetrics!.salesReturns)} note={`${report.periodOrders.filter((o) => txSide(o) === 'customer' && o.orderType === 'Return').length} return transactions`} accent="rose" icon={TrendingDown} /><MetricCard title="Other customer charges" value={formatNaira(currentMetrics!.otherCustomerCharges)} note="Customer-side ‘Other’ orders" accent="blue" icon={TrendingUp} /><MetricCard title="Net sales" value={formatNaira(currentMetrics!.netSales)} note={`Average sale ${formatNaira(currentMetrics!.averageSale)}`} accent="emerald" icon={TrendingUp} /></> : <><MetricCard title="Gross purchases" value={formatNaira(currentMetrics!.grossPurchases)} note={`${currentMetrics!.purchaseCount} purchase invoices`} accent="amber" icon={TrendingDown} /><MetricCard title="Supplier returns" value={formatNaira(currentMetrics!.purchaseReturns)} note={`${report.periodOrders.filter((o) => txSide(o) === 'supplier' && o.orderType === 'Return').length} return transactions`} accent="rose" icon={TrendingDown} /><MetricCard title="Other supplier charges" value={formatNaira(currentMetrics!.otherSupplierCharges)} note="Supplier-side ‘Other’ orders" accent="blue" icon={TrendingUp} /><MetricCard title="Net purchases" value={formatNaira(currentMetrics!.netPurchases)} note={`Average purchase ${formatNaira(currentMetrics!.averagePurchase)}`} accent="amber" icon={TrendingDown} /></>}</div>}

      {showFilters && <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4"><label className="relative sm:col-span-2"><Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search invoice, party, product, category…" className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm" /></label><select value={transactionType} onChange={(event) => setTransactionType(event.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="">All transaction types</option>{allowedTypes.map((type) => <option key={type} value={type}>{type}</option>)}</select><select value={settlementFilter} onChange={(event) => setSettlementFilter(event.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="">All settlement statuses</option>{['Paid', 'Partially Paid', 'Unpaid', 'Draft', 'Cancelled'].map((status) => <option key={status}>{status}</option>)}</select></div></section>}

      {(tab === 'Sales' || tab === 'Purchases' || tab === 'Overview') && <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 p-4"><div><h2 className="font-semibold text-slate-900">{tab === 'Sales' ? 'Sales transactions' : tab === 'Purchases' ? 'Purchase transactions' : 'Period transactions'}</h2><p className="text-xs text-slate-500">{tab === 'Overview' ? 'Latest posted and non-posted activity within the selected period.' : 'Select a record in Sales History or Purchase History to inspect invoice lines.'}</p></div><span className="text-xs text-slate-500">{filteredOrders.filter((order) => !listingSide || txSide(order) === listingSide).length} records</span></div><div className="overflow-x-auto"><table className="w-full min-w-[780px] text-left text-sm"><thead className="border-b bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-3 py-2.5">Date / invoice</th><th className="px-3 py-2.5">Type</th><th className="px-3 py-2.5">Party</th><th className="px-3 py-2.5 text-right">Lines / qty</th><th className="px-3 py-2.5 text-right">Invoice total</th><th className="px-3 py-2.5">Settlement</th><th className="px-3 py-2.5 text-right">Outstanding</th></tr></thead><tbody className="divide-y divide-slate-100">{filteredOrders.filter((order) => !listingSide || txSide(order) === listingSide).slice(0, tab === 'Overview' ? 8 : 200).map((order) => { const settlement = report.invoiceRows.find((row) => row.order.id === order.id); const party = customers.find((c) => c.customerId === order.customerId)?.companyName ?? `Account #${order.customerId ?? '—'}`; return <tr key={order.id} className="hover:bg-slate-50"><td className="whitespace-nowrap px-3 py-2.5"><span className="font-semibold text-slate-800">{rowTitle(order)}</span><span className="block text-xs text-slate-500">{formatDisplayDate(order.recordDate, dateFormat)}</span></td><td className="px-3 py-2.5">{order.orderType}</td><td className="px-3 py-2.5">{party}</td><td className="px-3 py-2.5 text-right">{order.items?.length ?? 0} / {(order.items ?? []).reduce((s, item) => s + (Number(item.quantity) || 0), 0).toLocaleString()}</td><td className="px-3 py-2.5 text-right font-semibold">{formatNaira(order.totalAmount)}</td><td className="px-3 py-2.5"><span className={`rounded-full px-2 py-1 text-xs font-medium ${settlement?.settlement === 'Paid' ? 'bg-emerald-50 text-emerald-700' : settlement?.settlement === 'Partially Paid' ? 'bg-amber-50 text-amber-800' : settlement?.settlement === 'Unpaid' ? 'bg-rose-50 text-rose-700' : order.status === 'Cancelled' ? 'bg-slate-100 text-slate-500' : 'bg-blue-50 text-blue-700'}`}>{settlement?.settlement ?? order.status ?? 'Posted'}</span></td><td className="px-3 py-2.5 text-right">{formatNaira(settlement?.outstanding ?? 0)}</td></tr>; })}{filteredOrders.filter((order) => !listingSide || txSide(order) === listingSide).length === 0 && <tr><td colSpan={7}><EmptyState>No transactions match this period and filter.</EmptyState></td></tr>}</tbody></table></div>{tab === 'Overview' && filteredOrders.length > 8 && <p className="border-t px-4 py-2 text-xs text-slate-500">Showing the latest 8 of {filteredOrders.length}. Open Sales or Purchases to inspect the full list.</p>}</section>}

      {tab === 'Products' && <div className="grid gap-4 xl:grid-cols-2">{(['customer', 'supplier'] as const).filter((side) => side === 'customer' ? canSales : canPurchases).map((side) => <section key={side} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="border-b p-4"><h2 className="font-semibold text-slate-900">{side === 'customer' ? 'Sales by product' : 'Purchases by product'}</h2><p className="text-xs text-slate-500">Products ranked by net line value; returns reduce the value and quantity.</p></div><div className="overflow-x-auto"><table className="w-full min-w-[540px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-3 py-2">Product / category</th><th className="px-3 py-2 text-right">Qty net</th><th className="px-3 py-2 text-right">Net value</th><th className="px-3 py-2 text-right">Discounts</th><th className="px-3 py-2 text-right">Avg unit</th></tr></thead><tbody className="divide-y divide-slate-100">{filteredProducts.filter((row) => row.side === side).slice(0, 100).map((row) => <tr key={row.key}><td className="px-3 py-2.5"><p className="font-medium">{row.productName}</p><p className="text-xs text-slate-500">{row.category}</p></td><td className="px-3 py-2.5 text-right">{row.quantity.toLocaleString()}</td><td className="px-3 py-2.5 text-right font-semibold">{formatNaira(row.netValue)}</td><td className="px-3 py-2.5 text-right">{formatNaira(row.discount)}</td><td className="px-3 py-2.5 text-right">{formatNaira(row.averageUnitPrice)}</td></tr>)}{filteredProducts.filter((row) => row.side === side).length === 0 && <tr><td colSpan={5}><EmptyState>No product lines in this period.</EmptyState></td></tr>}</tbody></table></div></section>)}</div>}

      {tab === 'Accounts' && <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="border-b p-4"><h2 className="font-semibold text-slate-900">Customer &amp; supplier performance</h2><p className="text-xs text-slate-500">Ranked by net transaction value, after returns. Balances are shown in the Payments &amp; balances tab.</p></div><div className="overflow-x-auto"><table className="w-full min-w-[660px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-3 py-2.5">Account</th><th className="px-3 py-2.5">Side</th><th className="px-3 py-2.5 text-right">Transactions</th><th className="px-3 py-2.5 text-right">Returns</th><th className="px-3 py-2.5 text-right">Net value</th><th className="px-3 py-2.5 text-right">Avg transaction</th></tr></thead><tbody className="divide-y divide-slate-100">{filteredParties.filter((row) => row.side === 'customer' ? canSales : canPurchases).map((row) => <tr key={`${row.side}-${row.customerId}`}><td className="px-3 py-2.5 font-semibold">{row.partyName}</td><td className="px-3 py-2.5 capitalize">{row.side === 'customer' ? 'Customer' : 'Supplier'}</td><td className="px-3 py-2.5 text-right">{row.transactions}</td><td className="px-3 py-2.5 text-right">{row.returns}</td><td className="px-3 py-2.5 text-right font-semibold">{formatNaira(row.netValue)}</td><td className="px-3 py-2.5 text-right">{formatNaira(row.averageOrderValue)}</td></tr>)}{filteredParties.length === 0 && <tr><td colSpan={6}><EmptyState>No account activity in this period.</EmptyState></td></tr>}</tbody></table></div></section>}

      {tab === 'Payments & balances' && canFinance && <div className="space-y-4"><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><MetricCard title="Receivables" value={formatNaira(currentMetrics!.receivables)} note={`Past due: ${formatNaira(currentMetrics!.overdueReceivables)}`} accent="blue" icon={Wallet} /><MetricCard title="Payables" value={formatNaira(currentMetrics!.payables)} note={`Past due: ${formatNaira(currentMetrics!.overduePayables)}`} accent="amber" icon={Wallet} /><MetricCard title="Customer receipts" value={formatNaira(currentMetrics!.receipts)} note={`Refunds recorded: ${formatNaira(currentMetrics!.refunds)}`} accent="emerald" icon={TrendingUp} /><MetricCard title="Payments to suppliers" value={formatNaira(currentMetrics!.supplierPayments)} note={`${currentMetrics!.paymentCount} total payment records in range`} accent="rose" icon={TrendingDown} /></div><section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="border-b p-4"><h2 className="font-semibold text-slate-900">Outstanding invoices and aging</h2><p className="text-xs text-slate-500">Invoice balances as of {formatDisplayDate(toDate, dateFormat)}. Past-due days use the invoice due date, or invoice date when no due date is recorded.</p></div><div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-3 py-2.5">Invoice / party</th><th className="px-3 py-2.5">Side</th><th className="px-3 py-2.5">Invoice date / due</th><th className="px-3 py-2.5 text-right">Total</th><th className="px-3 py-2.5 text-right">Outstanding</th><th className="px-3 py-2.5 text-right">Days past due</th></tr></thead><tbody className="divide-y divide-slate-100">{report.invoiceRows.filter((row) => (row.partySide === 'customer' ? canSales : canPurchases) && (!partyId || String(row.order.customerId ?? '') === partyId)).slice(0, 300).map((row) => <tr key={row.order.id}><td className="px-3 py-2.5"><p className="font-semibold">{rowTitle(row.order)}</p><p className="text-xs text-slate-500">{row.partyName}</p></td><td className="px-3 py-2.5 capitalize">{row.partySide}</td><td className="px-3 py-2.5">{formatDisplayDate(row.order.recordDate, dateFormat)}<span className="block text-xs text-slate-500">Due {formatDisplayDate(row.order.dueDate || row.order.recordDate, dateFormat)}</span></td><td className="px-3 py-2.5 text-right">{formatNaira(row.amount)}</td><td className="px-3 py-2.5 text-right font-semibold">{formatNaira(row.outstanding)}</td><td className={`px-3 py-2.5 text-right font-semibold ${row.daysOverdue ? 'text-rose-700' : 'text-emerald-700'}`}>{row.daysOverdue || '—'}</td></tr>)}{report.invoiceRows.length === 0 && <tr><td colSpan={6}><EmptyState>No open invoice balances as of the selected end date.</EmptyState></td></tr>}</tbody></table></div><p className="border-t px-4 py-2 text-xs text-slate-500">Showing up to 300 open invoices; workbook export includes all open invoices.</p></section></div>}

      <p className="text-xs text-slate-400">Report values use recorded order totals and payment allocations. Net sales/purchases include “Other” transactions assigned to the matching party side and subtract returns. No inventory cost or gross-profit estimate is inferred from this data.</p>
    </>}
    {!report && <section className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-700">Please choose a valid date range with the start date on or before the end date.</section>}
    <div className="hidden print:block"><p className="text-xs text-slate-500">Generated {formatDisplayDate(today, dateFormat)} · Period {fromDate} to {toDate}</p></div>
  </div>;
}
