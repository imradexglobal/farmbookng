import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Pencil, Plus, Search, Trash2, TrendingDown, TrendingUp, Wallet, X } from 'lucide-react';
import * as XLSX from 'xlsx';
import { useAuth } from '../contexts/AuthContext';
import { useDialog } from '../contexts/DialogContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { PageHeader } from '../components/ui/PageHeader';
import { StatCard } from '../components/ui/StatCard';
import { StatusBadge } from '../components/ui/StatusBadge';
import { deleteExpense, getAllExpenses, saveExpense } from '../services/firestoreService';
import type { FarmExpense } from '../types/farm';
import { computeBatchMetrics, formatDisplayDate, formatNaira } from '../utils/farmCalculations';
import { reconcileFeedLots } from '../utils/feedStockReconciliation';
import { FinanceInsights } from '../features/finance/FinanceInsights';
import { userFriendlyError } from '../utils/userFriendlyError';

export function FinancePage() {
  const { profile, hasPerm } = useAuth();
  const { confirm } = useDialog();
  const {
    summaries,
    batches,
    customers,
    recentOrders,
    recentRecords,
    recentPayments,
    farmConfig,
    fullHistoryLoaded,
    loading,
    loadFullHistory,
    refreshSummariesAndRecent,
  } = useFarmData();
  const reconciledFeedLots = useMemo(
    () => reconcileFeedLots(recentOrders, recentRecords, summaries?.feedLots),
    [recentOrders, recentRecords, summaries?.feedLots]
  );

  const canCreateExpense = hasPerm('can_create_expense');
  const canEditExpense = hasPerm('can_edit_expense');
  const canDeleteExpense = hasPerm('can_delete_expense');
  const dateFormat = farmConfig?.settings.dateFormat ?? 'YYYY-MM-DD';

  const expenseCategories = useMemo(
    () => (farmConfig?.sections.expenseCategories ?? []).filter((c) => c.active).map((c) => c.name),
    [farmConfig]
  );
  const paymentMethods = useMemo(
    () => (farmConfig?.sections.paymentMethods ?? []).filter((m) => m.active).map((m) => m.name),
    [farmConfig]
  );

  const [expenses, setExpenses] = useState<FarmExpense[]>([]);
  const [expenseDate, setExpenseDate] = useState(new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState('Utilities & Fuel');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState(0);
  const [paymentChannel, setPaymentChannel] = useState('Bank');
  const [batchId, setBatchId] = useState('');
  const [expenseSearch, setExpenseSearch] = useState('');
  const [expenseFilterCategory, setExpenseFilterCategory] = useState('');
  const [expenseFromDate, setExpenseFromDate] = useState('');
  const [expenseToDate, setExpenseToDate] = useState('');
  const [expenseLimit, setExpenseLimit] = useState(200);
  const [saving, setSaving] = useState(false);
  const [editingExpense, setEditingExpense] = useState<FarmExpense | null>(null);
  const [expenseError, setExpenseError] = useState('');
  const [expenseLoadError, setExpenseLoadError] = useState('');
  const [expensesLoading, setExpensesLoading] = useState(true);
  const [mobileTab, setMobileTab] = useState<'insights' | 'expenses' | 'batches'>('insights');
  const [expenseFilterOpen, setExpenseFilterOpen] = useState(false);

  const loadExpenses = useCallback(async () => {
    setExpensesLoading(true);
    setExpenseLoadError('');
    try {
      setExpenses(await getAllExpenses());
    } catch (error) {
      setExpenseLoadError(userFriendlyError(error, 'load the full expense ledger'));
    } finally {
      setExpensesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadExpenses();
  }, [loadExpenses]);

  useEffect(() => {
    if (expenseCategories.length > 0 && !expenseCategories.includes(category)) setCategory(expenseCategories[0]);
    if (paymentMethods.length > 0 && !paymentMethods.includes(paymentChannel)) setPaymentChannel(paymentMethods[0]);
  }, [expenseCategories, paymentMethods, category, paymentChannel]);

  const fin = summaries?.financeTotals ?? {
    totalSales: 0,
    totalPurchases: 0,
    totalExpenses: 0,
    totalPaymentsReceived: 0,
    bankInflow: 0,
    cashInflow: 0,
  };

  const paymentFlows = useMemo(() => {
    const flows = { received: 0, made: 0, bankIn: 0, cashIn: 0, bankOut: 0, cashOut: 0 };
    for (const payment of recentPayments) {
      const account = customers.find((customer) => customer.customerId === payment.customerId);
      const linkedOrders = [
        ...(payment.purchaseId ? recentOrders.filter((order) => order.purchaseId === payment.purchaseId) : []),
        ...(payment.allocations ?? []).flatMap((allocation) =>
          recentOrders.filter((order) => order.invoiceId === allocation.invoiceId || String(order.purchaseId) === allocation.invoiceId)
        ),
      ];
      const isSupplier =
        payment.partyType === 'supplier' ||
        (payment.partyType !== 'customer' &&
          (account?.partyType === 'supplier' ||
            linkedOrders.some((order) => order.orderType === 'Purchase' || order.partyType === 'supplier')));
      const isCash = payment.paymentChannel.toLowerCase() === 'cash';
      if (isSupplier) {
        flows.made += payment.amountPaid;
        if (isCash) flows.cashOut += payment.amountPaid;
        else flows.bankOut += payment.amountPaid;
      } else {
        flows.received += payment.amountPaid;
        if (isCash) flows.cashIn += payment.amountPaid;
        else flows.bankIn += payment.amountPaid;
      }
    }
    return flows;
  }, [recentPayments, customers, recentOrders]);

  const { totalReceivables, totalPayables, totalStockValue } = useMemo(() => {
    let rec = 0;
    let pay = 0;
    for (const c of customers) {
      const accountOrders = recentOrders.filter(
        (order) => order.customerId === c.customerId && order.status !== 'Cancelled' && order.status !== 'Draft'
      );
      const accountPayments = recentPayments.filter((payment) => payment.customerId === c.customerId);
      const supplierOrders = accountOrders.filter(
        (order) => (order.partyType ?? (order.orderType === 'Purchase' ? 'supplier' : 'customer')) === 'supplier'
      );
      const customerOrders = accountOrders.filter(
        (order) => (order.partyType ?? (order.orderType === 'Purchase' ? 'supplier' : 'customer')) === 'customer'
      );
      const paymentIsSupplier = (payment: (typeof accountPayments)[number]) => {
        if (payment.partyType) return payment.partyType === 'supplier';
        const linked = accountOrders.filter(
          (order) =>
            order.purchaseId === payment.purchaseId ||
            payment.allocations?.some(
              (allocation) => allocation.invoiceId === order.invoiceId || allocation.invoiceId === String(order.purchaseId)
            )
        );
        if (linked.length > 0)
          return linked.some(
            (order) => (order.partyType ?? (order.orderType === 'Purchase' ? 'supplier' : 'customer')) === 'supplier'
          );
        return c.partyType === 'supplier';
      };
      const customerPayments = accountPayments
        .filter((payment) => !paymentIsSupplier(payment))
        .reduce((sum, payment) => sum + payment.amountPaid, 0);
      const supplierPayments = accountPayments
        .filter(paymentIsSupplier)
        .reduce((sum, payment) => sum + payment.amountPaid, 0);
      const customerCharges = customerOrders.reduce(
        (sum, order) => sum + (order.orderType === 'Return' ? -1 : 1) * order.totalAmount,
        0
      );
      const supplierCharges = supplierOrders.reduce(
        (sum, order) => sum + (order.orderType === 'Return' ? -1 : 1) * order.totalAmount,
        0
      );
      const hasCustomerSide =
        c.partyType !== 'supplier' &&
        (c.partyType === 'customer' || c.partyType === 'both' || customerOrders.length > 0 || c.partyType === undefined);
      const hasSupplierSide = c.partyType === 'supplier' || c.partyType === 'both' || supplierOrders.length > 0;
      if (hasCustomerSide) {
        const opening = c.partyType === 'supplier' ? 0 : c.openingBalance;
        rec += Math.max(0, customerCharges - customerPayments - opening);
      }
      if (hasSupplierSide) {
        const opening = c.partyType === 'supplier' ? c.openingBalance : 0;
        pay += Math.max(0, supplierCharges - supplierPayments - opening);
      }
    }
    const feedVal = reconciledFeedLots.reduce((s, l) => s + l.stockValue, 0);
    const medVal = Object.values(summaries?.medLots ?? {}).reduce((s, l) => s + (l.stockValue ?? 0), 0);
    return { totalReceivables: rec, totalPayables: pay, totalStockValue: feedVal + medVal };
  }, [customers, recentOrders, recentPayments, summaries, reconciledFeedLots]);

  const batchCostRows = useMemo(() => {
    return batches.map((b) => {
      const bf = summaries?.batchFinancials?.[b.batchId] ?? { feedCost: 0, medCost: 0, operatingExpenses: 0 };
      const feedCost = recentRecords
        .filter((record) => record.batchId === b.batchId)
        .reduce(
          (sum, record) =>
            sum +
            (record.feedUsage ?? []).reduce((usageSum, usage) => {
              const lot = reconciledFeedLots.find((candidate) => candidate.id === usage.productUniqueId);
              return usageSum + (Number(usage.bagUsed) || 0) * (lot?.unitCost ?? 0);
            }, 0),
          0
        );
      const totalCost = feedCost + bf.medCost + bf.operatingExpenses;
      const liveBirds = computeBatchMetrics(b, recentRecords).balance;
      return {
        batchId: b.batchId,
        active: b.active,
        liveBirds,
        feedCost,
        medCost: bf.medCost,
        operatingExpenses: bf.operatingExpenses,
        totalCost,
        costPerBird: b.quantityReceived > 0 ? totalCost / b.quantityReceived : 0,
      };
    });
  }, [batches, summaries, recentRecords, reconciledFeedLots]);

  const filteredExpenses = useMemo(
    () =>
      expenses
        .filter((expense) => {
          if (expenseFilterCategory && expense.category !== expenseFilterCategory) return false;
          if (
            expenseSearch &&
            !`${expense.description} ${expense.category} ${expense.paymentChannel}`
              .toLowerCase()
              .includes(expenseSearch.toLowerCase())
          )
            return false;
          if (expenseFromDate && expense.expenseDate < expenseFromDate) return false;
          if (expenseToDate && expense.expenseDate > expenseToDate) return false;
          return true;
        })
        .sort((a, b) => b.expenseDate.localeCompare(a.expenseDate) || b.expenseId - a.expenseId),
    [expenses, expenseFilterCategory, expenseSearch, expenseFromDate, expenseToDate]
  );

  const filteredExpenseTotal = filteredExpenses.reduce((sum, expense) => sum + expense.amount, 0);
  const visibleExpenses = filteredExpenses.slice(0, expenseLimit);

  async function handleAddExpense(e: React.FormEvent) {
    e.preventDefault();
    if (!profile || amount <= 0 || !Number.isFinite(amount) || !expenseDate || !description.trim()) return;
    if (editingExpense ? !canEditExpense : !canCreateExpense) {
      setExpenseError(
        editingExpense ? 'You do not have permission to edit expenses.' : 'You do not have permission to add expenses.'
      );
      return;
    }
    setSaving(true);
    setExpenseError('');
    try {
      const nextId = editingExpense?.expenseId ?? Math.max(0, ...expenses.map((x) => x.expenseId)) + 1;
      await saveExpense(
        {
          expenseId: nextId,
          expenseDate,
          category,
          description,
          amount,
          paymentChannel,
          batchId: batchId || null,
          recordedBy: editingExpense?.recordedBy || profile.displayName || profile.email,
          createdAt: editingExpense?.createdAt || new Date().toISOString(),
        },
        editingExpense?.id ?? String(nextId),
        profile.email,
        profile.role,
        !editingExpense
      );
      setEditingExpense(null);
      setDescription('');
      setAmount(0);
      await Promise.all([loadExpenses(), refreshSummariesAndRecent()]);
    } catch (error) {
      setExpenseError(userFriendlyError(error, 'save this expense'));
    } finally {
      setSaving(false);
    }
  }

  function beginExpenseEdit(expense: FarmExpense) {
    setEditingExpense(expense);
    setExpenseDate(expense.expenseDate);
    setCategory(expense.category);
    setDescription(expense.description);
    setAmount(expense.amount);
    setPaymentChannel(expense.paymentChannel);
    setBatchId(expense.batchId || '');
    setExpenseError('');
    setMobileTab('expenses');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function clearExpenseEdit() {
    setEditingExpense(null);
    setExpenseDate(new Date().toISOString().slice(0, 10));
    setCategory(expenseCategories[0] || 'Utilities & Fuel');
    setDescription('');
    setAmount(0);
    setBatchId('');
    setExpenseError('');
  }

  async function handleDeleteExpense(ex: FarmExpense) {
    if (!profile) return;
    const confirmed = await confirm({
      title: 'Delete operating expense?',
      message: `Remove "${ex.description}" (${formatNaira(ex.amount)}) from the expense ledger? This cannot be undone.`,
      confirmLabel: 'Delete Expense',
      tone: 'danger',
    });
    if (!confirmed) return;
    try {
      await deleteExpense(ex.id, profile.email, profile.role);
      if (editingExpense?.id === ex.id) clearExpenseEdit();
      await Promise.all([loadExpenses(), refreshSummariesAndRecent()]);
    } catch (error) {
      setExpenseError(userFriendlyError(error, 'delete the expense'));
    }
  }

  function exportFinanceExcel() {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(batchCostRows), 'BatchCosts');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(expenses), 'Expenses');
    XLSX.writeFile(wb, `FarmBookNg_Finance_${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Frozen Mobile Top Quick Bar */}
      <div className="sticky top-13 z-20 -mx-3 border-b border-[var(--erp-border)] bg-[var(--erp-bg)]/95 px-3 py-2 backdrop-blur md:hidden">
        <div className="flex items-center gap-1.5">
          <div className="flex flex-1 rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-800 dark:bg-[#0F1721]">
            {([
              ['insights', 'Insights'],
              ['expenses', 'Expenses'],
              ['batches', 'Batches'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setMobileTab(key)}
                className={`flex-1 whitespace-nowrap rounded-md px-2 py-1.5 text-xs font-semibold transition ${
                  mobileTab === key
                    ? 'bg-white text-emerald-700 shadow-xs dark:bg-[#192432] dark:text-emerald-400'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={exportFinanceExcel}
            className="erp-btn-secondary !h-8 shrink-0 !px-2.5 text-xs"
            title="Export Finance Excel"
          >
            <Download className="h-3.5 w-3.5" />
            XLS
          </button>
        </div>
      </div>

      <div className="hidden sm:block">
        <PageHeader
          eyebrow="Financial Operations"
          title="Finance, Valuation & Expenses"
          description="Track farm revenue, inventory valuation, batch feed/medication costs, and operating expenses."
          actions={
            <button type="button" onClick={exportFinanceExcel} className="erp-btn-primary">
              <Download className="h-4 w-4" />
              Export Finance Excel
            </button>
          }
        />
      </div>

      <div className={mobileTab === 'insights' ? 'space-y-4 sm:space-y-6' : 'hidden md:block md:space-y-6'}>
        <FinanceInsights
          orders={recentOrders}
          payments={recentPayments}
          expenses={expenses}
          customers={customers}
          dateFormat={dateFormat}
          historyReady={fullHistoryLoaded}
          historyLoading={loading}
          onLoadFullHistory={loadFullHistory}
          canExport={hasPerm('can_export_reports')}
        />

        {/* Compact Mobile KPI Strip */}
        <div className="grid grid-cols-2 gap-2 sm:hidden">
          <div className="erp-card p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Sales Billed
            </p>
            <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
              {formatNaira(fin.totalSales)}
            </p>
            <p className="mt-0.5 truncate text-[10px] text-slate-500 dark:text-slate-400">
              Inflow {formatNaira(paymentFlows.received)}
            </p>
          </div>
          <div className="erp-card p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Stock Value
            </p>
            <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {formatNaira(totalStockValue)}
            </p>
            <p className="mt-0.5 truncate text-[10px] text-slate-500 dark:text-slate-400">
              Feed &amp; Meds
            </p>
          </div>
          <div className="erp-card p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Receivables
            </p>
            <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-rose-600 dark:text-rose-400">
              {formatNaira(totalReceivables)}
            </p>
            <p className="mt-0.5 truncate text-[10px] text-slate-500 dark:text-slate-400">
              Bank {formatNaira(paymentFlows.bankIn)}
            </p>
          </div>
          <div className="erp-card p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Payables
            </p>
            <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-amber-700 dark:text-amber-400">
              {formatNaira(totalPayables)}
            </p>
            <p className="mt-0.5 truncate text-[10px] text-slate-500 dark:text-slate-400">
              OpEx {formatNaira(fin.totalExpenses)}
            </p>
          </div>
        </div>

        {/* Desktop KPI Strip */}
        <div className="hidden sm:grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <StatCard
            label="Total Sales Billed"
            value={formatNaira(fin.totalSales)}
            subtext={`Cash/Bank Collected: ${formatNaira(paymentFlows.received)}`}
            icon={TrendingUp}
            tone="emerald"
          />
          <StatCard
            label="Purchases + OpEx (lifetime)"
            value={formatNaira(fin.totalPurchases + fin.totalExpenses)}
            subtext={
              <div className="space-y-0.5">
                <p>
                  Purchases: {formatNaira(fin.totalPurchases)} | OpEx: {formatNaira(fin.totalExpenses)}
                </p>
                <p className="text-amber-700 dark:text-amber-400">
                  Purchases are shown separately in the period report above.
                </p>
                <p>Supplier payments made: {formatNaira(paymentFlows.made)}</p>
              </div>
            }
            icon={TrendingDown}
            tone="rose"
          />
          <StatCard
            label="Inventory Stock Value"
            value={formatNaira(totalStockValue)}
            subtext="Remaining Feed & Meds valuation"
            icon={Wallet}
            tone="emerald"
            emphasizeValue
          />
          <StatCard
            label="Vendor Payables"
            value={formatNaira(totalPayables)}
            subtext={`Paid: ${formatNaira(paymentFlows.made)} · Bank/Cash: ${formatNaira(paymentFlows.bankOut)} / ${formatNaira(paymentFlows.cashOut)}`}
            icon={Wallet}
            tone="amber"
            emphasizeValue
          />
          <StatCard
            label="Customer Receivables"
            value={formatNaira(totalReceivables)}
            subtext={`Bank: ${formatNaira(paymentFlows.bankIn)} | Cash: ${formatNaira(paymentFlows.cashIn)}`}
            icon={Wallet}
            tone="rose"
            emphasizeValue={totalReceivables > 0}
          />
        </div>
      </div>

      {/* Batch Cost & P&L Table */}
      <div className={`${mobileTab === 'batches' ? 'block' : 'hidden md:block'} erp-card overflow-hidden`}>
        <div className="border-b border-slate-200 p-3.5 sm:p-4 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Batch Feed, Medication & Expense Costing
          </h2>
        </div>
        <div className="hidden md:block overflow-x-auto">
          <table className="erp-table">
            <thead>
              <tr>
                <th>Batch ID</th>
                <th className="text-right">Feed Cost (₦)</th>
                <th className="text-right">Medication Cost (₦)</th>
                <th className="text-right">OpEx (₦)</th>
                <th className="text-right">Total Cost (₦)</th>
                <th className="text-right">Cost / Bird (₦)</th>
              </tr>
            </thead>
            <tbody>
              {batchCostRows.map((b) => (
                <tr key={b.batchId}>
                  <td className="font-medium text-slate-900 dark:text-slate-100">
                    <span className="inline-flex items-center gap-2">
                      <span>{b.batchId}</span>
                      {!b.active && <StatusBadge tone="neutral">Closed</StatusBadge>}
                    </span>
                  </td>
                  <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {formatNaira(b.feedCost)}
                  </td>
                  <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {formatNaira(b.medCost)}
                  </td>
                  <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {formatNaira(b.operatingExpenses)}
                  </td>
                  <td className="text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatNaira(b.totalCost)}
                  </td>
                  <td className="text-right font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatNaira(b.costPerBird)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800 md:hidden">
          {batchCostRows.map((b) => (
            <div key={b.batchId} className="p-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-slate-900 dark:text-slate-100">{b.batchId}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {b.active ? 'Active' : 'Closed'} · {b.liveBirds.toLocaleString()} live birds
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatNaira(b.totalCost)}
                  </p>
                  <p className="font-mono text-[11px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatNaira(b.costPerBird)} / bird
                  </p>
                </div>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] tabular-nums dark:bg-slate-800/40">
                <div>
                  <span className="block text-slate-500 dark:text-slate-400">Feed</span>
                  <span className="font-mono font-medium text-slate-800 dark:text-slate-200">{formatNaira(b.feedCost)}</span>
                </div>
                <div>
                  <span className="block text-slate-500 dark:text-slate-400">Meds</span>
                  <span className="font-mono font-medium text-slate-800 dark:text-slate-200">{formatNaira(b.medCost)}</span>
                </div>
                <div className="text-right">
                  <span className="block text-slate-500 dark:text-slate-400">OpEx</span>
                  <span className="font-mono font-medium text-slate-800 dark:text-slate-200">{formatNaira(b.operatingExpenses)}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Operating Expenses / Cashbook */}
      <div className={`${mobileTab === 'expenses' ? 'grid' : 'hidden md:grid'} grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-3`}>
        {(canCreateExpense || (canEditExpense && Boolean(editingExpense))) && (
          <form onSubmit={handleAddExpense} className="erp-card h-fit space-y-3 p-3.5 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {editingExpense ? 'Edit Operating Expense' : 'Record Operating Expense'}
              </h2>
              {editingExpense && (
                <button
                  type="button"
                  onClick={clearExpenseEdit}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                  aria-label="Cancel edit"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-1">
              <div>
                <label className="erp-label">Date</label>
                <FormattedDateInput
                  required
                  value={expenseDate}
                  onChange={setExpenseDate}
                  dateFormat={dateFormat}
                  className="erp-input !h-9 lg:!h-auto"
                />
              </div>
              <div>
                <label className="erp-label">Category</label>
                <select value={category} onChange={(e) => setCategory(e.target.value)} className="erp-select !h-9 lg:!h-auto">
                  {[
                    ...new Set([
                      ...(expenseCategories.length > 0
                        ? expenseCategories
                        : ['Utilities & Fuel', 'Payroll', 'Repairs & Maintenance']),
                      category,
                    ]),
                  ].map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="erp-label">Amount (₦)</label>
                <input
                  type="number"
                  required
                  min={1}
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value))}
                  className="erp-input !h-9 lg:!h-auto tabular-nums"
                />
              </div>
              <div>
                <label className="erp-label">Channel</label>
                <select
                  value={paymentChannel}
                  onChange={(e) => setPaymentChannel(e.target.value)}
                  className="erp-select !h-9 lg:!h-auto"
                >
                  {(paymentMethods.length > 0 ? paymentMethods : ['Bank', 'Cash']).map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-2 lg:col-span-1">
                <label className="erp-label">Batch (Optional)</label>
                <select value={batchId} onChange={(e) => setBatchId(e.target.value)} className="erp-select !h-9 lg:!h-auto">
                  <option value="">General Farm Expense</option>
                  {batches
                    .filter((b) => b.active)
                    .map((b) => (
                      <option key={b.batchId} value={b.batchId}>
                        {b.batchId}
                      </option>
                    ))}
                </select>
              </div>
              <div className="col-span-2 lg:col-span-1">
                <label className="erp-label">Description</label>
                <input
                  required
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="e.g. Diesel for generator"
                  className="erp-input !h-9 lg:!h-auto"
                />
              </div>
            </div>
            <button type="submit" disabled={saving} className="erp-btn-primary !h-9 w-full sm:!h-auto sm:py-2">
              {editingExpense ? <Pencil className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              {saving ? 'Saving...' : editingExpense ? 'Update Expense' : 'Save Expense'}
            </button>
            {expenseError && (
              <p role="alert" className="erp-banner-error">
                {expenseError}
              </p>
            )}
          </form>
        )}

        <div
          className={`${
            canCreateExpense || (canEditExpense && Boolean(editingExpense)) ? 'lg:col-span-2' : 'lg:col-span-3'
          } erp-card overflow-hidden`}
        >
          <div className="space-y-2.5 border-b border-slate-200 p-3.5 sm:p-4 dark:border-slate-800">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Operating Expenses Ledger
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {expensesLoading
                    ? 'Loading full ledger…'
                    : `${Math.min(expenseLimit, filteredExpenses.length)} of ${filteredExpenses.length} · ${formatNaira(filteredExpenseTotal)}`}
                </p>
                {expenseLoadError && (
                  <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
                    {expenseLoadError}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setExpenseFilterOpen((v) => !v)}
                  className="erp-btn-secondary !h-8 !px-2.5 text-xs md:hidden"
                >
                  {expenseFilterOpen ? 'Hide filters' : 'Filters'}
                </button>
                {filteredExpenses.length > expenseLimit && (
                  <button
                    type="button"
                    onClick={() => setExpenseLimit((limit) => limit + 200)}
                    className="erp-btn-secondary !h-8 !px-2.5 text-xs"
                  >
                    +200
                  </button>
                )}
              </div>
            </div>
            <div className={`${expenseFilterOpen ? 'grid' : 'hidden md:grid'} grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4`}>
              <div className="relative sm:col-span-2">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  value={expenseSearch}
                  onChange={(e) => setExpenseSearch(e.target.value)}
                  placeholder="Search description or channel"
                  className="erp-input !h-8 md:!h-auto !pl-8 !text-xs md:!text-sm"
                />
              </div>
              <select
                value={expenseFilterCategory}
                onChange={(e) => setExpenseFilterCategory(e.target.value)}
                className="erp-select !h-8 md:!h-auto !text-xs md:!text-sm"
              >
                <option value="">All categories</option>
                {Array.from(new Set([...expenseCategories, ...expenses.map((expense) => expense.category)])).map(
                  (entry) => (
                    <option key={entry} value={entry}>
                      {entry}
                    </option>
                  )
                )}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <FormattedDateInput
                  value={expenseFromDate}
                  onChange={setExpenseFromDate}
                  dateFormat={dateFormat}
                  aria-label="Expenses from date"
                  className="erp-input !h-8 md:!h-auto !text-xs md:!text-sm"
                />
                <FormattedDateInput
                  value={expenseToDate}
                  onChange={setExpenseToDate}
                  dateFormat={dateFormat}
                  aria-label="Expenses to date"
                  className="erp-input !h-8 md:!h-auto !text-xs md:!text-sm"
                />
              </div>
            </div>
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="erp-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Category</th>
                  <th>Description</th>
                  <th>Channel</th>
                  <th className="text-right">Amount (₦)</th>
                  {(canEditExpense || canDeleteExpense) && <th className="text-right">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {expensesLoading || filteredExpenses.length === 0 ? (
                  <tr>
                    <td
                      colSpan={canEditExpense || canDeleteExpense ? 6 : 5}
                      className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400"
                    >
                      {expensesLoading
                        ? 'Loading expenses…'
                        : expenseLoadError
                          ? 'Expense history could not be loaded.'
                          : expenses.length === 0
                            ? 'No operating expenses recorded yet.'
                            : 'No expenses match these filters.'}
                    </td>
                  </tr>
                ) : (
                  visibleExpenses.map((ex) => (
                    <tr key={ex.id}>
                      <td className="whitespace-nowrap tabular-nums text-slate-600 dark:text-slate-300">
                        {formatDisplayDate(ex.expenseDate, dateFormat)}
                      </td>
                      <td className="font-medium text-slate-900 dark:text-slate-100">{ex.category}</td>
                      <td className="text-slate-600 dark:text-slate-300">{ex.description}</td>
                      <td>
                        <StatusBadge tone="neutral">{ex.paymentChannel}</StatusBadge>
                      </td>
                      <td className="text-right font-mono font-semibold tabular-nums text-red-600 dark:text-red-400">
                        {formatNaira(ex.amount)}
                      </td>
                      {(canEditExpense || canDeleteExpense) && (
                        <td className="whitespace-nowrap text-right">
                          {canEditExpense && (
                            <button
                              type="button"
                              title="Edit expense"
                              onClick={() => beginExpenseEdit(ex)}
                              className="mr-1 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                          )}
                          {canDeleteExpense && (
                            <button
                              type="button"
                              title="Delete expense"
                              onClick={() => void handleDeleteExpense(ex)}
                              className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800 md:hidden">
            {expensesLoading || filteredExpenses.length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                {expensesLoading
                  ? 'Loading expenses…'
                  : expenseLoadError
                    ? 'Expense history could not be loaded.'
                    : expenses.length === 0
                      ? 'No operating expenses recorded yet.'
                      : 'No expenses match these filters.'}
              </p>
            ) : (
              visibleExpenses.map((ex) => (
                <div key={ex.id} className="flex items-start justify-between gap-2 p-3 text-xs">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-slate-900 dark:text-slate-100">{ex.description}</p>
                    <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {formatDisplayDate(ex.expenseDate, dateFormat)} · {ex.category} · {ex.paymentChannel}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <span className="font-mono font-bold tabular-nums text-red-600 dark:text-red-400">
                      {formatNaira(ex.amount)}
                    </span>
                    {canEditExpense && (
                      <button
                        type="button"
                        title="Edit expense"
                        onClick={() => beginExpenseEdit(ex)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {canDeleteExpense && (
                      <button
                        type="button"
                        title="Delete expense"
                        onClick={() => void handleDeleteExpense(ex)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-red-500 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
