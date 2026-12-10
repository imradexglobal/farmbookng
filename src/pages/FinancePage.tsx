import { userFriendlyError } from '../utils/userFriendlyError';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Pencil, Plus, Trash2, TrendingDown, TrendingUp, Wallet, X } from 'lucide-react';
import * as XLSX from 'xlsx';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { FormattedDateInput } from '../components/FormattedDateInput';
import { deleteExpense, getAllExpenses, saveExpense } from '../services/firestoreService';
import type { FarmExpense } from '../types/farm';
import { computeBatchMetrics, formatDisplayDate, formatNaira } from '../utils/farmCalculations';
import { reconcileFeedLots } from '../utils/feedStockReconciliation';
import { FinanceInsights } from '../features/finance/FinanceInsights';

export function FinancePage() {
  const { profile, hasPerm } = useAuth();
  const { summaries, batches, customers, recentOrders, recentRecords, recentPayments, farmConfig, fullHistoryLoaded, loading, loadFullHistory, refreshSummariesAndRecent } = useFarmData();
  const reconciledFeedLots = useMemo(() => reconcileFeedLots(recentOrders, recentRecords, summaries?.feedLots), [recentOrders, recentRecords, summaries?.feedLots]);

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
  }, [expenseCategories, paymentMethods]);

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
        ...(payment.allocations ?? []).flatMap((allocation) => recentOrders.filter((order) => order.invoiceId === allocation.invoiceId || String(order.purchaseId) === allocation.invoiceId)),
      ];
      const isSupplier = payment.partyType === 'supplier' || (payment.partyType !== 'customer' && (account?.partyType === 'supplier' || linkedOrders.some((order) => order.orderType === 'Purchase' || order.partyType === 'supplier')));
      const isCash = payment.paymentChannel.toLowerCase() === 'cash';
      if (isSupplier) {
        flows.made += payment.amountPaid;
        if (isCash) flows.cashOut += payment.amountPaid; else flows.bankOut += payment.amountPaid;
      } else {
        flows.received += payment.amountPaid;
        if (isCash) flows.cashIn += payment.amountPaid; else flows.bankIn += payment.amountPaid;
      }
    }
    return flows;
  }, [recentPayments, customers, recentOrders]);

  // Receivables (customers with negative balance = owe us) vs Payables (positive/vendor credits or purchase unpaid)
  const { totalReceivables, totalPayables, totalStockValue } = useMemo(() => {
    let rec = 0;
    let pay = 0;
    for (const c of customers) {
      const accountOrders = recentOrders.filter((order) => order.customerId === c.customerId && order.status !== 'Cancelled' && order.status !== 'Draft');
      const accountPayments = recentPayments.filter((payment) => payment.customerId === c.customerId);
      const supplierOrders = accountOrders.filter((order) => (order.partyType ?? (order.orderType === 'Purchase' ? 'supplier' : 'customer')) === 'supplier');
      const customerOrders = accountOrders.filter((order) => (order.partyType ?? (order.orderType === 'Purchase' ? 'supplier' : 'customer')) === 'customer');
      const paymentIsSupplier = (payment: typeof accountPayments[number]) => {
        if (payment.partyType) return payment.partyType === 'supplier';
        const linked = accountOrders.filter((order) => order.purchaseId === payment.purchaseId || payment.allocations?.some((allocation) => allocation.invoiceId === order.invoiceId || allocation.invoiceId === String(order.purchaseId)));
        if (linked.length > 0) return linked.some((order) => (order.partyType ?? (order.orderType === 'Purchase' ? 'supplier' : 'customer')) === 'supplier');
        return c.partyType === 'supplier';
      };
      const customerPayments = accountPayments.filter((payment) => !paymentIsSupplier(payment)).reduce((sum, payment) => sum + payment.amountPaid, 0);
      const supplierPayments = accountPayments.filter(paymentIsSupplier).reduce((sum, payment) => sum + payment.amountPaid, 0);
      const customerCharges = customerOrders.reduce((sum, order) => sum + (order.orderType === 'Return' ? -1 : 1) * order.totalAmount, 0);
      const supplierCharges = supplierOrders.reduce((sum, order) => sum + (order.orderType === 'Return' ? -1 : 1) * order.totalAmount, 0);
      const hasCustomerSide = c.partyType !== 'supplier' && (c.partyType === 'customer' || c.partyType === 'both' || customerOrders.length > 0 || c.partyType === undefined);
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
        .reduce((sum, record) => sum + (record.feedUsage ?? []).reduce((usageSum, usage) => {
          const lot = reconciledFeedLots.find((candidate) => candidate.id === usage.productUniqueId);
          return usageSum + (Number(usage.bagUsed) || 0) * (lot?.unitCost ?? 0);
        }, 0), 0);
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

  const filteredExpenses = useMemo(() => expenses.filter((expense) => {
    if (expenseFilterCategory && expense.category !== expenseFilterCategory) return false;
    if (expenseSearch && !`${expense.description} ${expense.category} ${expense.paymentChannel}`.toLowerCase().includes(expenseSearch.toLowerCase())) return false;
    if (expenseFromDate && expense.expenseDate < expenseFromDate) return false;
    if (expenseToDate && expense.expenseDate > expenseToDate) return false;
    return true;
  }).sort((a, b) => b.expenseDate.localeCompare(a.expenseDate) || b.expenseId - a.expenseId), [expenses, expenseFilterCategory, expenseSearch, expenseFromDate, expenseToDate]);
  const filteredExpenseTotal = filteredExpenses.reduce((sum, expense) => sum + expense.amount, 0);
  const visibleExpenses = filteredExpenses.slice(0, expenseLimit);

  async function handleAddExpense(e: React.FormEvent) {
    e.preventDefault();
    if (!profile || amount <= 0 || !Number.isFinite(amount) || !expenseDate || !description.trim()) return;
    if (editingExpense ? !canEditExpense : !canCreateExpense) {
      setExpenseError(editingExpense ? 'You do not have permission to edit expenses.' : 'You do not have permission to add expenses.');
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

  function exportFinanceExcel() {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(batchCostRows), 'BatchCosts');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(expenses), 'Expenses');
    XLSX.writeFile(wb, `FarmBookNg_Finance_${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Finance, Valuation & Expenses</h1>
          <p className="text-sm text-slate-500">
            Track farm revenue, inventory valuation, batch feed/medication costs, and operating expenses
          </p>
        </div>
        <button
          onClick={exportFinanceExcel}
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-medium rounded-lg"
        >
          <Download className="w-4 h-4" /> Export Finance Excel
        </button>
      </div>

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

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 text-xs uppercase font-semibold">
            <span>Total Sales Billed</span>
            <TrendingUp className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-xl font-bold text-slate-900 mt-2">{formatNaira(fin.totalSales)}</p>
          <p className="text-xs text-slate-500 mt-1">Cash/Bank Collected: {formatNaira(paymentFlows.received)}</p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 text-xs uppercase font-semibold">
            <span>Purchases + OpEx (lifetime)</span>
            <TrendingDown className="w-4 h-4 text-red-600" />
          </div>
          <p className="text-xl font-bold text-slate-900 mt-2">{formatNaira(fin.totalPurchases + fin.totalExpenses)}</p>
          <p className="text-xs text-slate-500 mt-1">
            Purchases: {formatNaira(fin.totalPurchases)} | OpEx: {formatNaira(fin.totalExpenses)}
          </p>
          <p className="text-xs text-amber-700 mt-1">Purchases are shown separately from profit-and-loss expenses in the period report above.</p>
          <p className="text-xs text-slate-500 mt-1">Supplier payments made: {formatNaira(paymentFlows.made)}</p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 text-xs uppercase font-semibold">
            <span>Inventory Stock Value</span>
            <Wallet className="w-4 h-4 text-amber-600" />
          </div>
          <p className="text-xl font-bold text-emerald-700 mt-2">{formatNaira(totalStockValue)}</p>
          <p className="text-xs text-slate-500 mt-1">Remaining Feed & Meds valuation</p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 text-xs uppercase font-semibold">
            <span>Vendor Payables</span>
            <Wallet className="w-4 h-4 text-orange-600" />
          </div>
          <p className="text-xl font-bold text-orange-700 mt-2">{formatNaira(totalPayables)}</p>
          <p className="text-xs text-slate-500 mt-1">Paid: {formatNaira(paymentFlows.made)} · Bank/Cash: {formatNaira(paymentFlows.bankOut)} / {formatNaira(paymentFlows.cashOut)}</p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 text-xs uppercase font-semibold">
            <span>Customer Receivables</span>
            <Wallet className="w-4 h-4 text-blue-600" />
          </div>
          <p className="text-xl font-bold text-red-600 mt-2">{formatNaira(totalReceivables)}</p>
          <p className="text-xs text-slate-500 mt-1">
            Bank: {formatNaira(paymentFlows.bankIn)} | Cash: {formatNaira(paymentFlows.cashIn)}
          </p>
        </div>
      </div>

      {/* Batch Cost & P&L Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
        <div className="p-4 border-b">
          <h2 className="font-semibold text-slate-800">Batch Feed, Medication & Expense Costing</h2>
        </div>
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-600 text-xs uppercase border-b">
            <tr>
              <th className="px-4 py-2.5">Batch ID</th>
              <th className="px-4 py-2.5 text-right">Feed Cost (₦)</th>
              <th className="px-4 py-2.5 text-right">Medication Cost (₦)</th>
              <th className="px-4 py-2.5 text-right">OpEx (₦)</th>
              <th className="px-4 py-2.5 text-right">Total Cost (₦)</th>
              <th className="px-4 py-2.5 text-right">Cost / Bird (₦)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {batchCostRows.map((b) => (
              <tr key={b.batchId} className="hover:bg-slate-50">
                <td className="px-4 py-2.5 font-medium text-slate-900">
                  {b.batchId} {!b.active && <span className="text-xs text-slate-400">(Closed)</span>}
                </td>
                <td className="px-4 py-2.5 text-right">{formatNaira(b.feedCost)}</td>
                <td className="px-4 py-2.5 text-right">{formatNaira(b.medCost)}</td>
                <td className="px-4 py-2.5 text-right">{formatNaira(b.operatingExpenses)}</td>
                <td className="px-4 py-2.5 text-right font-semibold text-slate-900">{formatNaira(b.totalCost)}</td>
                <td className="px-4 py-2.5 text-right text-emerald-700">{formatNaira(b.costPerBird)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Operating Expenses / Cashbook */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {(canCreateExpense || (canEditExpense && Boolean(editingExpense))) && (
          <form onSubmit={handleAddExpense} className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-3 h-fit">
            <div className="flex items-center justify-between"><h2 className="font-semibold text-slate-800">{editingExpense ? 'Edit Operating Expense' : 'Record Operating Expense'}</h2>{editingExpense && <button type="button" onClick={clearExpenseEdit} className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label="Cancel edit"><X className="h-4 w-4" /></button>}</div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Date</label>
              <FormattedDateInput required value={expenseDate} onChange={setExpenseDate} dateFormat={dateFormat} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Category</label>
              <select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm">
                {[...new Set([...(expenseCategories.length > 0 ? expenseCategories : ['Utilities & Fuel', 'Payroll', 'Repairs & Maintenance']), category])].map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Amount (₦)</label>
              <input type="number" required min={1} step="0.01" value={amount} onChange={(e) => setAmount(Number(e.target.value))} className="w-full px-3 py-2 border rounded-lg text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Payment Channel</label>
              <select value={paymentChannel} onChange={(e) => setPaymentChannel(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm">
                {(paymentMethods.length > 0 ? paymentMethods : ['Bank', 'Cash']).map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Batch (Optional)</label>
              <select value={batchId} onChange={(e) => setBatchId(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="">General Farm Expense</option>
                {batches.filter((b) => b.active).map((b) => (
                  <option key={b.batchId} value={b.batchId}>{b.batchId}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Description</label>
              <input required value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Diesel for generator" className="w-full px-3 py-2 border rounded-lg text-sm" />
            </div>
            <button type="submit" disabled={saving} className="w-full inline-flex items-center justify-center gap-1.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-sm font-semibold">
              {editingExpense ? <Pencil className="w-4 h-4" /> : <Plus className="w-4 h-4" />} {saving ? 'Saving...' : editingExpense ? 'Update Expense' : 'Save Expense'}
            </button>
            {expenseError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{expenseError}</p>}
          </form>
        )}

        <div className={`${canCreateExpense || canEditExpense ? 'lg:col-span-2' : 'lg:col-span-3'} bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto`}>
          <div className="space-y-3 border-b p-4">
            <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-semibold text-slate-800">Operating Expenses Ledger</h2><p className="text-xs text-slate-500">{expensesLoading ? 'Loading full ledger…' : `Showing ${Math.min(expenseLimit, filteredExpenses.length)} of ${filteredExpenses.length} filtered · total ${formatNaira(filteredExpenseTotal)}`}</p>{expenseLoadError && <p role="alert" className="mt-1 text-xs text-red-700">{expenseLoadError}</p>}</div>{filteredExpenses.length > expenseLimit && <button type="button" onClick={() => setExpenseLimit((limit) => limit + 200)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium hover:bg-slate-50">Load next 200</button>}</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
              <input value={expenseSearch} onChange={(e) => setExpenseSearch(e.target.value)} placeholder="Search description or payment channel" className="rounded-lg border px-3 py-2 text-sm sm:col-span-2" />
              <select value={expenseFilterCategory} onChange={(e) => setExpenseFilterCategory(e.target.value)} className="rounded-lg border px-3 py-2 text-sm"><option value="">All categories</option>{Array.from(new Set([...expenseCategories, ...expenses.map((expense) => expense.category)])).map((entry) => <option key={entry} value={entry}>{entry}</option>)}</select>
              <FormattedDateInput value={expenseFromDate} onChange={setExpenseFromDate} dateFormat={dateFormat} aria-label="Expenses from date" className="rounded-lg border px-3 py-2 text-sm" />
              <FormattedDateInput value={expenseToDate} onChange={setExpenseToDate} dateFormat={dateFormat} aria-label="Expenses to date" className="rounded-lg border px-3 py-2 text-sm" />
            </div>
          </div>
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-slate-600 text-xs uppercase border-b">
              <tr>
                <th className="px-3 py-2.5">Date</th>
                <th className="px-3 py-2.5">Category</th>
                <th className="px-3 py-2.5">Description</th>
                <th className="px-3 py-2.5">Channel</th>
                <th className="px-3 py-2.5 text-right">Amount (₦)</th>
                {(canEditExpense || canDeleteExpense) && <th className="px-3 py-2.5">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {expensesLoading || filteredExpenses.length === 0 ? (
                <tr><td colSpan={canEditExpense || canDeleteExpense ? 6 : 5} className="px-4 py-6 text-center text-slate-400">{expensesLoading ? 'Loading expenses…' : expenseLoadError ? 'Expense history could not be loaded.' : expenses.length === 0 ? 'No operating expenses recorded yet.' : 'No expenses match these filters.'}</td></tr>
              ) : visibleExpenses.map((ex) => (
                <tr key={ex.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2 whitespace-nowrap">{formatDisplayDate(ex.expenseDate, dateFormat)}</td>
                  <td className="px-3 py-2 font-medium">{ex.category}</td>
                  <td className="px-3 py-2 text-slate-600">{ex.description}</td>
                  <td className="px-3 py-2 text-xs">{ex.paymentChannel}</td>
                  <td className="px-3 py-2 text-right font-semibold text-red-700">{formatNaira(ex.amount)}</td>
                  {(canEditExpense || canDeleteExpense) && (
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {canEditExpense && <button title="Edit expense" onClick={() => beginExpenseEdit(ex)} className="mr-1 rounded p-2 text-slate-600 hover:bg-slate-100"><Pencil className="h-4 w-4" /></button>}
                      {canDeleteExpense && <button
                        onClick={async () => {
                          if (profile && confirm('Delete this expense?')) {
                            try {
                              await deleteExpense(ex.id, profile.email, profile.role);
                              if (editingExpense?.id === ex.id) clearExpenseEdit();
                              await Promise.all([loadExpenses(), refreshSummariesAndRecent()]);
                            } catch (error) {
                              setExpenseError(userFriendlyError(error, 'delete the expense'));
                            }
                          }
                        }}
                        className="text-red-500 hover:text-red-700"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
